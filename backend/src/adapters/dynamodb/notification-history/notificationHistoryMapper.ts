import { Notification } from "../../../domain/notifications/Notification";
import { ValidationError } from "../../../domain/shared/errors";
import { UserId } from "../../../domain/shared/UserId";
import { SlotId } from "../../../domain/slots/SlotId";
import { invalidItem, parseItem } from "../itemErrors";
import { NotificationHistoryItem } from "./NotificationHistoryItem";

const TABLE: string = "NotificationHistory";

// The item key attributes, named in every error so a bad item can be found in the table.
const KEY_NAMES: readonly string[] = ["userId", "sentAt"];

// DATA_MODEL.md §3.4: history expires 90 days after it was sent.
const TTL_SECONDS: number = 90 * 86_400;

/** The stored item for `notification` (AP-08). */
export function toItem(notification: Notification): NotificationHistoryItem {
  const sentAt: Date = notification.sentAt;
  return {
    userId: notification.userId.value,
    sentAt: sentAt.toISOString(),
    // Notification keeps its slot IDs sorted, so the stored list is sorted too (§3.4) and AP-07 dedupe compares sets.
    slotIds: notification.slotIds.map((slotId: SlotId) => slotId.toString()),
    slotCount: notification.slotCount,
    deliveryStatus: notification.deliveryStatus,
    // Omitted rather than undefined, so the stored item has no attribute for a failed send.
    ...(notification.messageId !== undefined && { sesMessageId: notification.messageId }),
    // Floored, so the milliseconds of sentAt never make the TTL fractional (D8).
    ttl: Math.floor(sentAt.getTime() / 1000) + TTL_SECONDS,
  };
}

/**
 * The notification a stored item describes. Parses with NotificationHistoryItem first (rule 3), then builds through
 * the domain factories; any failure is one ValidationError naming the item key and every failing field.
 */
export function toDomain(item: unknown): Notification {
  const parsed: NotificationHistoryItem = parseItem(NotificationHistoryItem, item, TABLE, KEY_NAMES);
  const details: string[] = [];
  const userId: UserId | undefined = attempt(() => UserId.of(parsed.userId), "userId", details);
  const slotIds: (SlotId | undefined)[] = parsed.slotIds.map((value: string, index: number) =>
    attempt(() => SlotId.parse(value), `slotIds.${index}`, details),
  );
  if (userId === undefined || details.length > 0) {
    throw invalidItem(TABLE, item, KEY_NAMES, details);
  }
  try {
    return Notification.create({
      userId,
      sentAt: new Date(parsed.sentAt),
      // No details means every slot ID parsed; the filter only narrows the type.
      slotIds: slotIds.filter((slotId: SlotId | undefined): slotId is SlotId => slotId !== undefined),
      deliveryStatus: parsed.deliveryStatus,
      messageId: parsed.sesMessageId,
    });
  } catch (error: unknown) {
    // Its details already name the field ("slotIds repeats …").
    if (error instanceof ValidationError) throw invalidItem(TABLE, item, KEY_NAMES, error.details);
    throw error;
  }
}

/** `build()`, or undefined with `<path>: <message>` added to `details` when it throws a ValidationError. */
function attempt<T>(build: () => T, path: string, details: string[]): T | undefined {
  try {
    return build();
  } catch (error: unknown) {
    if (!(error instanceof ValidationError)) throw error;
    details.push(`${path}: ${error.message}`);
    return undefined;
  }
}
