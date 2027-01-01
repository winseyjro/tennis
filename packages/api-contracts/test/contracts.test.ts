// Unit tests for the API contracts (S07 R10.1, R10.2, R10.6; design "packages/api-contracts", D13).
// This package's tsconfig has no Node types (the frontend imports the package too), so this file can't import
// `node:fs` or `node:path` with their types. It loads them through Jest with the few signatures it uses instead, and
// declares the CommonJS `__dirname` that Jest provides at run time. A triple-slash Node reference would put Node's
// globals into the whole program, src/ included, and hide the very use this file guards against.
import ts from "typescript";
import * as contracts from "../src/index";
import {
  DayTimeWindowBody,
  DayTimeWindowView,
  ErrorResponse,
  NotificationSlot,
  NotificationsQuery,
  NotificationsResponse,
  NotificationView,
  PreferencesBody,
  PreferencesResponse,
  ROUTES,
} from "../src/index";

declare const __dirname: string;

interface FsSubset {
  readdirSync(path: string, options: { readonly recursive: true }): string[];
  readFileSync(path: string, encoding: "utf8"): string;
}
interface PathSubset {
  join(...segments: string[]): string;
  resolve(...segments: string[]): string;
  dirname(file: string): string;
  relative(from: string, to: string): string;
  isAbsolute(file: string): boolean;
}
const fs: FsSubset = jest.requireActual<FsSubset>("node:fs");
const path: PathSubset = jest.requireActual<PathSubset>("node:path");

const PACKAGE_DIR: string = path.join(__dirname, "..");
const SRC_DIR: string = path.join(PACKAGE_DIR, "src");

const EXPECTED_EXPORTS: readonly string[] = [
  "ROUTES",
  "DayTimeWindowBody",
  "PreferencesBody",
  "DayTimeWindowView",
  "PreferencesResponse",
  "NotificationSlot",
  "NotificationView",
  "NotificationsResponse",
  "NotificationsQuery",
  "ErrorResponse",
  // S10 R1.4 (design "Existing tests that change").
  "CourtView",
  "CourtsResponse",
];

/** Every Zod schema has this method; the tables below need nothing else. */
interface SafeParser {
  safeParse(value: unknown): { readonly success: boolean };
}

const chars = (length: number): string => "a".repeat(length);
const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

// The design's example PUT body (Data Models). The type annotations also check that the inferred types are exported
// under the schema names (R10.1); the run-time cases can't see types.
const VALID_BODY: PreferencesBody = {
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 6, hourStart: 10, hourEnd: 14 },
    { day: 0, hourStart: 10, hourEnd: 14 },
  ],
  active: true,
};
const VALID_WINDOW_BODY = { day: 6, hourStart: 10, hourEnd: 14 };
const VALID_WINDOW_VIEW = { day: 0, hourStart: 10, hourEnd: 14 };

// DATA_MODEL.md §3.1's example item, as stored.
const STORED_ITEM = {
  userId: "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23",
  email: "alice@example.com",
  name: "Alice",
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 0, hourStart: 10, hourEnd: 14 },
    { day: 6, hourStart: 10, hourEnd: 14 },
  ],
  active: true,
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
};
// The same item as GET /me/preferences returns it: the key and the timestamps aren't part of the response.
const VALID_RESPONSE: PreferencesResponse = {
  email: STORED_ITEM.email,
  name: STORED_ITEM.name,
  courts: STORED_ITEM.courts,
  dayTimeWindows: STORED_ITEM.dayTimeWindows,
  active: STORED_ITEM.active,
};

const VALID_SLOT = { courtId: "highbury-tennis", date: "2026-12-26", startTime: "10:00" };
const VALID_VIEW = { sentAt: "2026-12-24T10:00:00.000Z", slots: [VALID_SLOT], slotCount: 1, deliveryStatus: "sent" };
const VALID_NOTIFICATIONS: NotificationsResponse = {
  items: [{ sentAt: "2026-12-24T10:00:00.000Z", slots: [VALID_SLOT], slotCount: 1, deliveryStatus: "sent" }],
  nextCursor: null,
};
const VALID_ERROR: ErrorResponse = { message: "Invalid request body", details: ["courts: Invalid input"] };

