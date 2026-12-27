import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../src/domain/preferences/DayTimeWindow";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { SlotId } from "../../../../src/domain/slots/SlotId";

const COURT: CourtId = CourtId.of("highbury-tennis");

/** A Highbury slot on `date` (YYYY-MM-DD) at `startTime` (HH:mm). */
function slot(date: string, startTime: string): SlotId {
  return SlotId.of(COURT, LondonDate.parse(date), startTime);
}

function window(day: number, hourStart: number, hourEnd: number): DayTimeWindow {
  return DayTimeWindow.of({ day, hourStart, hourEnd });
}

/** Runs `fn` and returns the ValidationError it throws, so a test can inspect its details. */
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

// Calendar facts (design, Confirmed facts): 2026-11-13/14/15/16 are Friday/Saturday/Sunday/Monday, and 2026-12-27 is
// a Sunday.
const SUNDAY: string = "2026-12-27";
const MONDAY: string = "2026-12-28";

describe("R3.1 DayTimeWindow.of accepts integers with 0 <= day <= 6 and 0 <= hourStart < hourEnd <= 24", () => {
  const valid: readonly DayTimeWindowProps[] = [
    { day: 0, hourStart: 0, hourEnd: 24 },
    { day: 6, hourStart: 23, hourEnd: 24 },
    { day: 3, hourStart: 0, hourEnd: 1 },
    { day: 0, hourStart: 11, hourEnd: 14 },
  ];
  it.each(valid)("accepts %j and keeps its fields", (props: DayTimeWindowProps) => {
    const w: DayTimeWindow = DayTimeWindow.of(props);
    expect({ day: w.day, hourStart: w.hourStart, hourEnd: w.hourEnd }).toEqual(props);
  });

  // Each case breaks exactly one field, so exactly one detail is expected and it names that field.
  const oneBadField: readonly (readonly [string, DayTimeWindowProps, string])[] = [
    ["day 7", { day: 7, hourStart: 10, hourEnd: 12 }, "day"],
    ["day -1", { day: -1, hourStart: 10, hourEnd: 12 }, "day"],
    ["a fractional day", { day: 1.5, hourStart: 10, hourEnd: 12 }, "day"],
    ["a NaN day", { day: Number.NaN, hourStart: 10, hourEnd: 12 }, "day"],
    ["hourStart -1", { day: 0, hourStart: -1, hourEnd: 12 }, "hourStart"],
    ["a fractional hourStart", { day: 0, hourStart: 10.5, hourEnd: 12 }, "hourStart"],
    ["hourEnd 25", { day: 0, hourStart: 10, hourEnd: 25 }, "hourEnd"],
    ["a fractional hourEnd", { day: 0, hourStart: 10, hourEnd: 11.5 }, "hourEnd"],
  ];
  it.each(oneBadField)(
    "rejects %s with one detail naming the field",
    (_label: string, props: DayTimeWindowProps, field: string) => {
      const error: ValidationError = validationErrorFrom(() => DayTimeWindow.of(props));
      expect(error.details).toHaveLength(1);
      expect(error.details[0]).toContain(field);
    },
  );

  // hourStart = hourEnd would be an empty window, and hourStart > hourEnd a reversed one; both break the relation
  // between the two hours rather than either field's own range, so the detail may name either.
  const badRelation: readonly DayTimeWindowProps[] = [
    { day: 0, hourStart: 10, hourEnd: 10 },
    { day: 0, hourStart: 14, hourEnd: 11 },
  ];
  it.each(badRelation)("rejects %j with one detail naming an hour field", (props: DayTimeWindowProps) => {
    const error: ValidationError = validationErrorFrom(() => DayTimeWindow.of(props));
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toMatch(/hourStart|hourEnd/);
  });

  it("reports every failing field at once", () => {
    const error: ValidationError = validationErrorFrom(() => window(7, -1, 25));
    expect(error.details).toHaveLength(3);
    expect(error.details.some((d: string) => d.includes("day"))).toBe(true);
    expect(error.details.some((d: string) => d.includes("hourStart"))).toBe(true);
    expect(error.details.some((d: string) => d.includes("hourEnd"))).toBe(true);
  });
});

describe("R3.2 contains matches the slot's London weekday and start hour", () => {
  it("matches a slot on the window's day inside its hours", () => {
    expect(window(0, 9, 12).contains(slot(SUNDAY, "10:00"))).toBe(true);
  });

  it("doesn't match the same time on another day", () => {
    expect(window(0, 9, 12).contains(slot(MONDAY, "10:00"))).toBe(false);
  });

  it("uses day 0 for Sunday and 6 for Saturday", () => {
    expect(window(6, 9, 12).contains(slot("2026-12-26", "10:00"))).toBe(true);
    expect(window(6, 9, 12).contains(slot(SUNDAY, "10:00"))).toBe(false);
  });
});

