// Feature: 04-persistence-adapters, Property 1: Items round trip through their mappers
// **Validates: Requirements 11.2, 11.3**
//
// The notification part of Property 1: for any valid Notification, toItem gives an item that passes
// NotificationHistoryItem with the attributes DATA_MODEL.md §3.4 describes, and toDomain(toItem(n)) equals n in every
// field a caller can see. The oracle works on the raw generated values (strings, epoch milliseconds) with its own
// code-unit sort, so it doesn't share the mapper's or Notification's logic. sentAt is drawn from 1970 to 9999, the range
// where toISOString gives the four-digit form the table stores and ttl stays non-negative (design D18).
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";

import { NotificationHistoryItem } from "../../../../../src/adapters/dynamodb/notification-history/NotificationHistoryItem";
import { toDomain, toItem } from "../../../../../src/adapters/dynamodb/notification-history/notificationHistoryMapper";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { type DeliveryStatus, Notification } from "../../../../../src/domain/notifications/Notification";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../../src/domain/slots/SlotId";
import { COURT_ID_POOL, londonDateStringArb, startTimeArb, uuidArb } from "../../../domain/arbitraries";

const RUNS: number = 100;

// 90 days in seconds (DATA_MODEL.md §3.4), written out rather than imported from the mapper.
const NINETY_DAYS_S: number = 7_776_000;

const MIN_SENT_AT_MS: number = Date.UTC(1970, 0, 1);
const MAX_SENT_AT_MS: number = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/** Epoch milliseconds from 1970 to 9999, with both ends and whole seconds steered in so flooring is exercised. */
const sentAtMsArb: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.integer({ min: MIN_SENT_AT_MS, max: MAX_SENT_AT_MS }), weight: 4 },
  {
    arbitrary: fc
      .integer({ min: MIN_SENT_AT_MS / 1000, max: Math.floor(MAX_SENT_AT_MS / 1000) })
      .map((seconds: number): number => seconds * 1000),
    weight: 1,
  },
  { arbitrary: fc.constantFrom(MIN_SENT_AT_MS, MAX_SENT_AT_MS), weight: 1 },
);

/** A raw slot string `court#date#HH:mm`, built with a template literal rather than SlotId.toString. */
const slotStringArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...COURT_ID_POOL), londonDateStringArb, startTimeArb)
  .map(([court, date, startTime]: [string, string, string]): string => `${court}#${date}#${startTime}`);

interface RawNotification {
  readonly userId: string;
  readonly sentAtMs: number;
  /** Distinct, in generation order (not sorted), so the sort is the mapper's and Notification's job. */
  readonly slots: readonly string[];
  readonly deliveryStatus: DeliveryStatus;
  readonly messageId: string | undefined;
}

const rawNotificationArb: fc.Arbitrary<RawNotification> = fc.record({
  userId: uuidArb,
  sentAtMs: sentAtMsArb,
  slots: fc.uniqueArray(slotStringArb, { minLength: 1, maxLength: 8 }),
  deliveryStatus: fc.constantFrom<DeliveryStatus>("sent", "failed", "bounced"),
  messageId: fc.option(fc.string({ minLength: 1, maxLength: 40 }), { nil: undefined }),
});

/** A fresh SlotId from the raw parts, via SlotId.of rather than SlotId.parse (which toDomain uses). */
function slotIdOf(raw: string): SlotId {
  const [court, date, startTime] = raw.split("#") as [string, string, string];
  return SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime);
}

function notificationOf(raw: RawNotification): Notification {
  return Notification.create({
    userId: UserId.of(raw.userId),
    sentAt: new Date(raw.sentAtMs),
    slotIds: raw.slots.map(slotIdOf),
    deliveryStatus: raw.deliveryStatus,
    messageId: raw.messageId,
  });
}

/** Code-unit order, written out so the oracle doesn't share the implementation's default sort. */
function codeUnitOrder(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** The fields a caller can observe, as plain values so a failure prints a readable diff. */
function view(notification: Notification): Record<string, unknown> {
  return {
    userId: notification.userId.value,
    sentAtMs: notification.sentAt.getTime(),
    slotIds: notification.slotIds.map((slotId: SlotId) => slotId.toString()),
    slotCount: notification.slotCount,
    deliveryStatus: notification.deliveryStatus,
    messageId: notification.messageId,
  };
}

describe("Feature: 04-persistence-adapters, Property 1: Items round trip through their mappers (notifications)", () => {
  it("R11.2 toItem gives an item that passes NotificationHistoryItem with the §3.4 attributes", async () => {
    await fc.assert(
      fc.property(rawNotificationArb, (raw: RawNotification) => {
        const item: NotificationHistoryItem = toItem(notificationOf(raw));
        expect(NotificationHistoryItem.safeParse(item).success).toBe(true);
        // toStrictEqual: sesMessageId must be absent, not undefined, when there is no message ID.
        expect({ ...item }).toStrictEqual({
          userId: raw.userId,
          sentAt: new Date(raw.sentAtMs).toISOString(),
          slotIds: [...raw.slots].sort(codeUnitOrder),
          slotCount: raw.slots.length,
          deliveryStatus: raw.deliveryStatus,
          ...(raw.messageId !== undefined && { sesMessageId: raw.messageId }),
          ttl: Math.floor(raw.sentAtMs / 1000) + NINETY_DAYS_S,
        });
      }),
      { numRuns: RUNS },
    );
  });

  it("R11.2 / R11.3 toDomain(toItem(n)) equals n in every observable field", async () => {
    await fc.assert(
      fc.property(rawNotificationArb, (raw: RawNotification) => {
        const notification: Notification = notificationOf(raw);
        const read: Notification = toDomain(toItem(notification));
        expect(read).toBeInstanceOf(Notification);
        expect(view(read)).toEqual({
          userId: raw.userId,
          sentAtMs: raw.sentAtMs,
          slotIds: [...raw.slots].sort(codeUnitOrder),
          slotCount: raw.slots.length,
          deliveryStatus: raw.deliveryStatus,
          messageId: raw.messageId,
        });
      }),
      { numRuns: RUNS },
    );
  });
});