interface Row {
  readonly label: string;
  readonly schema: SafeParser;
  readonly value: unknown;
  readonly accepted: boolean;
}
const accepts = (label: string, schema: SafeParser, value: unknown): Row => ({
  label: `${label} is accepted`,
  schema,
  value,
  accepted: true,
});
const rejects = (label: string, schema: SafeParser, value: unknown): Row => ({
  label: `${label} is rejected`,
  schema,
  value,
  accepted: false,
});

/** A copy of `base` with `key` set to `value`; `undefined` removes the key. */
function withKey(base: object, key: string, value: unknown): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...base };
  if (value === undefined) delete copy[key];
  else copy[key] = value;
  return copy;
}

describe("R10.1 the package entry", () => {
  it("exports exactly ROUTES and the nine schemas", () => {
    expect(Object.keys(contracts).sort()).toEqual([...EXPECTED_EXPORTS].sort());
  });

  // S10 R1.3 adds /courts and leaves the two /me paths as they were (design "Existing tests that change").
  it("ROUTES holds the two /me paths", () => {
    expect(ROUTES).toEqual({ preferences: "/me/preferences", notifications: "/me/notifications", courts: "/courts" });
  });
});

describe("R10.2 strict schemas reject unknown keys", () => {
  const rows: ReadonlyArray<{ readonly label: string; readonly schema: SafeParser; readonly value: object }> = [
    { label: "DayTimeWindowBody", schema: DayTimeWindowBody, value: VALID_WINDOW_BODY },
    { label: "PreferencesBody", schema: PreferencesBody, value: VALID_BODY },
    { label: "DayTimeWindowView", schema: DayTimeWindowView, value: VALID_WINDOW_VIEW },
    { label: "PreferencesResponse", schema: PreferencesResponse, value: VALID_RESPONSE },
    { label: "NotificationSlot", schema: NotificationSlot, value: VALID_SLOT },
    { label: "NotificationView", schema: NotificationView, value: VALID_VIEW },
    { label: "NotificationsResponse", schema: NotificationsResponse, value: VALID_NOTIFICATIONS },
    { label: "ErrorResponse", schema: ErrorResponse, value: VALID_ERROR },
  ];

  it.each(rows)("$label accepts a valid value and rejects it with one extra key", ({ schema, value }) => {
    expect(schema.safeParse(value).success).toBe(true);
    expect(schema.safeParse({ ...value, extra: 1 }).success).toBe(false);
  });

  it("a nested window with an extra key fails PreferencesBody", () => {
    const body = { ...VALID_BODY, dayTimeWindows: [{ ...VALID_WINDOW_BODY, extra: 1 }] };
    expect(PreferencesBody.safeParse(body).success).toBe(false);
  });

  it("NotificationsQuery isn't strict: an unknown query parameter is accepted", () => {
    expect(NotificationsQuery.safeParse({ cursor: "abc", other: "x" }).success).toBe(true);
  });
});

describe("R10.2 PreferencesBody checks shape only (D13)", () => {
  it("accepts window numbers the domain will reject, and empty lists", () => {
    const body = { courts: [], dayTimeWindows: [{ day: 7.5, hourStart: -1, hourEnd: 99 }], active: false };
    expect(PreferencesBody.safeParse(body).success).toBe(true);
  });

  it.each([
    ["a string day", { ...VALID_BODY, dayTimeWindows: [{ ...VALID_WINDOW_BODY, day: "6" }] }],
    ["a numeric court", { ...VALID_BODY, courts: [1] }],
    ["a missing active", withKey(VALID_BODY, "active", undefined)],
    ["a string active", { ...VALID_BODY, active: "true" }],
  ])("rejects %s", (_label: string, body: unknown) => {
    expect(PreferencesBody.safeParse(body).success).toBe(false);
  });
});

