import type { CourtDayHour } from "../../domain/preferences/CourtDayHour";
import type { UserId } from "../../domain/shared/UserId";

/**
 * Subscription rows (the CourtSubscription table): a set of (key, user) pairs, read by key for the stream handler and
 * by user for the sync, and written per user (DATA_MODEL.md §3.2, §4).
 */
export interface SubscriptionRepository {
  /** AP-04: every user subscribed to the key, each once, any order. */
  userIdsFor(key: CourtDayHour): Promise<readonly UserId[]>;
  /** AP-12: every key the user has a row for, each once, any order. */
  keysFor(userId: UserId): Promise<readonly CourtDayHour[]>;
  /**
   * AP-13: add then remove rows for one user. Idempotent, because the sync is retried after partial failures: adding
   * a row that exists or removing one that doesn't changes nothing. A key in both lists is a caller bug (reconcile
   * never produces one), so it rejects with ValidationError and nothing is written.
   */
  apply(userId: UserId, add: readonly CourtDayHour[], remove: readonly CourtDayHour[]): Promise<void>;
}
