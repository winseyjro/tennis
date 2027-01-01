// The API mappers (design "entrypoints/api/mappers.ts"): request body + caller → PreferencesInput, and domain values →
// the @tennis/api-contracts response bodies. Every response built here is also parsed with its contract schema
// (R10.3), so a mapper can't drift from what the SPA reads.
import type { z } from "zod";
import { CourtsResponse, NotificationsResponse, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";
import type { Page } from "../../../../src/application/ports/Page";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences, type PreferencesInput } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { bookingUrlTemplate } from "../../../../src/adapters/booking-providers/bookingUrlTemplate";
import type { Court } from "../../../../src/domain/courts/Court";
import { COURTS } from "../../../../src/domain/courts/courts";
import {
  bodyIssues,
  toCourtsResponse,
  toNotificationsResponse,
  toPreferencesInput,
  toPreferencesResponse,
} from "../../../../src/entrypoints/api/mappers";
import type { CallerIdentity } from "../../../../src/entrypoints/shared/auth";
import { FIXTURE_EMAIL, FIXTURE_NAME, FIXTURE_PUT_BODY, FIXTURE_SUB } from "./httpEvents";

const MESSAGE_ID: string = "0102018d-example";

// Rest parameters rather than a default, because a default also replaces an explicit undefined, and undefined is
// how a test asks for no name.
function identity(...args: [name?: string]): CallerIdentity {
  const name: string | undefined = args.length === 0 ? FIXTURE_NAME : args[0];
  return { userId: UserId.of(FIXTURE_SUB), email: FIXTURE_EMAIL, name, emailVerified: true };
}

/** The DATA_MODEL.md §3.1 example as domain preferences, with `name` replaceable (undefined gives none). */
function examplePreferences(...args: [name?: string]): Preferences {
  const name: string | undefined = args.length === 0 ? "Alice" : args[0];
  const windows: readonly DayTimeWindowProps[] = [
    { day: 0, hourStart: 10, hourEnd: 14 },
    { day: 6, hourStart: 10, hourEnd: 14 },
  ];
  return Preferences.restore({
    userId: UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"),
    email: "alice@example.com",
    name,
    courts: [CourtId.of("highbury-tennis"), CourtId.of("tufnell-park-tennis")],
    windows: windows.map((w: DayTimeWindowProps) => DayTimeWindow.of(w)),
    active: true,
  });
}

/** The DATA_MODEL.md §3.4 example notification: delivered, with an SES message ID that must never be mapped. */
function sentNotification(): Notification {
  return Notification.create({
    userId: UserId.of(FIXTURE_SUB),
    sentAt: new Date("2026-12-24T10:15:09.412Z"),
    slotIds: [SlotId.parse("highbury-tennis#2026-12-27#11:00"), SlotId.parse("highbury-tennis#2026-12-27#10:00")],
    deliveryStatus: "sent",
    messageId: MESSAGE_ID,
  });
}

/** An older notification whose send failed, so it has no message ID. */
function failedNotification(): Notification {
  return Notification.create({
    userId: UserId.of(FIXTURE_SUB),
    sentAt: new Date("2026-12-23T08:00:00.000Z"),
    slotIds: [SlotId.parse("tufnell-park-tennis#2026-12-26#18:00")],
    deliveryStatus: "failed",
    messageId: undefined,
  });
}

/** Every object key anywhere in a JSON value, so a test can check a key appears at no level. */
function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys);
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, inner]: [string, unknown]) => [key, ...allKeys(inner)]);
  }
  return [];
}

function zodErrorOf(body: unknown): z.ZodError {
  const result = PreferencesBody.safeParse(body);
  if (result.success) throw new Error("expected the body to fail PreferencesBody");
  return result.error;
}

describe("R5.5 toPreferencesInput", () => {
  const body: PreferencesBody = PreferencesBody.parse(FIXTURE_PUT_BODY);

  it("takes userId, email and name from the identity and the rest from the body, as windows", () => {
    const input: PreferencesInput = toPreferencesInput(identity(), body);
    expect(input).toStrictEqual({
      userId: UserId.of(FIXTURE_SUB),
      email: FIXTURE_EMAIL,
      name: FIXTURE_NAME,
      courts: ["highbury-tennis", "tufnell-park-tennis"],
      // In body order: sorting is Preferences.create's job, not the mapper's.
      windows: [
        { day: 6, hourStart: 10, hourEnd: 14 },
        { day: 0, hourStart: 10, hourEnd: 14 },
      ],
      active: true,
    });
    expect(Object.keys(input)).not.toContain("dayTimeWindows");
  });

  it("gives no name when the identity has none", () => {
    const input: PreferencesInput = toPreferencesInput(identity(undefined), body);
    expect(input.name).toBeUndefined();
    expect(input).toEqual({
      userId: UserId.of(FIXTURE_SUB),
      email: FIXTURE_EMAIL,
      courts: ["highbury-tennis", "tufnell-park-tennis"],
      windows: [
        { day: 6, hourStart: 10, hourEnd: 14 },
        { day: 0, hourStart: 10, hourEnd: 14 },
      ],
      active: true,
    });
  });

  it("uses whatever email and name the identity carries", () => {
    const other: CallerIdentity = { ...identity(), email: "bob@example.com", name: "Bob" };
    const input: PreferencesInput = toPreferencesInput(other, body);
    expect(input.email).toBe("bob@example.com");
    expect(input.name).toBe("Bob");
  });
});