describe("R10.2 every bound accepted at its limit and rejected one past it", () => {
  const body = (key: string, value: unknown): unknown => withKey(VALID_BODY, key, value);
  const windowView = (key: string, value: unknown): unknown => withKey(VALID_WINDOW_VIEW, key, value);
  const response = (key: string, value: unknown): unknown => withKey(VALID_RESPONSE, key, value);
  const slot = (key: string, value: unknown): unknown => withKey(VALID_SLOT, key, value);
  const view = (key: string, value: unknown): unknown => withKey(VALID_VIEW, key, value);
  const page = (key: string, value: unknown): unknown => withKey(VALID_NOTIFICATIONS, key, value);
  const error = (key: string, value: unknown): unknown => withKey(VALID_ERROR, key, value);

  const rows: readonly Row[] = [
    accepts("PreferencesBody: a 64-character court ID", PreferencesBody, body("courts", [chars(64)])),
    rejects("PreferencesBody: a 65-character court ID", PreferencesBody, body("courts", [chars(65)])),
    accepts("PreferencesBody: 50 courts", PreferencesBody, body("courts", times(50, "highbury-tennis"))),
    rejects("PreferencesBody: 51 courts", PreferencesBody, body("courts", times(51, "highbury-tennis"))),
    accepts("PreferencesBody: 168 windows", PreferencesBody, body("dayTimeWindows", times(168, VALID_WINDOW_BODY))),
    rejects("PreferencesBody: 169 windows", PreferencesBody, body("dayTimeWindows", times(169, VALID_WINDOW_BODY))),

    accepts("DayTimeWindowView: day 0", DayTimeWindowView, windowView("day", 0)),
    rejects("DayTimeWindowView: day -1", DayTimeWindowView, windowView("day", -1)),
    accepts("DayTimeWindowView: day 6", DayTimeWindowView, windowView("day", 6)),
    rejects("DayTimeWindowView: day 7", DayTimeWindowView, windowView("day", 7)),
    rejects("DayTimeWindowView: day 1.5", DayTimeWindowView, windowView("day", 1.5)),
    accepts("DayTimeWindowView: hourStart 0", DayTimeWindowView, windowView("hourStart", 0)),
    rejects("DayTimeWindowView: hourStart -1", DayTimeWindowView, windowView("hourStart", -1)),
    accepts("DayTimeWindowView: hourStart 23", DayTimeWindowView, windowView("hourStart", 23)),
    rejects("DayTimeWindowView: hourStart 24", DayTimeWindowView, windowView("hourStart", 24)),
    rejects("DayTimeWindowView: hourStart 10.5", DayTimeWindowView, windowView("hourStart", 10.5)),
    accepts("DayTimeWindowView: hourEnd 1", DayTimeWindowView, windowView("hourEnd", 1)),
    rejects("DayTimeWindowView: hourEnd 0", DayTimeWindowView, windowView("hourEnd", 0)),
    accepts("DayTimeWindowView: hourEnd 24", DayTimeWindowView, windowView("hourEnd", 24)),
    rejects("DayTimeWindowView: hourEnd 25", DayTimeWindowView, windowView("hourEnd", 25)),
    rejects("DayTimeWindowView: hourEnd 13.5", DayTimeWindowView, windowView("hourEnd", 13.5)),

    accepts("PreferencesResponse: a 1-character email", PreferencesResponse, response("email", chars(1))),
    rejects("PreferencesResponse: an empty email", PreferencesResponse, response("email", "")),
    accepts("PreferencesResponse: a 254-character email", PreferencesResponse, response("email", chars(254))),
    rejects("PreferencesResponse: a 255-character email", PreferencesResponse, response("email", chars(255))),
    accepts("PreferencesResponse: no name", PreferencesResponse, response("name", undefined)),
    accepts("PreferencesResponse: a 1-character name", PreferencesResponse, response("name", chars(1))),
    rejects("PreferencesResponse: an empty name", PreferencesResponse, response("name", "")),
    accepts("PreferencesResponse: a 256-character name", PreferencesResponse, response("name", chars(256))),
    rejects("PreferencesResponse: a 257-character name", PreferencesResponse, response("name", chars(257))),
    accepts("PreferencesResponse: a 1-character court ID", PreferencesResponse, response("courts", [chars(1)])),
    rejects("PreferencesResponse: an empty court ID", PreferencesResponse, response("courts", [""])),
    accepts("PreferencesResponse: a 64-character court ID", PreferencesResponse, response("courts", [chars(64)])),
    rejects("PreferencesResponse: a 65-character court ID", PreferencesResponse, response("courts", [chars(65)])),
    accepts("PreferencesResponse: 1 court", PreferencesResponse, response("courts", ["highbury-tennis"])),
    rejects("PreferencesResponse: no courts", PreferencesResponse, response("courts", [])),
    accepts("PreferencesResponse: 50 courts", PreferencesResponse, response("courts", times(50, "highbury-tennis"))),
    rejects("PreferencesResponse: 51 courts", PreferencesResponse, response("courts", times(51, "highbury-tennis"))),
    accepts("PreferencesResponse: 1 window", PreferencesResponse, response("dayTimeWindows", [VALID_WINDOW_VIEW])),
    rejects("PreferencesResponse: no windows", PreferencesResponse, response("dayTimeWindows", [])),
    accepts(
      "PreferencesResponse: 168 windows",
      PreferencesResponse,
      response("dayTimeWindows", times(168, VALID_WINDOW_VIEW)),
    ),
    rejects(
      "PreferencesResponse: 169 windows",
      PreferencesResponse,
      response("dayTimeWindows", times(169, VALID_WINDOW_VIEW)),
    ),
    rejects(
      "PreferencesResponse: a window with day 7",
      PreferencesResponse,
      response("dayTimeWindows", [{ ...VALID_WINDOW_VIEW, day: 7 }]),
    ),

    accepts("NotificationSlot: a 1-character court ID", NotificationSlot, slot("courtId", chars(1))),
    rejects("NotificationSlot: an empty court ID", NotificationSlot, slot("courtId", "")),
    accepts("NotificationSlot: a 64-character court ID", NotificationSlot, slot("courtId", chars(64))),
    rejects("NotificationSlot: a 65-character court ID", NotificationSlot, slot("courtId", chars(65))),
    accepts("NotificationSlot: date 2026-12-31", NotificationSlot, slot("date", "2026-12-31")),
    rejects("NotificationSlot: date 2026-13-01", NotificationSlot, slot("date", "2026-13-01")),
    accepts("NotificationSlot: startTime 00:00", NotificationSlot, slot("startTime", "00:00")),
    accepts("NotificationSlot: startTime 23:59", NotificationSlot, slot("startTime", "23:59")),
    rejects("NotificationSlot: startTime 24:00", NotificationSlot, slot("startTime", "24:00")),
    rejects("NotificationSlot: startTime 23:60", NotificationSlot, slot("startTime", "23:60")),
    rejects("NotificationSlot: startTime 9:00", NotificationSlot, slot("startTime", "9:00")),

    accepts("NotificationView: a UTC sentAt", NotificationView, view("sentAt", "2026-12-24T10:00:00.000Z")),
    rejects("NotificationView: a sentAt with an offset", NotificationView, view("sentAt", "2026-12-24T10:00:00+01:00")),
    accepts("NotificationView: 1 slot", NotificationView, view("slots", [VALID_SLOT])),
    rejects("NotificationView: no slots", NotificationView, view("slots", [])),
    accepts("NotificationView: 1000 slots", NotificationView, view("slots", times(1000, VALID_SLOT))),
    rejects("NotificationView: 1001 slots", NotificationView, view("slots", times(1001, VALID_SLOT))),
    accepts("NotificationView: slotCount 1", NotificationView, view("slotCount", 1)),
    rejects("NotificationView: slotCount 0", NotificationView, view("slotCount", 0)),
    accepts("NotificationView: slotCount 1000", NotificationView, view("slotCount", 1000)),
    rejects("NotificationView: slotCount 1001", NotificationView, view("slotCount", 1001)),
    rejects("NotificationView: slotCount 1.5", NotificationView, view("slotCount", 1.5)),
    accepts("NotificationView: deliveryStatus sent", NotificationView, view("deliveryStatus", "sent")),
    accepts("NotificationView: deliveryStatus failed", NotificationView, view("deliveryStatus", "failed")),
    accepts("NotificationView: deliveryStatus bounced", NotificationView, view("deliveryStatus", "bounced")),
    rejects("NotificationView: deliveryStatus queued", NotificationView, view("deliveryStatus", "queued")),

    accepts("NotificationsResponse: no items", NotificationsResponse, page("items", [])),
    accepts("NotificationsResponse: 100 items", NotificationsResponse, page("items", times(100, VALID_VIEW))),
    rejects("NotificationsResponse: 101 items", NotificationsResponse, page("items", times(101, VALID_VIEW))),
    accepts("NotificationsResponse: a null nextCursor", NotificationsResponse, page("nextCursor", null)),
    rejects("NotificationsResponse: no nextCursor key", NotificationsResponse, page("nextCursor", undefined)),
    accepts("NotificationsResponse: a 1-character nextCursor", NotificationsResponse, page("nextCursor", chars(1))),
    rejects("NotificationsResponse: an empty nextCursor", NotificationsResponse, page("nextCursor", "")),
    accepts("NotificationsResponse: a 512-character nextCursor", NotificationsResponse, page("nextCursor", chars(512))),
    rejects("NotificationsResponse: a 513-character nextCursor", NotificationsResponse, page("nextCursor", chars(513))),

    accepts("NotificationsQuery: no cursor", NotificationsQuery, {}),
    accepts("NotificationsQuery: a 1-character cursor", NotificationsQuery, { cursor: chars(1) }),
    rejects("NotificationsQuery: an empty cursor", NotificationsQuery, { cursor: "" }),
    accepts("NotificationsQuery: a 512-character cursor", NotificationsQuery, { cursor: chars(512) }),
    rejects("NotificationsQuery: a 513-character cursor", NotificationsQuery, { cursor: chars(513) }),

    accepts("ErrorResponse: a 1-character message", ErrorResponse, error("message", chars(1))),
    rejects("ErrorResponse: an empty message", ErrorResponse, error("message", "")),
    accepts("ErrorResponse: a 1000-character message", ErrorResponse, error("message", chars(1000))),
    rejects("ErrorResponse: a 1001-character message", ErrorResponse, error("message", chars(1001))),
    accepts("ErrorResponse: 500 details", ErrorResponse, error("details", times(500, "courts: Invalid input"))),
    rejects("ErrorResponse: 501 details", ErrorResponse, error("details", times(501, "courts: Invalid input"))),
    accepts("ErrorResponse: a 1000-character detail", ErrorResponse, error("details", [chars(1000)])),
    rejects("ErrorResponse: a 1001-character detail", ErrorResponse, error("details", [chars(1001)])),
  ];

  it.each(rows)("$label", ({ schema, value, accepted }) => {
    expect(schema.safeParse(value).success).toBe(accepted);
  });
});

