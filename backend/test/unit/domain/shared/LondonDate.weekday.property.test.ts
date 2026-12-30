// Feature: 03-domain-model, Property 1: London weekdays are consecutive and agree with the time zone
// **Validates: Requirements 1.2, 1.3, 1.4**
//
// dayOfWeek() is calendar arithmetic on the stored date (D5). The oracle here is a separately built Intl formatter
// that asks for the weekday in Europe/London directly, so it shares nothing with that arithmetic, and the instants are
// steered at UK clock changes and London midnight, where a UTC-based weekday would be a day out (the legacy bug).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { instantArb, londonDateStringArb } from "../arbitraries";

const RUNS = 100;

const londonWeekday: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/London",
  weekday: "short",
});

const WEEKDAY_INDEX: Readonly<Record<string, number>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The Europe/London weekday of an instant, 0 = Sunday. */
function londonDayOfWeek(instant: Date): number {
  const index: number | undefined = WEEKDAY_INDEX[londonWeekday.format(instant)];
  if (index === undefined) {
    throw new Error(`Unexpected weekday ${londonWeekday.format(instant)}`);
  }
  return index;
}

describe("Feature: 03-domain-model, Property 1: London weekdays are consecutive and agree with the time zone", () => {
  it("R1.3 / R1.4 today(now).next(n) starts on the London weekday of now and each weekday follows the last mod 7", async () => {
    await fc.assert(
      fc.property(instantArb, fc.integer({ min: 1, max: 14 }), (now: Date, n: number): void => {
        const weekdays: number[] = LondonDate.today(now)
          .next(n)
          .map((date: LondonDate): number => date.dayOfWeek());

        expect(weekdays[0]).toBe(londonDayOfWeek(now));
        const steps: number[] = weekdays
          .slice(1)
          .map((day: number, i: number): number => (day - (weekdays[i] ?? Number.NaN) + 7) % 7);
        expect(steps).toEqual(Array.from({ length: n - 1 }, (): number => 1));
      }),
      { numRuns: RUNS },
    );
  });

  it("R1.2 dayOfWeek() of any date, the Clock_Change_Sundays weighted in, is the London weekday at noon that day", async () => {
    await fc.assert(
      fc.property(londonDateStringArb, (value: string): void => {
        // 12:00 UTC is 12:00 or 13:00 in London, so it always falls on the same London calendar date.
        expect(LondonDate.parse(value).dayOfWeek()).toBe(londonDayOfWeek(new Date(`${value}T12:00:00Z`)));
      }),
      { numRuns: RUNS },
    );
  });
});
