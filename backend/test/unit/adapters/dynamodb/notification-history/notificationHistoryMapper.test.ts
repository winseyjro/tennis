import { NotificationHistoryItem } from "../../../../../src/adapters/dynamodb/notification-history/NotificationHistoryItem";
import { toDomain, toItem } from "../../../../../src/adapters/dynamodb/notification-history/notificationHistoryMapper";
import { Notification } from "../../../../../src/domain/notifications/Notification";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../../src/domain/slots/SlotId";
import { EXAMPLE_ITEM, EXAMPLE_SENT_AT, EXAMPLE_USER_ID, exampleNotification, exampleWithout } from "./exampleItem";

// The key as itemErrors.describeItemKey writes it, so a bad item can be found in the table.
const EXAMPLE_KEY: string = `userId="${EXAMPLE_USER_ID}" sentAt="${EXAMPLE_SENT_AT}"`;

/** The fields a caller can observe, as plain values so a failure prints a readable diff. */
function view(notification: Notification): Record<string, unknown> {
  return {
    userId: notification.userId.value,
    sentAt: notification.sentAt.toISOString(),
    slotIds: notification.slotIds.map((slotId: SlotId) => slotId.toString()),
    slotCount: notification.slotCount,
    deliveryStatus: notification.deliveryStatus,
    messageId: notification.messageId,
  };
}