describe("R3.3 hourEnd is exclusive (D3)", () => {
  const w: DayTimeWindow = window(0, 11, 14);
  it.each([
    ["10:00", false],
    ["10:59", false],
    ["11:00", true],
    ["13:30", true],
    ["13:59", true],
    ["14:00", false],
  ] as const)("Sunday %s in { 0, 11, 14 } is %s", (startTime: string, expected: boolean) => {
    expect(w.contains(slot(SUNDAY, startTime))).toBe(expected);
  });
});

describe("R3.4 a slot matches by its start hour, so 10:30 counts as hour 10 (D4)", () => {
  it("contains a 10:30 slot in { d, 10, 11 }", () => {
    expect(window(0, 10, 11).contains(slot(SUNDAY, "10:30"))).toBe(true);
  });

  it("doesn't contain a 10:30 slot in { d, 11, 12 }", () => {
    expect(window(0, 11, 12).contains(slot(SUNDAY, "10:30"))).toBe(false);
  });
});

describe("R3.5 { d, 0, 24 } covers the whole day", () => {
  it.each(["00:00", "12:00", "23:00", "23:59"])("contains a Sunday %s slot", (startTime: string) => {
    expect(window(0, 0, 24).contains(slot(SUNDAY, startTime))).toBe(true);
  });

  it("still doesn't contain another day's slot", () => {
    expect(window(0, 0, 24).contains(slot(MONDAY, "00:00"))).toBe(false);
  });
});

describe("R3.6 hours() lists hourStart to hourEnd - 1", () => {
  it("lists 10 to 13 for { d, 10, 14 }", () => {
    expect(window(0, 10, 14).hours()).toEqual([10, 11, 12, 13]);
  });

  it("lists only 23 for { d, 23, 24 }", () => {
    expect(window(0, 23, 24).hours()).toEqual([23]);
  });

  it("lists 0 to 23 for { d, 0, 24 }", () => {
    expect(window(0, 0, 24).hours()).toEqual(Array.from({ length: 24 }, (_: unknown, i: number) => i));
  });
});

describe("R3.7 overlaps needs the same day and a shared hour", () => {
  it.each([
    ["sharing one hour", window(2, 10, 12), window(2, 11, 13), true],
    ["identical", window(2, 10, 12), window(2, 10, 12), true],
    ["one inside the other", window(2, 0, 24), window(2, 5, 6), true],
    ["adjacent (hourEnd is exclusive)", window(2, 10, 12), window(2, 12, 14), false],
    ["apart on one day", window(2, 7, 9), window(2, 18, 21), false],
    ["the same hours on different days", window(0, 10, 12), window(1, 10, 12), false],
  ] as const)("%s: %s", (_label: string, a: DayTimeWindow, b: DayTimeWindow, expected: boolean) => {
    // Overlap is symmetric, so check both directions.
    expect(a.overlaps(b)).toBe(expected);
    expect(b.overlaps(a)).toBe(expected);
  });
});

describe("R3.8 clock-change Sundays match like any other Sunday (D5)", () => {
  // Each Clock_Change_Sunday with the Sunday seven days before it. The day and hour come from the London calendar
  // date and wall-clock start time, so a 23- or 25-hour day can't shift a slot into another window.
  const sundays: readonly (readonly [string, string])[] = [
    ["2026-03-29", "2026-03-22"],
    ["2026-10-25", "2026-10-18"],
    ["2027-03-28", "2027-03-21"],
    ["2027-10-31", "2027-10-24"],
  ];
  const windows: readonly DayTimeWindow[] = [
    window(0, 0, 1),
    window(0, 1, 2),
    window(0, 2, 3),
    window(0, 1, 3),
    window(0, 0, 24),
    window(1, 0, 24),
  ];
  const startTimes: readonly string[] = ["00:00", "01:00", "01:30", "02:00"];

  describe.each(sundays)("%s", (changeDay: string, weekBefore: string) => {
    it.each(startTimes)("gives the same result at %s as on the previous Sunday", (startTime: string) => {
      for (const w of windows) {
        expect(w.contains(slot(changeDay, startTime))).toBe(w.contains(slot(weekBefore, startTime)));
      }
    });

    it("puts 01:30 in hour 1 of Sunday", () => {
      expect(window(0, 1, 2).contains(slot(changeDay, "01:30"))).toBe(true);
      expect(window(0, 2, 3).contains(slot(changeDay, "01:30"))).toBe(false);
    });
  });
});