describe("R10.2 ErrorResponse", () => {
  it("accepts a message without details and keeps it unchanged", () => {
    const body = { message: "Internal server error" };
    expect(ErrorResponse.safeParse(body)).toEqual({ success: true, data: body });
  });

  it("accepts a message with details and keeps them unchanged", () => {
    expect(ErrorResponse.safeParse(VALID_ERROR)).toEqual({ success: true, data: VALID_ERROR });
  });
});

describe("R10.2 PreferencesResponse and the DATA_MODEL.md §3.1 example", () => {
  it("accepts the example's API fields and keeps them unchanged", () => {
    expect(PreferencesResponse.safeParse(VALID_RESPONSE)).toEqual({ success: true, data: VALID_RESPONSE });
  });

  it("rejects the stored item itself, whose userId and timestamps aren't response fields", () => {
    expect(PreferencesResponse.safeParse(STORED_ITEM).success).toBe(false);
  });
});

// The courts schemas are read from the namespace import, not imported by name, so that a missing export fails only
// the S10 cases below instead of failing this file's type check and with it every case above.
type CourtsSchemaName = "CourtView" | "CourtsResponse";
function courtsSchema(name: CourtsSchemaName): SafeParser {
  const value: unknown = Reflect.get(contracts, name);
  if (typeof value !== "object" || value === null || typeof Reflect.get(value, "safeParse") !== "function") {
    throw new Error(`@tennis/api-contracts exports no schema named ${name}`);
  }
  return value as SafeParser;
}

