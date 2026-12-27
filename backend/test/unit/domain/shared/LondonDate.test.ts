// LondonDate replaces the legacy worker's UTC-date bug, so the `today` cases sit on the instants where the UTC and
// London calendar dates differ: the hour after London midnight in BST, and both 2026 clock changes
// (29 March 01:00 UTC to BST, 25 October 01:00 UTC back to GMT).
import { type DayOfWeek, isDayOfWeek, LondonDate } from "../../../../src/domain/shared/LondonDate";
import { ValidationError } from "../../../../src/domain/shared/errors";

function dates(values: readonly LondonDate[]): string[] {
  return values.map((date: LondonDate) => date.toString());
}

describe("R4.1 LondonDate.parse accepts only strict YYYY-MM-DD calendar dates", () => {
  it.each(["2026-11-12", "2024-02-29", "2026-12-31", "2026-01-01"])("accepts %s", (value: string) => {
    expect(LondonDate.parse(value).toString()).toBe(value);
  });

  const invalid: readonly string[] = [
    "2026-02-30", // day doesn't exist in February
    "2025-02-29", // not a leap year
    "2026-04-31",
    "2026-2-1", // missing zero padding
    "2026-13-01",
    "2026-00-10",
    "2026-01-00",
    "20261112",
    "2026-11-12T00:00:00Z",
    " 2026-11-12",
    "not-a-date",
    "",
  ];

  it.each(invalid)("rejects %j with a ValidationError", (value: string) => {
    expect(() => LondonDate.parse(value)).toThrow(ValidationError);
  });
});

describe("R4.2 LondonDate.today is the Europe/London calendar date of the instant", () => {
  const cases: ReadonlyArray<readonly [label: string, instant: string, expected: string]> = [
    // GMT (winter): London date = UTC date.
    ["GMT, one second before midnight UTC", "2026-01-15T23:59:59.999Z", "2026-01-15"],
    ["GMT, midnight UTC", "2026-01-16T00:00:00.000Z", "2026-01-16"],
    // BST (summer): London midnight is 23:00 UTC, so the hour 23:00–23:59 UTC is already tomorrow in London.
    ["BST, one second before London midnight", "2026-07-15T22:59:59.999Z", "2026-07-15"],
    ["BST, London midnight (23:00 UTC)", "2026-07-15T23:00:00.000Z", "2026-07-16"],
    ["BST, between London and UTC midnight", "2026-07-15T23:30:00.000Z", "2026-07-16"],
    ["BST, just after midnight UTC", "2026-07-16T00:30:00.000Z", "2026-07-16"],
    // Spring forward, Sunday 29 March 2026: GMT until 01:00 UTC, BST after.
    ["spring forward, day before, last second", "2026-03-28T23:59:59.999Z", "2026-03-28"],
    ["spring forward, start of day (GMT)", "2026-03-29T00:00:00.000Z", "2026-03-29"],
    ["spring forward, at the change (02:00 BST)", "2026-03-29T01:00:00.000Z", "2026-03-29"],
    ["spring forward, last second of the day (BST)", "2026-03-29T22:59:59.999Z", "2026-03-29"],
    ["spring forward, next London day", "2026-03-29T23:00:00.000Z", "2026-03-30"],
    // Fall back, Sunday 25 October 2026: BST until 01:00 UTC, GMT after. 01:00–01:59 London happens twice.
    ["fall back, day before, last second (BST)", "2026-10-24T22:59:59.999Z", "2026-10-24"],
    ["fall back, start of day (BST)", "2026-10-24T23:00:00.000Z", "2026-10-25"],
    ["fall back, first 01:30 (BST)", "2026-10-25T00:30:00.000Z", "2026-10-25"],
    ["fall back, second 01:30 (GMT)", "2026-10-25T01:30:00.000Z", "2026-10-25"],
    ["fall back, last second of the day (GMT)", "2026-10-25T23:59:59.999Z", "2026-10-25"],
    ["fall back, next London day", "2026-10-26T00:00:00.000Z", "2026-10-26"],
  ];

  it.each(cases)("%s: %s is %s", (_label: string, instant: string, expected: string) => {
    expect(LondonDate.today(new Date(instant)).toString()).toBe(expected);
  });
});

