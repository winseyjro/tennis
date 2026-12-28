import type { CourtId } from "../../domain/courts/CourtId";
import { Notification } from "../../domain/notifications/Notification";
import type { Preferences } from "../../domain/preferences/Preferences";
import { LondonDate } from "../../domain/shared/LondonDate";
import type { UserId } from "../../domain/shared/UserId";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotId } from "../../domain/slots/SlotId";
import type { Clock } from "../ports/Clock";
import type { EmailSender } from "../ports/EmailSender";
import type { NotificationRepository } from "../ports/NotificationRepository";
import type { PreferencesRepository } from "../ports/PreferencesRepository";
import type { SlotRepository } from "../ports/SlotRepository";
import type { EmailComposer } from "../services/EmailComposer";

/** How many London dates the notifier looks at: today and the next 6, the same week the worker checks. */
const DAYS_NOTIFIED: number = 7;

export type SkipReason = "no-preferences" | "inactive" | "no-matching-slots" | "already-notified";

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
    };

/** The notifier's job for one user from the queue: email the open slots they want, unless they have already been
 *  emailed exactly that set (DATA_MODEL.md AP-05 to AP-08, D17). */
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
  ) {}

  /** Port errors propagate, so SQS retries the message. A send that succeeds followed by a record that fails can
   *  repeat the email on the retry, which DATA_MODEL.md AP-08 accepts. */
  async execute(userId: UserId): Promise<NotifyUserResult> {
    // AP-05 first, so a missing or paused user costs one read and no slot queries.
    const preferences: Preferences | null = await this.preferences.get(userId);
    if (preferences === null) {
      return skipped(userId, "no-preferences", 0);
    }
    if (!preferences.active) {
      return skipped(userId, "inactive", 0);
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

    // Send before record: a failed send leaves no history, so the retry sends again instead of skipping.
    const messageId: string = await this.sender.send(this.composer.compose(preferences, matching));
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
}

function skipped(userId: UserId, reason: SkipReason, slotCount: number): NotifyUserResult {
  return { userId: userId.value, outcome: "skipped", reason, slotCount };
}
