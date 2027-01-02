import type { Preferences } from "../../domain/preferences/Preferences";
import type { UserId } from "../../domain/shared/UserId";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { Clock } from "../ports/Clock";
import { type EmailSender, PermanentEmailRejection } from "../ports/EmailSender";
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
  };

/**
 * S19: the "alerts saved" email after a later save that changed the user's choices. Lists the wanted open slots that
 * haven't started, or says none are free. It takes no NotificationRepository on purpose: it neither reads the history
 * (no already-emailed check, no daily cap) nor writes it (Q2, Q3), so alerts, History and AP-07 are unaffected.
 */
export class SendSavedEmail {
  constructor(
    private readonly preferences: PreferencesRepository,
    private readonly slots: Pick<SlotRepository, "listOpenForCourtDay">,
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
    try {
      const messageId: string = await this.sender.send(this.composer.composeSaved(preferences, matching));
      return { userId: userId.value, outcome: "sent", slotCount: matching.length, messageId };
    } catch (error: unknown) {
      // By class, not by name, so only the port's own signal counts (S13 D12). Nothing is recorded, so the next
      // save tries again.
      if (!(error instanceof PermanentEmailRejection)) {
        throw error;
      }
      return {
        userId: userId.value,
        outcome: "failed",
        reason: "rejected",
        slotCount: matching.length,
        error: error.message,
      };
    }
  }
}

function skipped(userId: UserId, reason: SavedSkipReason): SendSavedResult {
  return { userId: userId.value, outcome: "skipped", reason };
}
