import type { CourtId } from "../../domain/courts/CourtId";
import { Notification } from "../../domain/notifications/Notification";
import type { Preferences } from "../../domain/preferences/Preferences";
import { LondonDate } from "../../domain/shared/LondonDate";
import type { UserId } from "../../domain/shared/UserId";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotId } from "../../domain/slots/SlotId";
import type { Clock } from "../ports/Clock";
import { type EmailSender, PermanentEmailRejection } from "../ports/EmailSender";
import type { NotificationRepository } from "../ports/NotificationRepository";
import type { Page } from "../ports/Page";
import type { PreferencesRepository } from "../ports/PreferencesRepository";
import type { SlotRepository } from "../ports/SlotRepository";
import type { EmailComposer } from "../services/EmailComposer";

/** How many London dates the notifier looks at: today and the next 6, the same week the worker checks. */
const DAYS_NOTIFIED: number = 7;

/** At most this many alert emails per user in any DAILY_CAP_WINDOW_MS (S13 D13). */
export const DAILY_EMAIL_CAP: number = 20;
export const DAILY_CAP_WINDOW_MS: number = 24 * 60 * 60 * 1000;

export type SkipReason =
  | "no-preferences"
  | "inactive"
  | "no-matching-slots"
  | "already-notified"
  | "recipient-not-allowed"
  | "daily-cap";

export interface NotifyUserLimits {
  /** Lower-case addresses, or null for no guard (D14). */
  readonly allowedRecipients: ReadonlySet<string> | null;
}

export type NotifyUserResult =
  | {
    readonly userId: string;
    readonly outcome: "sent";
    readonly slotCount: number;
    readonly messageId: string;
    readonly recorded: boolean;
  }
  | {
    readonly userId: string;
    readonly outcome: "skipped";
    readonly reason: SkipReason;
    readonly slotCount: number;
  }
  | {
    readonly userId: string;
    /** The provider refused the email for good, and a `failed` notification was recorded (S13 D12). */
    readonly outcome: "failed";
    readonly reason: "rejected";
    readonly slotCount: number;
    /** The rejection's message, which the adapter has already redacted (S06 D18). */
    readonly error: string;
    readonly recorded: boolean;
  };

/** The notifier's job for one user from the queue: email the open slots they want, unless their address isn't on the
 *  stage's allow-list, they have already been emailed exactly that set, or they have reached the daily cap
 *  (DATA_MODEL.md AP-05 to AP-08 and AP-11, D17, S13 D13 and D14). A permanent rejection is recorded as a `failed`
 *  notification, which AP-07 counts like a sent one (S13 D12). */
export class NotifyUser {
  constructor(
    private readonly preferences: PreferencesRepository,
    // Only AP-06: the notifier never writes or closes slots, and this lets S06 pass DynamoSlotRepository once S04
    // adds listOpenForCourtDay, whatever else it implements by then. Any full SlotRepository fits.
    private readonly slots: Pick<SlotRepository, "listOpenForCourtDay">,
    private readonly notifications: NotificationRepository,
    private readonly sender: EmailSender,
    private readonly composer: EmailComposer,
    private readonly clock: Clock,
    private readonly limits: NotifyUserLimits,
  ) { }

