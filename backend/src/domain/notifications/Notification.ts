import { ValidationError } from "../shared/errors";
import type { UserId } from "../shared/UserId";
import type { SlotId } from "../slots/SlotId";

/** How an email ended up (DATA_MODEL.md §3.4). */
export type DeliveryStatus = "sent" | "failed" | "bounced";

// Checked at runtime as well as by the type, because S04's mapper builds props from stored strings.
const DELIVERY_STATUSES: readonly string[] = ["sent", "failed", "bounced"] satisfies readonly DeliveryStatus[];

export interface NotificationProps {
  readonly userId: UserId;
  readonly sentAt: Date;
  readonly slotIds: readonly SlotId[];
  readonly deliveryStatus: DeliveryStatus;
  /** SES message ID; stored as sesMessageId (S04). Undefined when the send failed. */
  readonly messageId: string | undefined;
}

/** One email sent to a user, and the set of slots it listed (NotificationHistory, AP-07 and AP-08). */
export class Notification {
  readonly slotCount: number;

  private constructor(
    readonly userId: UserId,
    readonly sentAt: Date,
    readonly slotIds: readonly SlotId[],
    readonly deliveryStatus: DeliveryStatus,
    readonly messageId: string | undefined,
  ) {
    this.slotCount = slotIds.length;
  }

  /**
   * sentAt a valid Date, at least one slot ID with no repeats, and a known status. Throws ValidationError with one
   * detail per problem. Slot IDs are kept sorted by toString, the order NotificationHistory stores (DATA_MODEL.md
   * §3.4 "Sorted").
   */
  static create(props: NotificationProps): Notification {
    const details: string[] = [];
    if (Number.isNaN(props.sentAt.getTime())) {
      details.push("sentAt must be a valid date");
    }
    if (props.slotIds.length === 0) {
      details.push("slotIds must list at least one slot");
    }
    // Keyed by toString so repeats are found by value: two SlotId instances for the same slot are the same slot.
    const byKey: Map<string, SlotId> = new Map<string, SlotId>();
    const repeated: Set<string> = new Set<string>();
    for (const slotId of props.slotIds) {
      const key: string = slotId.toString();
      if (byKey.has(key)) {
        repeated.add(key);
      }
      byKey.set(key, slotId);
    }
    // One detail per repeated ID, however often it repeats.
    for (const key of repeated) {
      details.push(`slotIds repeats ${key}`);
    }
    if (!DELIVERY_STATUSES.includes(props.deliveryStatus)) {
      details.push(
        `deliveryStatus must be one of ${DELIVERY_STATUSES.join(", ")}, got ${JSON.stringify(props.deliveryStatus)}`,
      );
    }
    if (details.length > 0) {
      // The message names no slot ID, so the details alone say which ID repeats.
      throw new ValidationError("Invalid notification", details);
    }
    // Default sort compares UTF-16 code units, so the stored order doesn't depend on the process locale.
    const sorted: readonly SlotId[] = [...byKey.keys()].sort().map((key: string) => byKey.get(key) as SlotId);
    // A copy, because Date is mutable and the caller may reuse theirs.
    return new Notification(
      props.userId,
      new Date(props.sentAt.getTime()),
      sorted,
      props.deliveryStatus,
      props.messageId,
    );
  }

  /** Set equality on SlotId strings, ignoring order and repeats in the argument (AP-07 dedupe). */
  coversSameSlotsAs(slotIds: readonly SlotId[]): boolean {
    const other: Set<string> = new Set<string>(slotIds.map((slotId: SlotId) => slotId.toString()));
    // Own IDs are distinct, so equal sizes plus every own ID present means the sets are equal.
    return other.size === this.slotIds.length && this.slotIds.every((slotId: SlotId) => other.has(slotId.toString()));
  }
}
