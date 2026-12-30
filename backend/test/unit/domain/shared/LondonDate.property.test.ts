// Feature: 02-walking-skeleton, Property 9: London dates are consecutive across clock changes
// **Validates: Requirements 4.2, 4.3**
//
// The oracles don't reuse LondonDate's logic. The first date comes from a separately built Intl formatter (en-CA
// formats as YYYY-MM-DD, so no part picking), and "one calendar day later" is checked on epoch days from Date.UTC,
// which has no time zone and so no 23- or 25-hour days.
// fast-check 5 has no default export, so a default import only works through Node's require(esm) namespace wrapper.
import * as fc from "fast-check";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const DAY_MS = 86_400_000;

const londonIsoDate: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Epoch day of a YYYY-MM-DD string, or NaN if it isn't a real calendar date. */
function epochDay(value: string): number {
  const match: RegExpExecArray | null = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) {
    return Number.NaN;
  }
  const ms: number = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Date.UTC rolls 2026-02-30 over into March, so a date that doesn't round-trip doesn't exist.
  return new Date(ms).toISOString().slice(0, 10) === value ? ms / DAY_MS : Number.NaN;
}

/** UK clocks change at 01:00 UTC on the last Sunday of March and of October (both within 2000–2100). */
function clockChange(year: number, month: 2 | 9): number {
  const lastOfMonth: Date = new Date(Date.UTC(year, month, 31, 1));
  return lastOfMonth.getTime() - lastOfMonth.getUTCDay() * DAY_MS;
}

// Uniform instants rarely land near a clock change or London midnight, so two thirds of the runs are steered there:
// up to 15 days before a change (so next(14) can cross it) to 1 day after, and within 2 hours of midnight UTC, where
// the BST London date runs one day ahead.
const anyInstant: fc.Arbitrary<Date> = fc.date({
  min: new Date(Date.UTC(MIN_YEAR, 0, 1)),
  max: new Date(Date.UTC(MAX_YEAR, 11, 31, 23, 59, 59, 999)),
  noInvalidDate: true,
});
const nearClockChange: fc.Arbitrary<Date> = fc
  .record({
    year: fc.integer({ min: MIN_YEAR, max: MAX_YEAR }),
    month: fc.constantFrom<2 | 9>(2, 9),
    offsetMs: fc.integer({ min: -15 * DAY_MS, max: DAY_MS }),
  })
  .map(({ year, month, offsetMs }) => new Date(clockChange(year, month) + offsetMs));
const nearMidnightUtc: fc.Arbitrary<Date> = fc
  .record({
    day: fc.integer({ min: Date.UTC(MIN_YEAR, 0, 2) / DAY_MS, max: Date.UTC(MAX_YEAR, 11, 31) / DAY_MS }),
    offsetMs: fc.integer({ min: -2 * 3_600_000, max: 2 * 3_600_000 }),
  })
  .map(({ day, offsetMs }) => new Date(day * DAY_MS + offsetMs));

const instant: fc.Arbitrary<Date> = fc.oneof(anyInstant, nearClockChange, nearMidnightUtc);

describe("Property 9: London dates are consecutive across clock changes (R4.2, R4.3)", () => {
  it("today(now).next(n) is n consecutive calendar days starting at the London date of now", async () => {
    await fc.assert(
      fc.property(instant, fc.integer({ min: 1, max: 14 }), (now: Date, n: number) => {
        const dates: string[] = LondonDate.today(now)
          .next(n)
          .map((date: LondonDate) => date.toString());

        expect(dates).toHaveLength(n);
        expect(dates[0]).toBe(londonIsoDate.format(now));
        // Every string must be a real calendar date (an integer epoch day) before the steps between them mean anything.
        const days: number[] = dates.map(epochDay);
        days.forEach((day: number) => expect(Number.isInteger(day)).toBe(true));
        const steps: number[] = days.slice(1).map((day: number, i: number) => day - (days[i] ?? Number.NaN));
        expect(steps).toEqual(Array.from({ length: n - 1 }, () => 1));
      }),
      { numRuns: 300 },
    );
  });
});
