/**
 * Tests for notifier.ts
 *
 * NOTE: This test file is for the LEGACY notifier which has been replaced
 * by the new event-driven architecture. Tests disabled until new notifier
 * tests are written.
 */

// import { notifyAllUsers } from "../src/notifier"; // OLD function removed
import type { UserPreferences } from "../types/better-api";
import type { CourtAvailability } from "../src/checker";
import type { CourtConfig } from "../src/config";
import type { NormalizedSlot } from "../types/booking-provider";
import { BetterProvider } from "../src/providers";

describe.skip("Legacy notifier tests (disabled)", () => {
  test("placeholder", () => {
    expect(true).toBe(true);
  });
});

/*
// Mock AWS SES
jest.mock("@aws-sdk/client-ses", () => {
  const actualSES = jest.requireActual("@aws-sdk/client-ses");
  return {
    ...actualSES,
    SESClient: jest.fn().mockImplementation(() => ({
      send: jest.fn().mockResolvedValue({ MessageId: "mock-message-id" }),
    })),
describe.skip("Legacy notifier tests (disabled)", () => {
  test("placeholder", () => {
    expect(true).toBe(true);
  });
});

/* LEGACY TESTS - DISABLED

// Suppress console logs during tests
beforeAll(() => {
  jest.spyOn(console, "log").mockImplementation(() => { });
  jest.spyOn(console, "error").mockImplementation(() => { });
});

afterAll(() => {
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeUser(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return {
    userId: "user-1",
    email: "test@example.com",
    name: "Test User",
    courts: [],
    dayTimeWindows: [],
    active: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeCourtConfig(): CourtConfig {
  return {
    id: "highbury-tennis",
    displayName: "Highbury Fields Tennis",
    venueIdentifier: "islington-tennis-centre",
    activityIdentifier: "highbury-tennis",
    provider: new BetterProvider(),
  };
}

function makeNormalizedSlot(
  overrides: Partial<NormalizedSlot> = {}
): NormalizedSlot {
  return {
    courtName: "Highbury Fields Tennis",
    date: "2026-11-12",
    startTime: "09:00",
    endTime: "10:00",
    costPence: 1285, // £12.85
    spaces: 2,
    bookingUrl: "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-12/by-time",
    ...overrides,
  };
}

function makeCourtAvailability(
  overrides: Partial<CourtAvailability> = {}
): CourtAvailability {
  return {
    court: makeCourtConfig(),
    date: "2026-11-12",
    datePretty: "Thu 12 Nov",
    dayOfWeek: "thursday",
    slots: [makeNormalizedSlot()],
    bookingUrl: "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-12/by-time",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// notifyAllUsers
// ---------------------------------------------------------------------------

describe("notifyAllUsers", () => {
  it("does nothing when available array is empty", async () => {
    const users = [makeUser()];
    await notifyAllUsers(users, []);
    // No error thrown, logs printed (mocked)
  });

  it("sends emails to users with matching preferences", async () => {
    const users = [
      makeUser({
        userId: "user-1",
        email: "alice@example.com",
        courts: ["highbury-tennis"],
        dayTimeWindows: [
          { day: 3, hourStart: 7, hourEnd: 22 }, // Thursday (2026-11-12)
        ],
      }),
    ];

    const available = [
      makeCourtAvailability({
        date: "2026-11-12",
      }),
    ];

    await notifyAllUsers(users, available);
    // SES send should have been called once (mocked above)
  });

  it("does not send email when user preferences do not match any slots", async () => {
    const users = [
      makeUser({
        userId: "user-2",
        email: "bob@example.com",
        courts: ["tufnell-park-tennis"], // different court
        dayTimeWindows: [
          { day: 3, hourStart: 7, hourEnd: 22 },
        ],
      }),
    ];

    const available = [
      makeCourtAvailability(),
    ];

    await notifyAllUsers(users, available);
    // No email sent for bob — he's watching a different court
  });

  it("filters slots by user hour preferences", async () => {
    const users = [
      makeUser({
        email: "charlie@example.com",
        courts: [],
        dayTimeWindows: [
          { day: 3, hourStart: 12, hourEnd: 18 }, // Thursday afternoon only
        ],
      }),
    ];

    const available = [
      makeCourtAvailability({
        slots: [
          {
            starts_at: { format_12_hour: "09:00am", format_24_hour: "09:00" },
            ends_at: { format_12_hour: "10:00am", format_24_hour: "10:00" },
            spaces: 3,
            action_to_show: { status: "BOOK", reason: null },
          } as any,
        ],
      }),
    ];

    await notifyAllUsers(users, available);
    // Charlie's hour window (12–18) excludes the 09:00 slot, so no email sent
  });

  it("filters slots by user day preferences", async () => {
    const users = [
      makeUser({
        email: "dana@example.com",
        courts: [],
        dayTimeWindows: [
          { day: 6, hourStart: 0, hourEnd: 23 }, // Saturday
          { day: 0, hourStart: 0, hourEnd: 23 }, // Sunday
        ],
      }),
    ];

    const available = [
      makeCourtAvailability({
        date: "2026-11-12", // Thursday
      }),
    ];

    await notifyAllUsers(users, available);
    // Dana only wants weekends, Thursday doesn't match
  });
});

*/