/** The ValidationError that `toDomain(item)` throws; fails the test if it throws anything else or nothing. */
function rejection(item: unknown): ValidationError {
  try {
    toDomain(item);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error("toDomain accepted the item");
}

/** A sent notification at `sentAt`; messageId is "ses-x" when omitted, and none when passed as undefined. */
function notificationAt(sentAt: string, ...rest: [messageId?: string | undefined]): Notification {
  // A default parameter would also replace an explicit undefined, so check whether the argument was passed.
  const messageId: string | undefined = rest.length === 0 ? "ses-x" : rest[0];
  return Notification.create({
    userId: UserId.of(EXAMPLE_USER_ID),
    sentAt: new Date(sentAt),
    slotIds: [SlotId.parse("highbury-tennis#2026-12-27#10:00")],
    deliveryStatus: "sent",
    messageId,
  });
}

describe("R11.2 / R11.5 / AP-08 toItem writes the DATA_MODEL.md §3.4 attributes", () => {
  it("gives exactly the §3.4 example for the example notification", () => {
    // toStrictEqual: no extra attributes and none set to undefined.
    expect(toItem(exampleNotification())).toStrictEqual(EXAMPLE_ITEM);
  });

  it("writes slotIds in the notification's sorted order, with slotCount", () => {
    const notification: Notification = Notification.create({
      userId: UserId.of(EXAMPLE_USER_ID),
      sentAt: new Date(EXAMPLE_SENT_AT),
      slotIds: [
        SlotId.parse("tennis-court-outdoor#2026-11-13#07:00"),
        SlotId.parse("highbury-tennis#2026-12-27#11:00"),
        SlotId.parse("highbury-tennis#2026-12-27#10:00"),
      ],
      deliveryStatus: "failed",
      messageId: undefined,
    });
    expect(toItem(notification)).toMatchObject({
      slotIds: [
        "highbury-tennis#2026-12-27#10:00",
        "highbury-tennis#2026-12-27#11:00",
        "tennis-court-outdoor#2026-11-13#07:00",
      ],
      slotCount: 3,
      deliveryStatus: "failed",
    });
  });

  it("omits sesMessageId when the notification has no message ID", () => {
    const item: Record<string, unknown> = { ...toItem(notificationAt(EXAMPLE_SENT_AT, undefined)) };
    expect(Object.keys(item)).not.toContain("sesMessageId");
  });

  it("writes sentAt in toISOString form", () => {
    expect(toItem(notificationAt("2026-07-01T09:00:00+01:00")).sentAt).toBe("2026-07-01T08:00:00.000Z");
  });

  // D8: ⌊sentAt ms / 1000⌋ + 90 × 86,400.
  it.each([
    [EXAMPLE_SENT_AT, 1805883309],
    ["1970-01-01T00:00:00.000Z", 7776000],
    ["1970-01-01T00:00:00.999Z", 7776000], // milliseconds are dropped, not rounded
  ])("writes ttl for sentAt %s as %d", (sentAt: string, ttl: number) => {
    expect(toItem(notificationAt(sentAt)).ttl).toBe(ttl);
  });

  it("gives an item that passes NotificationHistoryItem", () => {
    expect(NotificationHistoryItem.safeParse(toItem(notificationAt(EXAMPLE_SENT_AT, undefined))).success).toBe(true);
  });
});

describe("R11.3 / R11.5 / AP-07 toDomain reads a stored item back", () => {
  it("reads the §3.4 example as the example notification", () => {
    const read: Notification = toDomain(EXAMPLE_ITEM);
    expect(read).toBeInstanceOf(Notification);
    expect(view(read)).toEqual({
      userId: EXAMPLE_USER_ID,
      sentAt: EXAMPLE_SENT_AT,
      slotIds: ["highbury-tennis#2026-12-27#10:00", "highbury-tennis#2026-12-27#11:00"],
      slotCount: 2,
      deliveryStatus: "sent",
      messageId: "0102018d-example",
    });
  });

  it("maps the §3.4 example to a notification and back to the same item", () => {
    expect(toItem(toDomain(EXAMPLE_ITEM))).toStrictEqual(EXAMPLE_ITEM);
  });

  it("reads an item without sesMessageId as a notification with no message ID", () => {
    expect(toDomain(exampleWithout("sesMessageId")).messageId).toBeUndefined();
  });

  it("reads deliveryStatus as stored", () => {
    expect(toDomain({ ...EXAMPLE_ITEM, deliveryStatus: "bounced" }).deliveryStatus).toBe("bounced");
  });
});

describe("R11.4 toDomain rejects an invalid item with a ValidationError naming the key and the fields", () => {
  it("names the key and the attribute for an unknown attribute", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, lastNotifiedSlots: [] });
    expect(error.message).toContain(EXAMPLE_KEY);
    expect(error.message).toContain("lastNotifiedSlots");
  });

  it("names every failing field, not just the first", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, deliveryStatus: "queued", ttl: -1 });
    expect(error.message).toContain(EXAMPLE_KEY);
    expect(error.details.some((detail: string) => detail.includes("deliveryStatus"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("ttl"))).toBe(true);
  });

  it("names slotCount when it doesn't match slotIds", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, slotCount: 3 });
    expect(error.message).toContain(EXAMPLE_KEY);
    expect(error.message).toContain("slotCount");
  });

  // These pass the item schema and fail in the domain (UserId.of, SlotId.parse, Notification.create), so the
  // mapper must name the key for those failures too.
  it("names the key for a slot ID that SlotId.parse rejects", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, slotIds: ["not-a-slot", "highbury-tennis#2026-12-27#11:00"] });
    expect(error.message).toContain(EXAMPLE_KEY);
    expect(error.message).toContain("slotIds");
  });

  it("names the key and the repeat for slot IDs that Notification.create rejects", () => {
    const repeated: string = "highbury-tennis#2026-12-27#10:00";
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, slotIds: [repeated, repeated] });
    expect(error.message).toContain(EXAMPLE_KEY);
    expect(error.message).toContain(`repeats ${repeated}`);
  });

  it("names the key for a userId that UserId.of rejects", () => {
    const userId: string = "8C1F2E9A-3B4D-4A6E-9F10-2D7C5B8E1A23";
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, userId });
    expect(error.message).toContain(`userId="${userId}"`);
    expect(error.message).toContain(`sentAt="${EXAMPLE_SENT_AT}"`);
  });

  it.each([
    ["null", null],
    ["a string", "not an item"],
    ["an empty object", {}],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(rejection(value)).toBeInstanceOf(ValidationError);
  });
});
