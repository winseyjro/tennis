import type { Notification } from "../../domain/notifications/Notification";
import type { UserId } from "../../domain/shared/UserId";
import type { Page, PageRequest } from "./Page";

/** Sent emails per user (the NotificationHistory table: partition key userId, sort key sentAt). */
export interface NotificationRepository {
  /** AP-07: the user's notification with the latest sentAt (to the millisecond), or null when there is none. */
  latestFor(userId: UserId): Promise<Notification | null>;
  /**
   * AP-08: stores the notification and resolves true. Resolves false, and writes nothing, when the user already has a
   * notification with the same sentAt: a failed attribute_not_exists condition is a result, not an exception
   * (SOFTWARE_ARCHITECTURE.md §6.2 rule 4, S03 D12).
   */
  record(notification: Notification): Promise<boolean>;
  /**
   * AP-11: the user's notifications, newest first. Rejects with ValidationError for a limit outside 1–100 or a cursor
   * this method didn't issue for `userId` (malformed, or another user's: §6.2 rule 6).
   */
  listFor(userId: UserId, page: PageRequest): Promise<Page<Notification>>;
}
