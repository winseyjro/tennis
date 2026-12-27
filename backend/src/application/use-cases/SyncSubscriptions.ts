import type { CourtDayHour } from "../../domain/preferences/CourtDayHour";
import type { Preferences } from "../../domain/preferences/Preferences";
import { type SubscriptionChanges, SubscriptionPlan } from "../../domain/preferences/SubscriptionPlan";
import { ValidationError } from "../../domain/shared/errors";
import type { UserId } from "../../domain/shared/UserId";
import type { SubscriptionRepository } from "../ports/SubscriptionRepository";

export interface SyncSubscriptionsResult {
  readonly userId: string;
  readonly added: number;
  readonly removed: number;
}

/** The preferences stream's job for one user: make the user's subscription rows match their current preferences
 *  (AP-12, AP-13). It reconciles against the stored rows instead of replaying the change, so a retry or an earlier
 *  partial failure is repaired by the next run (DATA_MODEL.md §4 "Keeping subscriptions in sync", D18). */
export class SyncSubscriptions {
  constructor(
    private readonly subscriptions: SubscriptionRepository,
    private readonly plan: SubscriptionPlan = new SubscriptionPlan(),
  ) {}

  /** `current` is the stream's NewImage as Preferences, or null for a REMOVE. Port errors propagate. */
  async execute(userId: UserId, current: Preferences | null): Promise<SyncSubscriptionsResult> {
    // Checked before any read: syncing another user's preferences into this user's rows would be a decoder bug
    // (S07), and even paused preferences would remove the wrong rows.
    if (current !== null && !current.userId.equals(userId)) {
      throw new ValidationError(`Preferences for user ${current.userId.value} can't be synced for user ${userId.value}`);
    }

    // Paused preferences have no keys (D7), so null and inactive both remove every row with no branch here.
    const desired: readonly CourtDayHour[] = current?.subscriptionKeys() ?? [];
    const actual: readonly CourtDayHour[] = await this.subscriptions.keysFor(userId);
    const changes: SubscriptionChanges = this.plan.reconcile(desired, actual);

    // Skipped when the rows already match, so a retried sync writes nothing (R19.2).
    if (changes.add.length > 0 || changes.remove.length > 0) {
      await this.subscriptions.apply(userId, changes.add, changes.remove);
    }

    return { userId: userId.value, added: changes.add.length, removed: changes.remove.length };
  }
}
