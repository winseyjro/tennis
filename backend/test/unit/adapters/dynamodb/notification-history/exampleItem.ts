// The DATA_MODEL.md §3.4 example item, shared by the NotificationHistory schema, mapper and repository tests. It is
// the item exampleNotification() maps to. Not a test file itself.
import { Notification } from "../../../../../src/domain/notifications/Notification";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../../src/domain/slots/SlotId";

export const EXAMPLE_USER_ID: string = "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23";
export const EXAMPLE_SENT_AT: string = "2026-12-24T10:15:09.412Z";

export const EXAMPLE_ITEM: Readonly<Record<string, unknown>> = {
  userId: EXAMPLE_USER_ID,
  sentAt: EXAMPLE_SENT_AT,
  slotIds: ["highbury-tennis#2026-12-27#10:00", "highbury-tennis#2026-12-27#11:00"],
  slotCount: 2,
  deliveryStatus: "sent",
  sesMessageId: "0102018d-example",
  // ⌊sentAt ms / 1000⌋ + 90 days (7,776,000 s), design D8.
  ttl: 1805883309,
};

/** The notification behind EXAMPLE_ITEM, with its slots given out of order (the stored list is sorted). */
export function exampleNotification(userId: string = EXAMPLE_USER_ID): Notification {
  return Notification.create({
    userId: UserId.of(userId),
    sentAt: new Date(EXAMPLE_SENT_AT),
    slotIds: [SlotId.parse("highbury-tennis#2026-12-27#11:00"), SlotId.parse("highbury-tennis#2026-12-27#10:00")],
    deliveryStatus: "sent",
    messageId: "0102018d-example",
  });
}

/** The example item with one attribute removed. */
export function exampleWithout(attribute: string): Record<string, unknown> {
  const item: Record<string, unknown> = { ...EXAMPLE_ITEM };
  delete item[attribute];
  return item;
}