// Ported from legacy/lambda/tests/userStore.test.ts (slotMatchesDayAndTime), D25. The legacy function took a date,
// a start time and a list of windows; here each window is asked with contains, and "matches some window" is
// windows.some(w => w.contains(slot)). The empty-windows case is ported in Preferences.test.ts as a create
// rejection (D8), because an empty list can't reach matching.
function matchesAny(windows: readonly DayTimeWindowProps[], date: string, startTime: string): boolean {
  return windows.some((props: DayTimeWindowProps) => DayTimeWindow.of(props).contains(slot(date, startTime)));
}

describe("R8.1 legacy slotMatchesDayAndTime cases", () => {
  // ported from legacy userStore.test.ts: "returns true when slot matches a day/time window"
  it("returns true when slot matches a day/time window", () => {
    // 2026-11-15 is a Sunday (day 0)
    const windows: readonly DayTimeWindowProps[] = [{ day: 0, hourStart: 11, hourEnd: 14 }];
    expect(matchesAny(windows, "2026-11-15", "12:00")).toBe(true);
  });

  // ported from legacy userStore.test.ts: "returns false when slot day matches but hour is outside window"
  it("returns false when slot day matches but hour is outside window", () => {
    const windows: readonly DayTimeWindowProps[] = [{ day: 0, hourStart: 11, hourEnd: 14 }];
    expect(matchesAny(windows, "2026-11-15", "10:00")).toBe(false); // Too early
    expect(matchesAny(windows, "2026-11-15", "15:00")).toBe(false); // Too late
  });

  // ported from legacy userStore.test.ts: "returns false when slot hour matches but day is different"
  it("returns false when slot hour matches but day is different", () => {
    // 2026-11-13 is a Friday (day 5)
    const windows: readonly DayTimeWindowProps[] = [{ day: 0, hourStart: 11, hourEnd: 14 }];
    expect(matchesAny(windows, "2026-11-13", "12:00")).toBe(false);
  });

  // ported from legacy userStore.test.ts: "matches boundary hours correctly"
  it("matches boundary hours correctly", () => {
    const windows: readonly DayTimeWindowProps[] = [{ day: 0, hourStart: 11, hourEnd: 14 }];
    expect(matchesAny(windows, "2026-11-15", "11:00")).toBe(true); // Lower bound
    // R8.2: the legacy test expected true here (an inclusive end). README.md "Known Issues" records that bug
    // ("10-18" included the 18:00 slot) and its fix, "hourEnd is now exclusive"; the test was never updated (D3).
    expect(matchesAny(windows, "2026-11-15", "14:00")).toBe(false); // Upper bound, exclusive
  });

  // ported from legacy userStore.test.ts: "supports multiple day/time windows"
  it("supports multiple day/time windows", () => {
    const windows: readonly DayTimeWindowProps[] = [
      { day: 5, hourStart: 12, hourEnd: 14 }, // Friday 12:00-13:59 starts
      { day: 6, hourStart: 11, hourEnd: 14 }, // Saturday 11:00-13:59 starts
      { day: 0, hourStart: 11, hourEnd: 14 }, // Sunday 11:00-13:59 starts
    ];

    // Friday (2026-11-13 is day 5)
    expect(matchesAny(windows, "2026-11-13", "12:00")).toBe(true);
    expect(matchesAny(windows, "2026-11-13", "11:00")).toBe(false); // Before window

    // Saturday (2026-11-14 is day 6)
    expect(matchesAny(windows, "2026-11-14", "11:00")).toBe(true);
    expect(matchesAny(windows, "2026-11-14", "13:00")).toBe(true);

    // Sunday (2026-11-15 is day 0)
    expect(matchesAny(windows, "2026-11-15", "11:00")).toBe(true);
    // R8.2: the legacy test expected true here (an inclusive end). README.md "Known Issues" records the fix,
    // "hourEnd is now exclusive", so a 14:00 start is outside a window ending at 14 (D3).
    expect(matchesAny(windows, "2026-11-15", "14:00")).toBe(false);

    // Monday (2026-11-16 is day 1) - not in windows
    expect(matchesAny(windows, "2026-11-16", "12:00")).toBe(false);
  });

  // ported from legacy userStore.test.ts: "handles Sunday (day 0) correctly"
  it("handles Sunday (day 0) correctly", () => {
    // 2026-11-15 is a Sunday (day 0)
    const windows: readonly DayTimeWindowProps[] = [{ day: 0, hourStart: 9, hourEnd: 12 }];
    expect(matchesAny(windows, "2026-11-15", "10:00")).toBe(true);
  });
});
