import { CourtDayHour } from "../../domain/preferences/CourtDayHour";
import type { UserId } from "../../domain/shared/UserId";
import type { SlotChange } from "../../domain/slots/SlotChange";
import type { SubscriptionRepository } from "../ports/SubscriptionRepository";
import type { UserNotificationQueue } from "../ports/UserNotificationQueue";

export interface FindSubscribersResult {
  readonly slotsOpened: number; // changes where opensSlot()
  readonly keysQueried: number; // distinct CourtDayHour keys
  readonly usersQueued: number; // distinct users enqueued
}

/** The stream handler's job for one batch: find who is subscribed to the slots that opened (AP-04) and queue one
 *  notification message per user. */
export class FindSubscribersForOpenedSlots {
  constructor(
    private readonly subscriptions: SubscriptionRepository,
    private readonly queue: UserNotificationQueue,
  ) {}

  /** Non-openings are ignored. Port errors propagate, so the stream retries the batch. */
  async execute(changes: readonly SlotChange[]): Promise<FindSubscribersResult> {
    const opened: readonly SlotChange[] = changes.filter((change: SlotChange) => change.opensSlot());

    // Keyed by string, because CourtDayHour has no identity: a 10:00 and a 10:30 opening on one court-day share a
    // key, so they share one query (DATA_MODEL.md AP-04, D16).
    const keys: Map<string, CourtDayHour> = new Map<string, CourtDayHour>();
    for (const change of opened) {
      const key: CourtDayHour = CourtDayHour.fromSlot(change.after.id);
      keys.set(key.toString(), key);
    }

    // The queries are independent reads, so they run in parallel (D16). Any rejection rejects the batch before the
    // enqueue, so no user is queued from a partial result.
    const subscribers: readonly (readonly UserId[])[] = await Promise.all(
      [...keys.values()].map((key: CourtDayHour) => this.subscriptions.userIdsFor(key)),
    );

    // By value: a user subscribed to two opened keys comes back as two UserId instances, but gets one message.
    const users: Map<string, UserId> = new Map<string, UserId>();
    for (const userId of subscribers.flat()) {
      users.set(userId.value, userId);
    }

    // No call for nobody: an empty enqueue would be a wasted SQS request (R17.4).
    if (users.size > 0) {
      await this.queue.enqueue([...users.values()]);
    }

    return { slotsOpened: opened.length, keysQueried: keys.size, usersQueued: users.size };
  }
}