  /** Port errors propagate, so SQS retries the message; the one exception is the sender's PermanentEmailRejection,
   *  which becomes the `failed` outcome. A send that succeeds followed by a record that fails can repeat the email on
   *  the retry, which DATA_MODEL.md AP-08 accepts. */
  async execute(userId: UserId): Promise<NotifyUserResult> {
    // AP-05 first, so a missing or paused user costs one read and no slot queries.
    const preferences: Preferences | null = await this.preferences.get(userId);
    if (preferences === null) {
      return skipped(userId, "no-preferences", 0);
    }
    if (!preferences.active) {
      return skipped(userId, "inactive", 0);
    }
    // The dev guard (S13 D14), before the slot reads so a blocked user costs only the AP-05 read. A skip, not a send
    // that IAM refuses, so it never reaches SES and isn't mistaken for an account-wide error. The list is already
    // lower case (env.ts), and the stored email is lower-cased because users may type their address in any case.
    const allowed: ReadonlySet<string> | null = this.limits.allowedRecipients;
    if (allowed !== null && !allowed.has(preferences.email.toLowerCase())) {
      return skipped(userId, "recipient-not-allowed", 0);
    }

    // The London week from the clock, not from a UTC date, so 00:30 London on a BST day reads the right week (D5).
    const dates: readonly LondonDate[] = LondonDate.today(this.clock.now()).next(DAYS_NOTIFIED);
    // Every court the preferences name, including one the catalogue has since dropped: restore keeps it (D6), and
    // its stored slots are still real. The reads are independent, so they run in parallel (DATA_MODEL.md §7).
    const perCourtDay: readonly (readonly CourtSlot[])[] = await Promise.all(
      preferences.courts.flatMap((courtId: CourtId) =>
        dates.map((date: LondonDate) => this.slots.listOpenForCourtDay(courtId, date)),
      ),
    );
    // wants applies the court, day and start-hour rules, so this filter agrees with the AP-04 keys (Property 3).
    const matching: readonly CourtSlot[] = perCourtDay
      .flat()
      .filter((slot: CourtSlot) => preferences.wants(slot.id));
    if (matching.length === 0) {
      return skipped(userId, "no-matching-slots", 0);
    }

    const slotIds: readonly SlotId[] = matching.map((slot: CourtSlot) => slot.id);
    // Compared with the latest only (AP-07): the same set as the last email means nothing new to say. Q9's gap (a
    // slot that is booked and freed again isn't re-sent) stays open: S06 Q2 kept set equality, and DATA_MODEL.md §8
    // Q7 records the gap for a later spec.
    const latest: Notification | null = await this.notifications.latestFor(userId);
    if (latest !== null && latest.coversSameSlotsAs(slotIds)) {
      return skipped(userId, "already-notified", matching.length);
    }

    // The daily cap (S13 D13), read only now that an email would otherwise go, so every earlier skip costs no Query.
    // Nothing is recorded, so the user gets the next set once the window allows. Only `sent` counts: a `failed` item
    // is an email the user never got. It still takes one of the page's 20 places, though, and the sent items behind it
    // go unread, so while it is among the newest 20 the check passes even if the window already holds 20 sent. D13
    // accepts that: it errs on the side of sending, and rejections are rare. The worst case is 19 sent, a rejection,
    // then 20 more different sets inside the same 24 hours: 39 emails (2 × cap − 1) before the rejection leaves the
    // page.
    if (await this.reachedDailyCap(userId)) {
      return skipped(userId, "daily-cap", matching.length);
    }

    // Send before record: a failed send leaves no history, so the retry sends again instead of skipping.
    let messageId: string;
    try {
      messageId = await this.sender.send(this.composer.compose(preferences, matching));
    } catch (error: unknown) {
      // By class, not by name, so only the port's own signal counts: an unclassified error that happens to be called
      // MessageRejected still takes the SQS retry (R4.5).
      if (!(error instanceof PermanentEmailRejection)) {
        throw error;
      }
      // Recorded so AP-07 skips this set next time: retrying an email SES has refused for good only costs sends and
      // fills the DLQ (S13 D12). A record error propagates, so SQS retries and the send is attempted again (R4.7).
      const recordedFailure: boolean = await this.notifications.record(
        Notification.create({
          userId,
          sentAt: this.clock.now(),
          slotIds,
          deliveryStatus: "failed",
          messageId: undefined,
        }),
      );
      return {
        userId: userId.value,
        outcome: "failed",
        reason: "rejected",
        slotCount: matching.length,
        error: error.message,
        recorded: recordedFailure,
      };
    }
    const recorded: boolean = await this.notifications.record(
      Notification.create({
        userId,
        sentAt: this.clock.now(),
        slotIds,
        deliveryStatus: "sent",
        messageId,
      }),
    );

    return { userId: userId.value, outcome: "sent", slotCount: matching.length, messageId, recorded };
  }

  /** True when the DAILY_EMAIL_CAP newest notifications (AP-11, one page, newest first) are all `sent` inside the
   *  window. Strictly after its start, so one sent exactly DAILY_CAP_WINDOW_MS ago no longer counts. */
  private async reachedDailyCap(userId: UserId): Promise<boolean> {
    const newest: Page<Notification> = await this.notifications.listFor(userId, { limit: DAILY_EMAIL_CAP });
    const windowStart: number = this.clock.now().getTime() - DAILY_CAP_WINDOW_MS;
    const sentInWindow: number = newest.items.filter(
      (notification: Notification) =>
        notification.deliveryStatus === "sent" && notification.sentAt.getTime() > windowStart,
    ).length;
    return sentInWindow >= DAILY_EMAIL_CAP;
  }
}

function skipped(userId: UserId, reason: SkipReason, slotCount: number): NotifyUserResult {
  return { userId: userId.value, outcome: "skipped", reason, slotCount };
}
