import type { UserNotificationQueue } from "../ports/UserNotificationQueue";
import type { UserId } from "../../domain/shared/UserId";

/**
 * S19: queue the "alerts saved" email for a user whose later save changed their choices. Whether a record qualifies is
 * decided in the subscription-sync handler, because it depends on the stream record (event name and age).
 */
export class QueueSavedEmail {
  constructor(private readonly queue: Pick<UserNotificationQueue, "enqueueKind">) {}

  /** Throws whatever the queue throws, so the caller decides whether a failure matters. */
  async execute(userId: UserId): Promise<void> {
    await this.queue.enqueueKind(userId, "saved");
  }
}