// Highbury's Better page with the date left as a placeholder (design "Courts route").
const VALID_TEMPLATE = "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/{date}/by-time";
const VALID_COURT = {
  id: "highbury-tennis",
  name: "Highbury Fields Tennis",
  providerName: "Better",
  bookingUrlTemplate: VALID_TEMPLATE,
  lat: 51.5512,
  lng: -0.099,
  area: "Islington",
  courtCount: 11,
};
// A ClubSpark venue's LTA Play page, which takes no date (S12 R17.1, R17.2, design Q8 option 1).
const CLUBSPARK_COURT = {
  id: "brockwell-park-tennis",
  name: "Brockwell Park Tennis",
  providerName: "ClubSpark",
  bookingUrlTemplate:
    "https://www.lta.org.uk/play/book-a-tennis-court/courts/brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/",
  lat: 51.45094,
  lng: -0.10859,
  area: "Lambeth",
  courtCount: 6,
};
const VALID_LIMITS = { maxCourts: 10, maxSubscriptionRows: 50 };
const VALID_COURTS = {
  courts: [
    VALID_COURT,
    {
      id: "tufnell-park-tennis",
      name: "Tufnell Park Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/islington-tennis-centre/tufnell-park-tennis/{date}/by-time",
      lat: 51.55849,
      lng: -0.13291,
      area: "Islington",
      courtCount: 2,
    },
    CLUBSPARK_COURT,
  ],
  limits: VALID_LIMITS,
};

