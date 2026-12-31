import type { UserNotificationQueue } from "../../src/application/ports/UserNotificationQueue";
import type { UserId } from "../../src/domain/shared/UserId";

export interface RecordingUserNotificationQueueOptions {
  /** Shared with other fakes, so a test can check the order of calls across them. */
  readonly journal?: string[];
}

/** A UserNotificationQueue that records the user IDs of every enqueue call (and welcome calls separately) and accepts them all. */
export class RecordingUserNotificationQueue implements UserNotificationQueue {
  readonly calls: (readonly UserId[])[] = [];
  /** The user of every enqueueWelcome call, kept apart from `calls` so alert assertions don't see welcomes. */
  readonly welcomeCalls: UserId[] = [];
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

  enqueueWelcome(userId: UserId): Promise<void> {
    this.journal.push(`enqueue welcome ${userId.value}`);
    this.welcomeCalls.push(userId);
    return Promise.resolve();
  }
}
