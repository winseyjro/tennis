import {
  slotMatchesDayAndTime,
  slotMatchesCourt,
} from "../src/userStore";
import type { DayTimeWindow } from "../types/better-api";
import type { CourtId } from "../types/court-ids";

// ---------------------------------------------------------------------------
// slotMatchesDayAndTime
// ---------------------------------------------------------------------------

describe("slotMatchesDayAndTime", () => {
  it("returns false when user has no day/time windows (empty array)", () => {
    expect(slotMatchesDayAndTime("2026-11-15", "12:00", [])).toBe(false);
  });

  it("returns true when slot matches a day/time window", () => {
    // 2026-11-15 is a Sunday (day 0)
    const windows: DayTimeWindow[] = [
      { day: 0, hourStart: 11, hourEnd: 14 }, // Sunday 11am-2pm
    ];
    expect(slotMatchesDayAndTime("2026-11-15", "12:00", windows)).toBe(true);
  });

  it("returns false when slot day matches but hour is outside window", () => {
    // 2026-11-15 is a Sunday (day 0)
    const windows: DayTimeWindow[] = [
      { day: 0, hourStart: 11, hourEnd: 14 },
    ];
    expect(slotMatchesDayAndTime("2026-11-15", "10:00", windows)).toBe(false); // Too early
    expect(slotMatchesDayAndTime("2026-11-15", "15:00", windows)).toBe(false); // Too late
  });

  it("returns false when slot hour matches but day is different", () => {
    // 2026-11-13 is a Friday (day 5)
    const windows: DayTimeWindow[] = [
      { day: 0, hourStart: 11, hourEnd: 14 }, // Sunday only
    ];
    expect(slotMatchesDayAndTime("2026-11-13", "12:00", windows)).toBe(false);
  });

  it("matches boundary hours correctly", () => {
    // 2026-11-15 is a Sunday (day 0)
    const windows: DayTimeWindow[] = [
      { day: 0, hourStart: 11, hourEnd: 14 },
    ];
    expect(slotMatchesDayAndTime("2026-11-15", "11:00", windows)).toBe(true); // Lower bound
    expect(slotMatchesDayAndTime("2026-11-15", "14:00", windows)).toBe(true); // Upper bound
  });

  it("supports multiple day/time windows", () => {
    const windows: DayTimeWindow[] = [
      { day: 5, hourStart: 12, hourEnd: 14 }, // Friday 12pm-2pm
      { day: 6, hourStart: 11, hourEnd: 14 }, // Saturday 11am-2pm
      { day: 0, hourStart: 11, hourEnd: 14 }, // Sunday 11am-2pm
    ];

    // Friday (2026-11-13 is day 5)
    expect(slotMatchesDayAndTime("2026-11-13", "12:00", windows)).toBe(true);
    expect(slotMatchesDayAndTime("2026-11-13", "11:00", windows)).toBe(false); // Before window

    // Saturday (2026-11-14 is day 6)
    expect(slotMatchesDayAndTime("2026-11-14", "11:00", windows)).toBe(true);
    expect(slotMatchesDayAndTime("2026-11-14", "13:00", windows)).toBe(true);

    // Sunday (2026-11-15 is day 0)
    expect(slotMatchesDayAndTime("2026-11-15", "11:00", windows)).toBe(true);
    expect(slotMatchesDayAndTime("2026-11-15", "14:00", windows)).toBe(true);

    // Monday (2026-11-16 is day 1) - not in windows
    expect(slotMatchesDayAndTime("2026-11-16", "12:00", windows)).toBe(false);
  });

  it("handles Sunday (day 0) correctly", () => {
    // 2026-11-15 is a Sunday (day 0)
    const windows: DayTimeWindow[] = [
      { day: 0, hourStart: 9, hourEnd: 12 },
    ];
    expect(slotMatchesDayAndTime("2026-11-15", "10:00", windows)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// slotMatchesCourt
// ---------------------------------------------------------------------------

describe("slotMatchesCourt", () => {
  it("returns true when user has no court restrictions (empty array)", () => {
    expect(slotMatchesCourt("highbury-tennis", [])).toBe(true);
  });

  it("returns true when slot court is in user's court list", () => {
    const userCourts: CourtId[] = ["highbury-tennis", "tufnell-park-tennis"];
    expect(slotMatchesCourt("highbury-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("tufnell-park-tennis", userCourts)).toBe(true);
  });

  it("returns false when slot court is not in user's court list", () => {
    const userCourts: CourtId[] = ["highbury-tennis"];
    expect(slotMatchesCourt("tufnell-park-tennis", userCourts)).toBe(false);
    expect(slotMatchesCourt("tennis-court-outdoor", userCourts)).toBe(false);
  });

  it("works with ClubSpark courts", () => {
    const userCourts: CourtId[] = ["battersea-park-tennis", "wimbledon-park-tennis"];
    expect(slotMatchesCourt("battersea-park-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("highbury-tennis", userCourts)).toBe(false);
  });

  it("works with mixed Better and ClubSpark courts", () => {
    const userCourts: CourtId[] = ["highbury-tennis", "battersea-park-tennis"];
    expect(slotMatchesCourt("highbury-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("battersea-park-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("tufnell-park-tennis", userCourts)).toBe(false);
  });
});