/** A template of exactly `length` characters that is otherwise valid. */
const templateOfLength = (length: number): string =>
  `${VALID_TEMPLATE}${"a".repeat(length - VALID_TEMPLATE.length)}`;

interface CourtsRow {
  readonly label: string;
  readonly schema: CourtsSchemaName;
  readonly value: unknown;
  readonly accepted: boolean;
}

describe("S10 R1.1 CourtView", () => {
  const court = (key: string, value: unknown): unknown => withKey(VALID_COURT, key, value);
  const row = (label: string, value: unknown, accepted: boolean): CourtsRow => ({
    label: `${label} is ${accepted ? "accepted" : "rejected"}`,
    schema: "CourtView",
    value,
    accepted,
  });

  it("accepts a valid court and keeps it unchanged", () => {
    expect(courtsSchema("CourtView").safeParse(VALID_COURT)).toEqual({ success: true, data: VALID_COURT });
  });

  it.each<CourtsRow>([
    row("an extra key", { ...VALID_COURT, extra: 1 }, false),
    row("a missing bookingUrlTemplate", court("bookingUrlTemplate", undefined), false),
    row("a 1-character id", court("id", chars(1)), true),
    row("an empty id", court("id", ""), false),
    row("a 64-character id", court("id", chars(64)), true),
    row("a 65-character id", court("id", chars(65)), false),
    row("a 1-character name", court("name", chars(1)), true),
    row("an empty name", court("name", ""), false),
    row("a 100-character name", court("name", chars(100)), true),
    row("a 101-character name", court("name", chars(101)), false),
    row("a 512-character template", court("bookingUrlTemplate", templateOfLength(512)), true),
    row("a 513-character template", court("bookingUrlTemplate", templateOfLength(513)), false),
    // S12 R17.2 (design Q8 option 1): a template may omit {date}, so a ClubSpark venue page is a valid template.
    row(
      "a template without {date}",
      court("bookingUrlTemplate", VALID_TEMPLATE.replace("{date}", "2027-01-12")),
      true,
    ),
    row("an http:// template", court("bookingUrlTemplate", VALID_TEMPLATE.replace("https://", "http://")), false),
    row("a template with no scheme", court("bookingUrlTemplate", VALID_TEMPLATE.replace("https://", "")), false),
  ])("$label", ({ schema, value, accepted }) => {
    expect(courtsSchema(schema).safeParse(value).success).toBe(accepted);
  });
});

describe("S12 R17.1 CourtView providerName", () => {
  const court = (key: string, value: unknown): unknown => withKey(VALID_COURT, key, value);
  const row = (label: string, value: unknown, accepted: boolean): CourtsRow => ({
    label: `${label} is ${accepted ? "accepted" : "rejected"}`,
    schema: "CourtView",
    value,
    accepted,
  });

  it("accepts a ClubSpark court whose template is its LTA Play page, and keeps it unchanged", () => {
    expect(courtsSchema("CourtView").safeParse(CLUBSPARK_COURT)).toEqual({ success: true, data: CLUBSPARK_COURT });
  });

  it.each<CourtsRow>([
    row("a missing providerName", court("providerName", undefined), false),
    row("an empty providerName", court("providerName", ""), false),
    row("a 1-character providerName", court("providerName", chars(1)), true),
    row("a 50-character providerName", court("providerName", chars(50)), true),
    row("a 51-character providerName", court("providerName", chars(51)), false),
    row("a numeric providerName", court("providerName", 1), false),
  ])("$label", ({ schema, value, accepted }) => {
    expect(courtsSchema(schema).safeParse(value).success).toBe(accepted);
  });
});

