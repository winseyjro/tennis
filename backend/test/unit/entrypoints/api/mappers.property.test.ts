// Property tests for the API mappers (design "entrypoints/api/mappers.ts"): each response body the handlers build
// from domain values passes its @tennis/api-contracts schema and carries enough to rebuild those values (R10.4,
// R10.5), and the notifications body holds no SES message ID (R8.6). Oracles compare plain fields with loops; none
// calls a mapper or a schema to compute what it expects.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { NotificationsResponse, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";
import type { Page } from "../../../../src/application/ports/Page";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { type DeliveryStatus, Notification } from "../../../../src/domain/notifications/Notification";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import {
  toNotificationsResponse,
  toPreferencesInput,
  toPreferencesResponse,
} from "../../../../src/entrypoints/api/mappers";
import type { CallerIdentity } from "../../../../src/entrypoints/shared/auth";
import { COURT_ID_POOL, londonDateStringArb, startTimeArb, uuidArb } from "../../domain/arbitraries";
import {
  GENEROUS_POLICY,
  type GeneratedPreferences,
  PREFERENCES_COURT_IDS,
  preferencesArb,
} from "../../domain/preferences/arbitraries";

const RUNS = 100;

/** The fields of two Preferences that differ, by name, compared with plain loops so a mismatch names its field. */
function differences(actual: Preferences, expected: Preferences): string[] {
  const found: string[] = [];
  if (actual.userId.value !== expected.userId.value) found.push("userId");
  if (actual.email !== expected.email) found.push("email");
  if (actual.name !== expected.name) found.push("name");
  if (actual.active !== expected.active) found.push("active");
  if (actual.courts.length !== expected.courts.length) {
    found.push("courts.length");
  } else {
    expected.courts.forEach((courtId, i: number) => {
      if (actual.courts[i]?.value !== courtId.value) found.push(`courts[${i}]`);
    });
  }
  if (actual.windows.length !== expected.windows.length) {
    found.push("windows.length");
  } else {
    expected.windows.forEach((window, i: number) => {
      const other = actual.windows[i];
      if (other?.day !== window.day || other.hourStart !== window.hourStart || other.hourEnd !== window.hourEnd) {
        found.push(`windows[${i}]`);
      }
    });
  }
  return found;
}

