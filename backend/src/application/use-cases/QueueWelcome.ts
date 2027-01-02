import type { UserNotificationQueue } from "../ports/UserNotificationQueue";
import type { UserId } from "../../domain/shared/UserId";

/**
 * S14: queue the welcome email for a user who has just saved preferences for the first time. The rule for calling it
 * lives in the subscription-sync handler, because it depends on the stream record (event name and age), which the
 * application layer doesn't see.
 */
export class QueueWelcome {
  constructor(private readonly queue: Pick<UserNotificationQueue, "enqueueKind">) {}

  /** Throws whatever the queue throws, so the caller decides whether a failure matters. */
  async execute(userId: UserId): Promise<void> {
    await this.queue.enqueueKind(userId, "welcome");
  }
}