describe("S10 R1.2 CourtsResponse", () => {
  const response = (key: string, value: unknown): unknown => withKey(VALID_COURTS, key, value);
  const limits = (key: string, value: unknown): unknown => response("limits", withKey(VALID_LIMITS, key, value));
  const row = (label: string, value: unknown, accepted: boolean): CourtsRow => ({
    label: `${label} is ${accepted ? "accepted" : "rejected"}`,
    schema: "CourtsResponse",
    value,
    accepted,
  });

  it("accepts a valid response and keeps it unchanged", () => {
    expect(courtsSchema("CourtsResponse").safeParse(VALID_COURTS)).toEqual({ success: true, data: VALID_COURTS });
  });

  it.each<CourtsRow>([
    row("an extra key", { ...VALID_COURTS, extra: 1 }, false),
    row("an extra key in limits", response("limits", { ...VALID_LIMITS, extra: 1 }), false),
    row("a court with an extra key", response("courts", [{ ...VALID_COURT, extra: 1 }]), false),
    // S12 R17.2: a template without {date} is now valid; one that isn't https:// still isn't.
    row(
      "a court without {date} in its template",
      response("courts", [{ ...VALID_COURT, bookingUrlTemplate: "https://x" }]),
      true,
    ),
    row(
      "a court with an http:// template",
      response("courts", [{ ...VALID_COURT, bookingUrlTemplate: "http://x" }]),
      false,
    ),
    row("no limits", response("limits", undefined), false),
    row("1 court", response("courts", [VALID_COURT]), true),
    row("no courts", response("courts", []), false),
    row("50 courts", response("courts", times(50, VALID_COURT)), true),
    row("51 courts", response("courts", times(51, VALID_COURT)), false),
    row("maxCourts 1", limits("maxCourts", 1), true),
    row("maxCourts 0", limits("maxCourts", 0), false),
    row("maxCourts 1.5", limits("maxCourts", 1.5), false),
    row("a string maxCourts", limits("maxCourts", "10"), false),
    row("maxSubscriptionRows 1", limits("maxSubscriptionRows", 1), true),
    row("maxSubscriptionRows 0", limits("maxSubscriptionRows", 0), false),
    row("maxSubscriptionRows 2.5", limits("maxSubscriptionRows", 2.5), false),
    row("no maxSubscriptionRows", limits("maxSubscriptionRows", undefined), false),
  ])("$label", ({ schema, value, accepted }) => {
    expect(courtsSchema(schema).safeParse(value).success).toBe(accepted);
  });
});

describe("R10.6 the package depends on zod only and uses no Node.js API", () => {
  it("declares exactly zod 4.6.7 as its dependencies", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, "package.json"), "utf8")) as {
      readonly dependencies?: Readonly<Record<string, string>>;
    };
    expect(manifest.dependencies).toEqual({ zod: "4.6.7" });
  });

  it("no file under src/ imports anything but zod and files under src/", () => {
    // Node globals (process, Buffer) are kept out by the tsconfig's missing Node types, which `npm run build` checks;
    // imports and type references are what a type check alone would let through.
    const files: string[] = fs.readdirSync(SRC_DIR, { recursive: true }).filter((f) => f.endsWith(".ts"));
    expect(files).toContain("index.ts");
    const violations: string[] = [];
    for (const file of files) {
      const absolute = path.join(SRC_DIR, file);
      const info = ts.preProcessFile(fs.readFileSync(absolute, "utf8"), true, true);
      for (const { fileName } of info.importedFiles) {
        const ownFile =
          fileName.startsWith(".") && isInside(SRC_DIR, path.resolve(path.dirname(absolute), fileName));
        if (fileName !== "zod" && !ownFile) violations.push(`${file}: ${fileName}`);
      }
      for (const { fileName } of [...info.typeReferenceDirectives, ...info.referencedFiles]) {
        violations.push(`${file}: /// <reference ${fileName}>`);
      }
    }
    expect(violations).toEqual([]);
  });
});

