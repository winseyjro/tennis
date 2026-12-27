import {
  type DeliveryStatus,
  Notification,
  type NotificationProps,
} from "../../../../src/domain/notifications/Notification";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";

const USER: UserId = UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23");
const SENT_AT: Date = new Date("2026-12-24T10:15:09.412Z");

// The DATA_MODEL.md §3.4 example slots, plus one on another court and date.
const SUN_10: string = "highbury-tennis#2026-12-27#10:00";
const SUN_11: string = "highbury-tennis#2026-12-27#11:00";
const FRI_07: string = "tennis-court-outdoor#2026-11-13#07:00";

function ids(...values: readonly string[]): SlotId[] {
  return values.map((value: string) => SlotId.parse(value));
}

function strings(slotIds: readonly SlotId[]): string[] {
  return slotIds.map((slotId: SlotId) => slotId.toString());
}

/** Valid props with `overrides` applied, so each rejection case changes only the field it is about. */
function props(overrides: Partial<NotificationProps> = {}): NotificationProps {
  return {
    userId: USER,
    sentAt: SENT_AT,
    slotIds: ids(SUN_10, SUN_11),
    deliveryStatus: "sent",
    messageId: "0102018d-example",
    ...overrides,
  };
}

/** Runs `fn` and returns the ValidationError it throws, so a test can inspect its message and details. */
function validationErrorFrom(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a ValidationError, but nothing was thrown");
}

/** The message and every detail, so a test can check what the error names without fixing where it says it. */
function textOf(error: ValidationError): string {
  return [error.message, ...error.details].join("\n");
}

