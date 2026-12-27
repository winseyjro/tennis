import type { SubscriptionRepository } from "../../src/application/ports/SubscriptionRepository";
import type { CourtDayHour } from "../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../src/domain/shared/errors";
import type { UserId } from "../../src/domain/shared/UserId";

/** One accepted apply call, with copies of its lists. */
export interface AppliedSubscription {
  readonly userId: UserId;
  readonly add: readonly CourtDayHour[];
  readonly remove: readonly CourtDayHour[];
}

export interface InMemorySubscriptionRepositoryOptions {
  /** Shared with other fakes, so a test can check the order of calls across them. */
  readonly journal?: string[];
}

interface Row {
  readonly key: CourtDayHour;
  readonly userId: UserId;
}

/**
 * A SubscriptionRepository held as a set of (key, user) pairs, like the table's (courtDayHour, userId) primary key.
 * It must pass the same contract suite as S04's DynamoDB repository (D21), so the use-case tests that rely on it mean
 * the same thing in AWS.
 */
export class InMemorySubscriptionRepository implements SubscriptionRepository {
  /** Every accepted apply call, in call order. Rejected calls are left out, because they change nothing. */
  readonly applies: AppliedSubscription[] = [];
  private readonly journal: string[];
  // Keyed by the pair's strings, so keys and users compare by value, never by instance.
  private readonly rows: Map<string, Row> = new Map<string, Row>();

  constructor(options: InMemorySubscriptionRepositoryOptions = {}) {
    this.journal = options.journal ?? [];
  }

  // Not `async`, and the journal entry is pushed before returning, so it is recorded at call time; subclasses in tests
  // can override these methods to inject failures.
  userIdsFor(key: CourtDayHour): Promise<readonly UserId[]> {
    const wanted: string = key.toString();
    this.journal.push(`userIdsFor ${wanted}`);
    const users: UserId[] = [...this.rows.values()]
      .filter((row: Row) => row.key.toString() === wanted)
      .map((row: Row) => row.userId);
    return Promise.resolve(users);
  }

  keysFor(userId: UserId): Promise<readonly CourtDayHour[]> {
    this.journal.push(`keysFor ${userId.toString()}`);
    const keys: CourtDayHour[] = [...this.rows.values()]
      .filter((row: Row) => row.userId.equals(userId))
      .map((row: Row) => row.key);
    return Promise.resolve(keys);
  }

  apply(userId: UserId, add: readonly CourtDayHour[], remove: readonly CourtDayHour[]): Promise<void> {
    this.journal.push(`apply ${userId.toString()}`);
    // Checked before any write, so a rejected call changes nothing. A rejected promise rather than a throw, as an
    // async DynamoDB call would give.
    const removed: Set<string> = new Set<string>(remove.map((key: CourtDayHour) => key.toString()));
    const both: string[] = [
      ...new Set<string>(add.map((key: CourtDayHour) => key.toString()).filter((k: string) => removed.has(k))),
    ];
    if (both.length > 0) {
      return Promise.reject(
        new ValidationError(
          `Subscription keys both added and removed for user ${userId.toString()}`,
          both.map((k: string) => `${k} is in both add and remove`),
        ),
      );
    }
    this.applies.push({ userId, add: [...add], remove: [...remove] });
    // Setting an existing pair and deleting a missing one are no-ops, which makes apply idempotent (AP-13).
    for (const key of add) {
      this.rows.set(pairId(key, userId), { key, userId });
    }
    for (const key of remove) {
      this.rows.delete(pairId(key, userId));
    }
    return Promise.resolve();
  }
}

// "#" can't appear in a UserId, and the key's own "#"s come first, so the pair string is unambiguous.
function pairId(key: CourtDayHour, userId: UserId): string {
  return `${key.toString()}#${userId.toString()}`;
}
