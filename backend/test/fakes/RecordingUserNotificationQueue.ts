import type { NotificationKind, UserNotificationQueue } from "../../src/application/ports/UserNotificationQueue";
import type { UserId } from "../../src/domain/shared/UserId";

export interface RecordingUserNotificationQueueOptions {
  /** Shared with other fakes, so a test can check the order of calls across them. */
  readonly journal?: string[];
}

/** A UserNotificationQueue that records the user IDs of every enqueue call (and welcome calls separately) and accepts them all. */
export class RecordingUserNotificationQueue implements UserNotificationQueue {
  readonly calls: (readonly UserId[])[] = [];
  /** The user of every enqueueKind(userId, "welcome") call, kept apart from `calls` so alert assertions don't see welcomes. */
  readonly welcomeCalls: UserId[] = [];
  /** S19: the user of every enqueueKind(userId, "saved") call. */
  readonly savedCalls: UserId[] = [];
  private readonly journal: string[];

  constructor(options: RecordingUserNotificationQueueOptions = {}) {
    this.journal = options.journal ?? [];
  }

  // Not `async`, so the journal entry is pushed at call time and parallel calls are journalled in call order.
  enqueue(userIds: readonly UserId[]): Promise<void> {
    this.journal.push(["enqueue users", ...userIds.map((userId: UserId) => userId.value)].join(" "));
    // A copy, so a caller that reuses its array can't change what was recorded.
    this.calls.push([...userIds]);
    return Promise.resolve();
  }

  /** S19 D6: the one call both kinds use. Welcomes and saved emails are kept apart, and apart from `calls`. */
  enqueueKind(userId: UserId, kind: NotificationKind): Promise<void> {
    this.journal.push(`enqueue ${kind} ${userId.value}`);
    (kind === "welcome" ? this.welcomeCalls : this.savedCalls).push(userId);
    return Promise.resolve();
  }
}