describe("R11.1 Notification.create rejects invalid props, naming the failing field", () => {
  it.each(["sent", "failed", "bounced"] as const)("accepts deliveryStatus %s", (status: DeliveryStatus) => {
    expect(Notification.create(props({ deliveryStatus: status })).deliveryStatus).toBe(status);
  });

  // A NaN Date would serialise as "Invalid Date" or throw in toISOString, and it would sort nowhere in the
  // NotificationHistory sort key, so it is rejected here rather than in S04's mapper.
  it("rejects an invalid sentAt", () => {
    const error: ValidationError = validationErrorFrom(() =>
      Notification.create(props({ sentAt: new Date("not a date") })),
    );
    expect(textOf(error)).toContain("sentAt");
  });

  // An email always lists at least one slot, and an empty set would make every later empty match look "already
  // notified" (AP-07).
  it("rejects an empty slotIds list", () => {
    const error: ValidationError = validationErrorFrom(() => Notification.create(props({ slotIds: [] })));
    expect(textOf(error)).toContain("slotIds");
  });

  // Distinct instances with the same value: repeats are detected by SlotId value, not by object identity.
  it("rejects a repeated slot ID and names it", () => {
    const error: ValidationError = validationErrorFrom(() =>
      Notification.create(props({ slotIds: ids(SUN_10, SUN_11, SUN_10) })),
    );
    expect(textOf(error)).toContain(SUN_10);
    expect(textOf(error)).not.toContain(SUN_11);
  });

  // The type rules out other statuses at compile time, but S04's mapper builds props from stored strings.
  it("rejects an unknown deliveryStatus", () => {
    const error: ValidationError = validationErrorFrom(() =>
      Notification.create(props({ deliveryStatus: "pending" as DeliveryStatus })),
    );
    expect(textOf(error)).toContain("deliveryStatus");
  });

  // Every factory reports one detail per problem (design, Components and Interfaces).
  it("reports each broken field when several are broken", () => {
    const error: ValidationError = validationErrorFrom(() =>
      Notification.create(
        props({ sentAt: new Date(Number.NaN), slotIds: [], deliveryStatus: "pending" as DeliveryStatus }),
      ),
    );
    expect(error.details).toHaveLength(3);
    expect(error.details.some((detail: string) => detail.includes("sentAt"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("slotIds"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("deliveryStatus"))).toBe(true);
  });
});

describe("R11.2 Notification holds its slot IDs sorted by toString, and their count", () => {
  it("sorts the slot IDs and sets slotCount", () => {
    const notification: Notification = Notification.create(props({ slotIds: ids(FRI_07, SUN_11, SUN_10) }));
    expect(strings(notification.slotIds)).toEqual([SUN_10, SUN_11, FRI_07]);
    expect(notification.slotCount).toBe(3);
  });

  // Plain string order, as Array.prototype.sort gives, so the stored order doesn't depend on the process locale:
  // "#" (0x23) sorts before "-" (0x2d), so court "a" comes before court "a-1".
  it("sorts by code unit, not by locale", () => {
    const notification: Notification = Notification.create(
      props({ slotIds: ids("a-1#2026-12-27#10:00", "a#2026-12-27#10:00") }),
    );
    expect(strings(notification.slotIds)).toEqual(["a#2026-12-27#10:00", "a-1#2026-12-27#10:00"]);
  });

  it("has slotCount 1 for a single slot", () => {
    expect(Notification.create(props({ slotIds: ids(SUN_10) })).slotCount).toBe(1);
  });

  it("keeps userId, sentAt, deliveryStatus and messageId", () => {
    const notification: Notification = Notification.create(props({ deliveryStatus: "bounced" }));
    expect(notification.userId.equals(USER)).toBe(true);
    expect(notification.sentAt.toISOString()).toBe("2026-12-24T10:15:09.412Z");
    expect(notification.deliveryStatus).toBe("bounced");
    expect(notification.messageId).toBe("0102018d-example");
  });

  // A failed send has no SES message ID.
  it("allows no messageId", () => {
    expect(Notification.create(props({ messageId: undefined })).messageId).toBeUndefined();
  });

  it("doesn't reorder the caller's array", () => {
    const input: SlotId[] = ids(SUN_11, SUN_10);
    Notification.create(props({ slotIds: input }));
    expect(strings(input)).toEqual([SUN_11, SUN_10]);
  });
});

describe("R11.3 coversSameSlotsAs ignores order and repeats in the argument", () => {
  const notification: Notification = Notification.create(props({ slotIds: ids(SUN_10, SUN_11, FRI_07) }));

  it("is true for the same slots in the same order", () => {
    expect(notification.coversSameSlotsAs(ids(SUN_10, SUN_11, FRI_07))).toBe(true);
  });

  // AP-06 returns slots in any order, so the notifier compares sets.
  it("is true for the same slots in another order", () => {
    expect(notification.coversSameSlotsAs(ids(FRI_07, SUN_10, SUN_11))).toBe(true);
  });

  it("is true when the argument repeats a slot", () => {
    expect(notification.coversSameSlotsAs(ids(SUN_11, FRI_07, SUN_10, SUN_11, FRI_07))).toBe(true);
  });
});

describe("R11.4 coversSameSlotsAs is false when a slot is added or removed", () => {
  const notification: Notification = Notification.create(props({ slotIds: ids(SUN_10, SUN_11) }));

  it("is false with one slot added", () => {
    expect(notification.coversSameSlotsAs(ids(SUN_10, SUN_11, FRI_07))).toBe(false);
  });

  it("is false with one slot removed", () => {
    expect(notification.coversSameSlotsAs(ids(SUN_10))).toBe(false);
  });

  // Same count, different set: a length check alone isn't enough.
  it("is false with one slot replaced", () => {
    expect(notification.coversSameSlotsAs(ids(SUN_10, FRI_07))).toBe(false);
  });

  // A repeat must not make up for a missing slot.
  it("is false when a repeat stands in for a removed slot", () => {
    expect(notification.coversSameSlotsAs(ids(SUN_10, SUN_10))).toBe(false);
  });

  it("is false for an empty argument", () => {
    expect(notification.coversSameSlotsAs([])).toBe(false);
  });
});
