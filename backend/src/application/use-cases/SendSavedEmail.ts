import { Notification } from "../../domain/notifications/Notification";
import type { Preferences } from "../../domain/preferences/Preferences";
import type { UserId } from "../../domain/shared/UserId";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotId } from "../../domain/slots/SlotId";
import type { Clock } from "../ports/Clock";
import { type EmailSender, PermanentEmailRejection } from "../ports/EmailSender";
import type { NotificationRepository } from "../ports/NotificationRepository";
import type { PreferencesRepository } from "../ports/PreferencesRepository";
import type { SlotRepository } from "../ports/SlotRepository";
import type { EmailComposer } from "../services/EmailComposer";
import { currentOpenSlots } from "../services/currentOpenSlots";
import type { NotifyUserLimits } from "./NotifyUser";

export type SavedSkipReason = "no-preferences" | "inactive" | "recipient-not-allowed";

export type SendSavedResult =
  | {
    readonly userId: string;
    readonly outcome: "sent";
    readonly slotCount: number;
    readonly messageId: string;
    /** False when the email listed no slots, or when the repository reports the item already existed. */
    readonly recorded: boolean;
  }
  | {
    readonly userId: string;
    readonly outcome: "skipped";
    readonly reason: SavedSkipReason;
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

/**
 * S19: the "alerts saved" email after a later save that changed the user's choices. Lists the wanted open slots that
 * haven't started, or says none are free. Like the welcome it records a Notification when the email lists slots, so
 * History shows it and the daily cap counts it (task 14). It never reads the history: no already-emailed check and no
 * daily-cap check (Q3), so only AP-08 is used.
 */
export class SendSavedEmail {
  constructor(
    private readonly preferences: PreferencesRepository,
    private readonly slots: Pick<SlotRepository, "listOpenForCourtDay">,
    private readonly notifications: Pick<NotificationRepository, "record">,
    private readonly sender: EmailSender,
    private readonly composer: EmailComposer,
    private readonly clock: Clock,
    private readonly limits: NotifyUserLimits,
  ) { }

  /** Port errors propagate so SQS retries the message; PermanentEmailRejection becomes the `failed` outcome. */
  async execute(userId: UserId): Promise<SendSavedResult> {
    // AP-05 at send time, so a burst of saves each lists courts for the latest choices (D9).
    const preferences: Preferences | null = await this.preferences.get(userId);
    if (preferences === null) {
      return skipped(userId, "no-preferences");
    }
    if (!preferences.active) {
      return skipped(userId, "inactive");
    }
    // S13's dev guard, before the slot reads so a blocked user costs one read.
    const allowed: ReadonlySet<string> | null = this.limits.allowedRecipients;
    if (allowed !== null && !allowed.has(preferences.email.toLowerCase())) {
      return skipped(userId, "recipient-not-allowed");
    }
    const matching: readonly CourtSlot[] = await currentOpenSlots(preferences, this.slots, this.clock.now());
    const slotIds: readonly SlotId[] = matching.map((slot: CourtSlot) => slot.id);
    let messageId: string;
    try {
      messageId = await this.sender.send(this.composer.composeSaved(preferences, matching));
    } catch (error: unknown) {
      // By class, not by name, so only the port's own signal counts (S13 D12).
      if (!(error instanceof PermanentEmailRejection)) {
        throw error;
      }
      // A notification needs at least one slot, so the no-courts form has nothing to record (as the welcome, S14 D8).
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
    // Send before record: a failed send leaves no history, so the retry sends again instead of skipping.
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

function skipped(userId: UserId, reason: SavedSkipReason): SendSavedResult {
  return { userId: userId.value, outcome: "skipped", reason };
}