// Feature: 07-auth-and-preferences-api, Property 6: A preferences response round-trips through a request body
// **Validates: Requirements 10.4**
//
// What the SPA does: GET the preferences, change nothing, PUT the courts, windows and active back. The PUT handler
// parses the body with PreferencesBody, takes sub, email and name from the token, and saves through
// Preferences.create, so the round trip goes through exactly those steps. `name` is passed through as the generated
// value, undefined included, because a missing name claim is a case the response must survive (the key is left out).
//
// Restored preferences may list OFF_CATALOGUE_COURT_ID, standing in for a court removed after the user saved it.
// create rejects such a court on purpose (D6), so those cases can't be saved again unchanged and are filtered out;
// restored preferences with catalogue courts stay in, so both factories' outputs are round-tripped.
describe("Feature: 07-auth-and-preferences-api, Property 6: A preferences response round-trips through a request body", () => {
  const savableArb: fc.Arbitrary<GeneratedPreferences> = preferencesArb().filter((g: GeneratedPreferences) =>
    g.courts.every((id: string) => PREFERENCES_COURT_IDS.includes(id)),
  );

  it("R10.4 toPreferencesResponse passes the schema, and its fields sent back with the same claims save equal preferences", async () => {
    await fc.assert(
      fc.property(savableArb, (generated: GeneratedPreferences) => {
        const original: Preferences = generated.preferences;
        const response: PreferencesResponse = toPreferencesResponse(original);
        expect(PreferencesResponse.safeParse(response).success).toBe(true);

        const parsed = PreferencesBody.safeParse({
          courts: response.courts,
          dayTimeWindows: response.dayTimeWindows,
          active: response.active,
        });
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;

        const identity: CallerIdentity = {
          userId: original.userId,
          email: original.email,
          name: original.name,
          emailVerified: true,
        };
        const saved: Preferences = Preferences.create(toPreferencesInput(identity, parsed.data), GENEROUS_POLICY);
        expect(differences(saved, original)).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});

// Feature: 07-auth-and-preferences-api, Property 7: A notifications response round-trips to the stored slots
// **Validates: Requirements 8.5, 8.6, 10.5**
//
// For any page of valid Notifications and any next cursor (or none), the body passes NotificationsResponse, keeps
// the page's items in order with each field as stored, and each slot rebuilt with SlotId.of equals the notification's
// SlotId at the same position. sentAt is drawn from 1970 to 9999, the range NotificationHistory stores (S04 D18) and
// where toISOString gives the four-digit form an ISO datetime needs. Every notification gets a message ID most of the
// time, prefixed so that no generated cursor or slot field can equal it by chance, and the body is walked to check
// that neither the ID nor a key naming it appears at any level.

const MIN_SENT_AT_MS: number = Date.UTC(1970, 0, 1);
const MAX_SENT_AT_MS: number = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
const MESSAGE_ID_PREFIX: string = "ses-message-";
/** Keys that would carry the SES message ID if a mapper copied it across. */
const MESSAGE_ID_KEYS: readonly string[] = ["sesMessageId", "messageId"];

interface RawNotification {
  readonly userId: string;
  readonly sentAtMs: number;
  /** Distinct `court#date#HH:mm` strings in generation order, so sorting is Notification.create's job. */
  readonly slots: readonly string[];
  readonly deliveryStatus: DeliveryStatus;
  readonly messageId: string | undefined;
}

interface RawPage {
  readonly items: readonly RawNotification[];
  readonly nextCursor: string | null;
}

/** A raw slot string, built with a template literal rather than SlotId.toString. */
const slotStringArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...COURT_ID_POOL), londonDateStringArb, startTimeArb)
  .map(([court, date, startTime]: [string, string, string]): string => `${court}#${date}#${startTime}`);

const rawNotificationArb: fc.Arbitrary<RawNotification> = fc.record({
  userId: uuidArb,
  sentAtMs: fc.oneof(
    { arbitrary: fc.integer({ min: MIN_SENT_AT_MS, max: MAX_SENT_AT_MS }), weight: 4 },
    { arbitrary: fc.constantFrom(MIN_SENT_AT_MS, MAX_SENT_AT_MS), weight: 1 },
  ),
  slots: fc.uniqueArray(slotStringArb, { minLength: 1, maxLength: 8 }),
  deliveryStatus: fc.constantFrom<DeliveryStatus>("sent", "failed", "bounced"),
  messageId: fc.option(
    uuidArb.map((id: string): string => `${MESSAGE_ID_PREFIX}${id}`),
    { nil: undefined, freq: 5 },
  ),
});

// Up to 100 items, the most a page holds (PageRequest.limit); the cursor is opaque, so any 1–512 character string.
const rawPageArb: fc.Arbitrary<RawPage> = fc.record({
  items: fc.array(rawNotificationArb, { maxLength: 100 }),
  nextCursor: fc.option(fc.string({ minLength: 1, maxLength: 512 }), { nil: null }),
});

function notificationOf(raw: RawNotification): Notification {
  return Notification.create({
    userId: UserId.of(raw.userId),
    sentAt: new Date(raw.sentAtMs),
    slotIds: raw.slots.map((value: string): SlotId => {
      const [court, date, startTime] = value.split("#") as [string, string, string];
      return SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime);
    }),
    deliveryStatus: raw.deliveryStatus,
    messageId: raw.messageId,
  });
}

/** Every path in `value` whose key names a message ID or whose string equals one of `messageIds`. */
function messageIdLeaks(value: unknown, messageIds: ReadonlySet<string>, path: string): string[] {
  if (typeof value === "string") {
    return messageIds.has(value) ? [path] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((element: unknown, i: number) => messageIdLeaks(element, messageIds, `${path}[${i}]`));
  }
  if (typeof value === "object" && value !== null) {
    const found: string[] = [];
    for (const [key, child] of Object.entries(value)) {
      if (MESSAGE_ID_KEYS.includes(key)) found.push(`${path}.${key}`);
      found.push(...messageIdLeaks(child, messageIds, `${path}.${key}`));
    }
    return found;
  }
  return [];
}

describe("Feature: 07-auth-and-preferences-api, Property 7: A notifications response round-trips to the stored slots", () => {
  it("R8.5 R8.6 R10.5 toNotificationsResponse passes the schema, keeps the page as stored, and each slot rebuilds the notification's SlotId", async () => {
    await fc.assert(
      fc.property(rawPageArb, (raw: RawPage) => {
        const page: Page<Notification> = { items: raw.items.map(notificationOf), nextCursor: raw.nextCursor };
        const response: NotificationsResponse = toNotificationsResponse(page);
        expect(NotificationsResponse.safeParse(response).success).toBe(true);

        const found: string[] = [];
        if (response.nextCursor !== raw.nextCursor) found.push("nextCursor");
        if (response.items.length !== page.items.length) {
          found.push("items.length");
        } else {
          page.items.forEach((notification: Notification, i: number) => {
            const item = response.items[i];
            const rawItem = raw.items[i];
            if (item === undefined || rawItem === undefined) {
              found.push(`items[${i}]`);
              return;
            }
            if (item.sentAt !== new Date(rawItem.sentAtMs).toISOString()) found.push(`items[${i}].sentAt`);
            if (Date.parse(item.sentAt) !== rawItem.sentAtMs) found.push(`items[${i}].sentAt instant`);
            if (item.slotCount !== rawItem.slots.length) found.push(`items[${i}].slotCount`);
            if (item.deliveryStatus !== rawItem.deliveryStatus) found.push(`items[${i}].deliveryStatus`);
            if (item.slots.length !== notification.slotIds.length) {
              found.push(`items[${i}].slots.length`);
              return;
            }
            notification.slotIds.forEach((stored: SlotId, j: number) => {
              const slot = item.slots[j];
              if (slot === undefined) {
                found.push(`items[${i}].slots[${j}]`);
                return;
              }
              const rebuilt: SlotId = SlotId.of(CourtId.of(slot.courtId), LondonDate.parse(slot.date), slot.startTime);
              if (!rebuilt.equals(stored) || rebuilt.toString() !== stored.toString()) {
                found.push(`items[${i}].slots[${j}]`);
              }
            });
          });
        }
        expect(found).toEqual([]);

        const messageIds: Set<string> = new Set<string>();
        for (const rawItem of raw.items) {
          if (rawItem.messageId !== undefined) messageIds.add(rawItem.messageId);
        }
        expect(messageIdLeaks(response, messageIds, "body")).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});
