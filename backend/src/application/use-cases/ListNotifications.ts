import type { Notification } from "../../domain/notifications/Notification";
import type { UserId } from "../../domain/shared/UserId";
import type { NotificationRepository } from "../ports/NotificationRepository";
import type { Page } from "../ports/Page";

/** Fixed page size for the notification history (DATA_MODEL.md AP-11 "Limit 20", D19). */
export const NOTIFICATIONS_PAGE_SIZE: number = 20;

/** The notification-history API's read (AP-11). S07 wires it to GET /me/notifications. */
export class ListNotifications {
  constructor(private readonly notifications: NotificationRepository) {}

  /**
   * One page, newest first. The cursor is opaque and passed through unchanged: the repository checks that it was
   * issued for this user (§6.2 rule 6), so the use case neither parses nor validates it.
   */
  execute(userId: UserId, cursor?: string): Promise<Page<Notification>> {
    return this.notifications.listFor(userId, { limit: NOTIFICATIONS_PAGE_SIZE, cursor });
  }
}