describe("R10.3 toPreferencesResponse", () => {
  it("maps the DATA_MODEL.md §3.1 example to its response body", () => {
    const response: PreferencesResponse = toPreferencesResponse(examplePreferences());
    expect(response).toStrictEqual({
      email: "alice@example.com",
      name: "Alice",
      courts: ["highbury-tennis", "tufnell-park-tennis"],
      dayTimeWindows: [
        { day: 0, hourStart: 10, hourEnd: 14 },
        { day: 6, hourStart: 10, hourEnd: 14 },
      ],
      active: true,
    });
    expect(PreferencesResponse.safeParse(response).success).toBe(true);
  });

  it("omits the name key when the preferences have no name", () => {
    const response: PreferencesResponse = toPreferencesResponse(examplePreferences(undefined));
    expect(Object.keys(response)).not.toContain("name");
    expect(response).toStrictEqual({
      email: "alice@example.com",
      courts: ["highbury-tennis", "tufnell-park-tennis"],
      dayTimeWindows: [
        { day: 0, hourStart: 10, hourEnd: 14 },
        { day: 6, hourStart: 10, hourEnd: 14 },
      ],
      active: true,
    });
    expect(PreferencesResponse.safeParse(response).success).toBe(true);
  });
});

describe("R8.5 R8.6 toNotificationsResponse", () => {
  it("maps a last page to items and a null cursor", () => {
    const page: Page<Notification> = { items: [sentNotification()], nextCursor: null };
    const response: NotificationsResponse = toNotificationsResponse(page);
    expect(response).toStrictEqual({
      items: [
        {
          sentAt: "2026-12-24T10:15:09.412Z",
          slots: [
            { courtId: "highbury-tennis", date: "2026-12-27", startTime: "10:00" },
            { courtId: "highbury-tennis", date: "2026-12-27", startTime: "11:00" },
          ],
          slotCount: 2,
          deliveryStatus: "sent",
        },
      ],
      nextCursor: null,
    });
    expect(NotificationsResponse.safeParse(response).success).toBe(true);
  });

  it("keeps the page's order and passes a non-null cursor through unchanged", () => {
    const page: Page<Notification> = {
      items: [sentNotification(), failedNotification()],
      nextCursor: "opaque-cursor.abc123",
    };
    const response: NotificationsResponse = toNotificationsResponse(page);
    expect(response).toStrictEqual({
      items: [
        {
          sentAt: "2026-12-24T10:15:09.412Z",
          slots: [
            { courtId: "highbury-tennis", date: "2026-12-27", startTime: "10:00" },
            { courtId: "highbury-tennis", date: "2026-12-27", startTime: "11:00" },
          ],
          slotCount: 2,
          deliveryStatus: "sent",
        },
        {
          sentAt: "2026-12-23T08:00:00.000Z",
          slots: [{ courtId: "tufnell-park-tennis", date: "2026-12-26", startTime: "18:00" }],
          slotCount: 1,
          deliveryStatus: "failed",
        },
      ],
      nextCursor: "opaque-cursor.abc123",
    });
    expect(NotificationsResponse.safeParse(response).success).toBe(true);
  });

  it("maps an empty page", () => {
    const response: NotificationsResponse = toNotificationsResponse({ items: [], nextCursor: null });
    expect(response).toStrictEqual({ items: [], nextCursor: null });
    expect(NotificationsResponse.safeParse(response).success).toBe(true);
  });

  it("holds no SES message ID at any level", () => {
    const page: Page<Notification> = { items: [sentNotification(), failedNotification()], nextCursor: "c" };
    const json: unknown = JSON.parse(JSON.stringify(toNotificationsResponse(page)));
    const keys: readonly string[] = allKeys(json);
    expect(keys).not.toContain("sesMessageId");
    expect(keys).not.toContain("messageId");
    expect(JSON.stringify(json)).not.toContain(MESSAGE_ID);
  });
});

describe("R10.3 bodyIssues", () => {
  it("writes each issue as <path>: <message>, with the path joined by dots", () => {
    const error: z.ZodError = zodErrorOf({
      courts: ["highbury-tennis", 7],
      dayTimeWindows: [{ day: "6", hourStart: 10, hourEnd: 14 }],
      active: true,
    });
    expect(bodyIssues(error)).toStrictEqual([
      "courts.1: Invalid input: expected string, received number",
      "dayTimeWindows.0.day: Invalid input: expected number, received string",
    ]);
  });

  it("writes a top-level field's issue with the field name as the path", () => {
    const error: z.ZodError = zodErrorOf({ ...FIXTURE_PUT_BODY, active: "yes" });
    expect(bodyIssues(error)).toStrictEqual(["active: Invalid input: expected boolean, received string"]);
  });
});
describe("S17 R2.1 toCourtsResponse", () => {
  const LIMITS = { maxCourts: 10, maxSubscriptionRows: 50 };

  it("maps each court's lat, lng, area and courtCount from the Court", () => {
    const response = toCourtsResponse({ courts: COURTS, limits: LIMITS }, bookingUrlTemplate);
    response.courts.forEach((view, index: number) => {
      const court: Court = COURTS[index]!;
      expect(view).toMatchObject({
        lat: court.location.lat,
        lng: court.location.lng,
        area: court.area,
        courtCount: court.courtCount,
      });
    });
  });

  it("keeps the Catalogue's order and every court", () => {
    const reversed: readonly Court[] = [...COURTS].reverse();
    const response = toCourtsResponse({ courts: reversed, limits: LIMITS }, bookingUrlTemplate);
    expect(response.courts.map((c) => c.id)).toEqual(reversed.map((c: Court) => c.id.value));
  });

  it("passes the contract's CourtsResponse schema with the limits unchanged", () => {
    const response = toCourtsResponse({ courts: COURTS, limits: LIMITS }, bookingUrlTemplate);
    expect(CourtsResponse.parse(response)).toEqual(response);
    expect(response.limits).toEqual(LIMITS);
  });
});