// S17 D7: the court finder sorts by distance, so each court carries its position, area and court count.
const FINDER_COURT = VALID_COURT;
// A court as GET /courts returned it before S17, without the four fields.
const COURT_WITHOUT_FINDER_FIELDS = { ...VALID_COURT } as Partial<typeof VALID_COURT>;
for (const key of ["lat", "lng", "area", "courtCount"] as const) delete COURT_WITHOUT_FINDER_FIELDS[key];

describe("S17 R2.2 CourtView location, area and courtCount", () => {
  const court = (key: string, value: unknown): unknown => withKey(FINDER_COURT, key, value);
  const row = (label: string, value: unknown, accepted: boolean): CourtsRow => ({
    label: `${label} is ${accepted ? "accepted" : "rejected"}`,
    schema: "CourtView",
    value,
    accepted,
  });

  it("accepts a court with the four fields and keeps it unchanged", () => {
    expect(courtsSchema("CourtView").safeParse(FINDER_COURT)).toEqual({ success: true, data: FINDER_COURT });
  });

  it.each<CourtsRow>([
    row("a missing lat", court("lat", undefined), false),
    row("a missing lng", court("lng", undefined), false),
    row("a missing area", court("area", undefined), false),
    row("a missing courtCount", court("courtCount", undefined), false),
    row("a court without any of the four", COURT_WITHOUT_FINDER_FIELDS, false),
    row("a string lat", court("lat", "51.5"), false),
    row("a string lng", court("lng", "-0.1"), false),
    row("a negative lng", court("lng", -0.12249), true),
    row("an empty area", court("area", ""), false),
    row("a 1-character area", court("area", chars(1)), true),
    row("a 50-character area", court("area", chars(50)), true),
    row("a 51-character area", court("area", chars(51)), false),
    row("a numeric area", court("area", 1), false),
    row("a courtCount of 0", court("courtCount", 0), true),
    row("a courtCount of 100", court("courtCount", 100), true),
    row("a courtCount of 101", court("courtCount", 101), false),
    row("a courtCount of -1", court("courtCount", -1), false),
    row("a fractional courtCount", court("courtCount", 2.5), false),
    row("a string courtCount", court("courtCount", "2"), false),
    row("an extra key", { ...FINDER_COURT, extra: 1 }, false),
  ])("$label", ({ schema, value, accepted }) => {
    expect(courtsSchema(schema).safeParse(value).success).toBe(accepted);
  });
});

describe("S17 R2.3 CourtsResponse caps and limits", () => {
  const withCourts = (count: number): unknown => ({
    courts: times(count, FINDER_COURT),
    limits: VALID_LIMITS,
  });

  it("accepts a response of 10 finder courts with the limits 10 and 50, unchanged", () => {
    const value = withCourts(10);
    expect(courtsSchema("CourtsResponse").safeParse(value)).toEqual({ success: true, data: value });
  });

  it.each([
    { label: "no courts is rejected", count: 0, accepted: false },
    { label: "1 court is accepted", count: 1, accepted: true },
    { label: "50 courts is accepted", count: 50, accepted: true },
    { label: "51 courts is rejected", count: 51, accepted: false },
  ])("$label", ({ count, accepted }) => {
    expect(courtsSchema("CourtsResponse").safeParse(withCourts(count)).success).toBe(accepted);
  });

  it("rejects a response whose court lacks the four fields", () => {
    expect(courtsSchema("CourtsResponse").safeParse({ ...VALID_COURTS, courts: [COURT_WITHOUT_FINDER_FIELDS] }).success).toBe(false);
  });

  it("keeps the limits at maxCourts 10 and maxSubscriptionRows 50 in the response a client reads", () => {
    const parsed = courtsSchema("CourtsResponse").safeParse(withCourts(10)) as {
      success: boolean;
      data: { limits: unknown };
    };
    expect(parsed.data.limits).toEqual({ maxCourts: 10, maxSubscriptionRows: 50 });
  });

  it("still caps PreferencesBody.courts at 50", () => {
    expect(PreferencesBody.safeParse({ ...VALID_BODY, courts: times(50, "highbury-tennis") }).success).toBe(true);
    expect(PreferencesBody.safeParse({ ...VALID_BODY, courts: times(51, "highbury-tennis") }).success).toBe(false);
  });
});

function isInside(folder: string, target: string): boolean {
  const relative = path.relative(folder, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}