describe("R4.3 LondonDate.next(n) returns n consecutive dates starting with itself", () => {
  it("next(1) is just the date itself", () => {
    expect(dates(LondonDate.parse("2026-11-12").next(1))).toEqual(["2026-11-12"]);
  });

  it("next(7) crosses the month and year end", () => {
    expect(dates(LondonDate.parse("2026-12-27").next(7))).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  // A day-length step in milliseconds would repeat or skip a date on a 23- or 25-hour day.
  it.each([
    ["spring forward", "2026-03-26", ["2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31", "2026-04-01"]],
    ["fall back", "2026-10-22", ["2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28"]],
  ] as const)("next(7) across the %s day", (_label: string, start: string, expected: readonly string[]) => {
    expect(dates(LondonDate.parse(start).next(7))).toEqual(expected);
  });

  it("next(7) from today(now) starts at the London date, not the UTC date", () => {
    const now: Date = new Date("2026-07-15T23:30:00.000Z");
    expect(LondonDate.today(now).next(7)[0]?.toString()).toBe("2026-07-16");
  });
});

describe("LondonDate.plusDays", () => {
  it.each([
    ["2026-01-31", 1, "2026-02-01"], // month end
    ["2026-02-28", 1, "2026-03-01"], // non-leap February
    ["2028-02-28", 1, "2028-02-29"], // leap February
    ["2026-12-31", 1, "2027-01-01"], // year end
    ["2027-01-01", -1, "2026-12-31"], // backwards across the year end
    ["2026-03-28", 2, "2026-03-30"], // across the spring-forward day
    ["2026-10-24", 2, "2026-10-26"], // across the fall-back day
    ["2026-11-12", 0, "2026-11-12"],
  ] as const)("%s plus %i days is %s", (start: string, days: number, expected: string) => {
    expect(LondonDate.parse(start).plusDays(days).toString()).toBe(expected);
  });

  it("returns a new date and leaves the original unchanged", () => {
    const original: LondonDate = LondonDate.parse("2026-11-12");
    original.plusDays(3);
    expect(original.toString()).toBe("2026-11-12");
  });
});

describe("LondonDate equality", () => {
  it("is equal for the same calendar date and not equal for another", () => {
    expect(LondonDate.parse("2026-11-12").equals(LondonDate.parse("2026-11-12"))).toBe(true);
    expect(LondonDate.parse("2026-11-12").equals(LondonDate.parse("2026-11-13"))).toBe(false);
    expect(LondonDate.today(new Date("2026-07-15T23:30:00.000Z")).equals(LondonDate.parse("2026-07-16"))).toBe(true);
  });
});

// S03 criteria are prefixed "S03" because the S02 cases above use S02's requirement numbers.
// The UK clock-change Sundays (S03 glossary Clock_Change_Sundays): matching must give them weekday 0 like any Sunday.
const CLOCK_CHANGE_SUNDAYS: readonly string[] = ["2026-03-29", "2026-10-25", "2027-03-28", "2027-10-31"];

describe("S03 R1.1 LondonDate.dayOfWeek is 0 for Sunday to 6 for Saturday", () => {
  // The legacy test dates (2026-11-13 to 16) and the DATA_MODEL.md example slot date (2026-12-27).
  it.each([
    ["2026-12-27", 0],
    ["2026-11-13", 5],
    ["2026-11-14", 6],
    ["2026-11-15", 0],
    ["2026-11-16", 1],
  ] as const)("%s is day %i", (value: string, expected: DayOfWeek) => {
    expect(LondonDate.parse(value).dayOfWeek()).toBe(expected);
  });
});

describe("S03 R1.2 LondonDate.dayOfWeek is 0 on every clock-change Sunday", () => {
  it.each(CLOCK_CHANGE_SUNDAYS)("%s is day 0", (value: string) => {
    expect(LondonDate.parse(value).dayOfWeek()).toBe(0);
  });

  // The weekday comes from the calendar date alone, so a date reached by arithmetic across a change agrees.
  it.each(CLOCK_CHANGE_SUNDAYS)("the day after %s is day 1", (value: string) => {
    expect(LondonDate.parse(value).plusDays(1).dayOfWeek()).toBe(1);
  });
});

describe("S03 R1.4 LondonDate.today at 00:30 London on a clock-change Sunday is that Sunday", () => {
  // 00:30 London is 00:30 UTC in GMT (spring changes happen at 01:00 UTC, after it) and 23:30 UTC the evening before
  // in BST (autumn changes), so the UTC date is the Saturday in autumn.
  it.each([
    ["2026-03-29T00:30:00.000Z", "2026-03-29"],
    ["2026-10-24T23:30:00.000Z", "2026-10-25"],
    ["2027-03-28T00:30:00.000Z", "2027-03-28"],
    ["2027-10-30T23:30:00.000Z", "2027-10-31"],
  ] as const)("%s is %s, day 0", (instant: string, expected: string) => {
    const today: LondonDate = LondonDate.today(new Date(instant));
    expect(today.toString()).toBe(expected);
    expect(today.dayOfWeek()).toBe(0);
  });
});

describe("S03 R1.5 isDayOfWeek is true exactly for the integers 0 to 6", () => {
  it.each([0, 1, 2, 3, 4, 5, 6])("accepts %p", (value: number) => {
    expect(isDayOfWeek(value)).toBe(true);
  });

  it.each([-1, 7, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects %p", (value: number) => {
    expect(isDayOfWeek(value)).toBe(false);
  });
});

// S03 D23: the domain coverage threshold showed that no test reached the S02 argument checks in next and plusDays.
describe("S03 D23 LondonDate.next and plusDays reject a bad day count", () => {
  const date: LondonDate = LondonDate.parse("2026-11-12");

  it.each([0, -1, 1.5, Number.NaN])("next(%p) throws a ValidationError naming n", (n: number) => {
    expect(() => date.next(n)).toThrow(ValidationError);
    expect(() => date.next(n)).toThrow(`got ${n}`);
  });

  it.each([0.5, -1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "plusDays(%p) throws a ValidationError naming n",
    (n: number) => {
      expect(() => date.plusDays(n)).toThrow(ValidationError);
      expect(() => date.plusDays(n)).toThrow(`got ${n}`);
    },
  );
});
