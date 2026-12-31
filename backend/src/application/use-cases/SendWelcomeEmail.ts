import { Notification } from "../../domain/notifications/Notification";
import type { Preferences } from "../../domain/preferences/Preferences";
import { LondonDate } from "../../domain/shared/LondonDate";
import { londonTimeOfDay } from "../../domain/shared/LondonTime";
import type { UserId } from "../../domain/shared/UserId";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotId } from "../../domain/slots/SlotId";
import type { Clock } from "../ports/Clock";
import { type EmailSender, PermanentEmailRejection } from "../ports/EmailSender";
import type { NotificationRepository } from "../ports/NotificationRepository";
import type { PreferencesRepository } from "../ports/PreferencesRepository";
import type { SlotRepository } from "../ports/SlotRepository";
import type { EmailComposer } from "../services/EmailComposer";
import { wantedOpenSlots } from "../services/wantedOpenSlots";
import type { NotifyUserLimits } from "./NotifyUser";

export type WelcomeSkipReason = "no-preferences" | "inactive" | "recipient-not-allowed" | "already-emailed";

export type SendWelcomeResult =
  | {
    readonly userId: string;
    readonly outcome: "sent";
    readonly slotCount: number;
    readonly messageId: string;
    /** False when the welcome listed no slots (D8), or when the repository reports the item already existed. */
    readonly recorded: boolean;
  }
  | {
    readonly userId: string;
    readonly outcome: "skipped";
    readonly reason: WelcomeSkipReason;
  }
  | {
    readonly userId: string;
    readonly outcome: "failed";
    readonly reason: "rejected";
    readonly slotCount: number;
    /** The rejection's message, which the adapter has already redacted (S06 D18). */
    readonly error: string;
    readonly recorded: boolean;
  };

/** S14: the first-save welcome email, with or without courts free. Sends to a user who has never been emailed,
 *  listing the wanted open slots that haven't started. */
export class SendWelcomeEmail {
  constructor(
    private readonly preferences: PreferencesRepository,
    // Only AP-06, as in NotifyUser: the welcome never writes or closes slots.
    private readonly slots: Pick<SlotRepository, "listOpenForCourtDay">,
    // Only AP-07 and AP-08. AP-11 (listFor) isn't needed: a user with no notifications can't be at the daily cap
    // (D10).
    private readonly notifications: Pick<NotificationRepository, "latestFor" | "record">,
    private readonly sender: EmailSender,
    private readonly composer: EmailComposer,
    private readonly clock: Clock,
    private readonly limits: NotifyUserLimits,
  ) { }

  /** Port errors propagate so SQS retries the message; the one exception is PermanentEmailRejection, which becomes
   *  the `failed` outcome. */
  async execute(userId: UserId): Promise<SendWelcomeResult> {
    // AP-05 first, so a missing or paused user costs one read.
    const preferences: Preferences | null = await this.preferences.get(userId);
    if (preferences === null) {
      return skipped(userId, "no-preferences");
    }
    if (!preferences.active) {
      return skipped(userId, "inactive");
    }
    // S13's dev guard (D10): a welcome is an email like any other. Before AP-07 and the slot reads, so a blocked user
    // costs one read.
    const allowed: ReadonlySet<string> | null = this.limits.allowedRecipients;
    if (allowed !== null && !allowed.has(preferences.email.toLowerCase())) {
      return skipped(userId, "recipient-not-allowed");
    }
    // Any earlier notification, sent or failed, means the user has been emailed (D7). This stops a second welcome
    // after a retry when the first listed courts, and skips the welcome when a slot-opened alert got there first.
    if ((await this.notifications.latestFor(userId)) !== null) {
      return skipped(userId, "already-emailed");
    }
    const now: Date = this.clock.now();
    const wanted: readonly CourtSlot[] = await wantedOpenSlots(preferences, this.slots, now);
    // D9: stored slots stay open after their start, and a welcome can go out at any hour, so drop slots that have
    // begun. The London date and time are compared as strings, which is correct for fixed-width values.
    const today: LondonDate = LondonDate.today(now);
    const time: string = londonTimeOfDay(now);
    const matching: readonly CourtSlot[] = wanted.filter(
      (slot: CourtSlot) => !(slot.id.date.equals(today) && slot.id.startTime <= time),
    );
    const slotIds: readonly SlotId[] = matching.map((slot: CourtSlot) => slot.id);

    // Send before record: a failed send leaves no history, so the retry sends again instead of skipping.
    let messageId: string;
    try {
      messageId = await this.sender.send(this.composer.composeWelcome(preferences, matching));
    } catch (error: unknown) {
      // By class, not by name, so only the port's own signal counts (S13 D12).
      if (!(error instanceof PermanentEmailRejection)) {
        throw error;
      }
      // D8: a notification needs at least one slot, so a no-courts welcome has nothing to record. With slots, the
      // `failed` item makes AP-07 skip this user next time instead of retrying an address SES refused for good.
      const recorded: boolean = matching.length === 0
        ? false
        : await this.notifications.record(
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
        recorded,
      };
    }
    // D8: only a welcome with courts is recorded, so History shows it and AP-07 won't send the same set again. A
    // no-courts welcome is deliberately unrecorded; D11 accepts the rare repeat that follows.
    const recorded: boolean = matching.length === 0
      ? false
      : await this.notifications.record(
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

function skipped(userId: UserId, reason: WelcomeSkipReason): SendWelcomeResult {
  return { userId: userId.value, outcome: "skipped", reason };
}
