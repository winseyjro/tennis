// Feature: 03-domain-model, Property 2: A window contains exactly the slots that start inside it
// **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.8**
//
// contains() reads the hour through SlotId.startHour() and the weekday through LondonDate.dayOfWeek() (D4, D5). The
// oracle shares neither: it reads the hour from the first two characters of the raw HH:mm string and the weekday from
// Date.UTC on the raw YYYY-MM-DD parts, so a bug in either domain helper shows up as a disagreement.
//
// Uniform windows and slots rarely land on a window's edges, so the generators below steer slots at the boundary
// hours (hourStart − 1, hourStart, hourEnd − 1, hourEnd) on the window's own day, and windows at the 0 and 24 limits.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import type { CourtId } from "../../../../src/domain/courts/CourtId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { CLOCK_CHANGE_SUNDAYS, courtIdArb, DAY_MS, londonDateStringArb, startTimeArb } from "../arbitraries";

const RUNS = 100;

interface WindowLiteral {
  readonly day: number;
  readonly hourStart: number;
  readonly hourEnd: number;
}

/** Valid window props: any day, any 0 ≤ hourStart < hourEnd ≤ 24, with the whole-day and edge windows weighted in. */
const windowPropsArb: fc.Arbitrary<WindowLiteral> = fc.oneof(
  {
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 23 }), fc.integer({ min: 1, max: 24 }))
      .map(([day, a, b]: [number, number, number]): WindowLiteral => {
        // Two independent hours, ordered. a ≤ 23 keeps hourStart ≤ 23; when they're equal, widen by one (≤ 24) so the
        // window is never empty.
        const hourStart: number = Math.min(a, b);
        const hourEnd: number = a === b ? a + 1 : Math.max(a, b);
        return { day, hourStart, hourEnd };
      }),
    weight: 3,
  },
  {
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 6 }), fc.constantFrom<[number, number]>([0, 24], [0, 1], [23, 24], [10, 11]))
      .map(([day, [hourStart, hourEnd]]: [number, [number, number]]): WindowLiteral => ({ day, hourStart, hourEnd })),
    weight: 1,
  },
);

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** The oracle's weekday: Date.UTC on the raw calendar parts, 0 = Sunday. */
function oracleWeekday(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year ?? Number.NaN, (month ?? Number.NaN) - 1, day ?? Number.NaN)).getUTCDay();
}

/** The oracle's hour: the first two characters of HH:mm. */
function oracleHour(startTime: string): number {
  return Number(startTime.slice(0, 2));
}

function isoDatePlusDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

interface Case {
  readonly window: WindowLiteral;
  readonly courtId: string;
  readonly date: string;
  readonly startTime: string;
}

/**
 * A window and a slot. Half the time the slot is unrelated to the window; the other half it is moved onto the
 * window's day (sometimes one day either side) with a start hour at or next to one of the window's edges, so both
 * sides of `hourStart ≤ hour < hourEnd` and of the day check come up often.
 */
const caseArb: fc.Arbitrary<Case> = windowPropsArb.chain((window: WindowLiteral): fc.Arbitrary<Case> => {
  const unrelated: fc.Arbitrary<Case> = fc
    .record({ courtId: courtIdArb, date: londonDateStringArb, startTime: startTimeArb })
    .map(({ courtId, date, startTime }): Case => ({ window, courtId: courtId.value, date, startTime }));

  const edgeHours: number[] = [window.hourStart - 1, window.hourStart, window.hourEnd - 1, window.hourEnd].filter(
    (hour: number): boolean => hour >= 0 && hour <= 23,
  );
  const steered: fc.Arbitrary<Case> = fc
    .record({
      courtId: courtIdArb,
      date: londonDateStringArb,
      dayShift: fc.constantFrom(0, 0, 0, -1, 1),
      hour: fc.constantFrom(...edgeHours),
      minute: fc.constantFrom(0, 30, 59),
    })
    .map(({ courtId, date, dayShift, hour, minute }): Case => {
      // Move the date forward to the window's weekday (0–6 days), then optionally one day off it. Kept within the
      // generator's 2000–2100 range by moving back a week when the shift would run past the end of 2100.
      const toWindowDay: number = (window.day - oracleWeekday(date) + 7) % 7;
      let shifted: string = isoDatePlusDays(date, toWindowDay + dayShift);
      if (shifted > "2100-12-31") {
        shifted = isoDatePlusDays(shifted, -7);
      }
      return { window, courtId: courtId.value, date: shifted, startTime: `${pad2(hour)}:${pad2(minute)}` };
    });

  return fc.oneof(unrelated, steered);
});

function slotIdOf(courtId: string, date: string, startTime: string): SlotId {
  return SlotId.parse(`${courtId}#${date}#${startTime}`);
}

describe("Feature: 03-domain-model, Property 2: A window contains exactly the slots that start inside it", () => {
  it("R3.2 / R3.3 / R3.4 / R3.5 contains(slot) ⇔ same London weekday and hourStart ≤ HH < hourEnd", async () => {
    await fc.assert(
      fc.property(caseArb, ({ window, courtId, date, startTime }: Case): void => {
        const expected: boolean =
          oracleWeekday(date) === window.day &&
          window.hourStart <= oracleHour(startTime) &&
          oracleHour(startTime) < window.hourEnd;
        expect(DayTimeWindow.of(window).contains(slotIdOf(courtId, date, startTime))).toBe(expected);
      }),
      { numRuns: RUNS },
    );
  });

  it("R3.8 on a Clock_Change_Sunday, 00:00/01:00/01:30/02:00 starts match as on the Sunday a week earlier", async () => {
    await fc.assert(
      fc.property(
        windowPropsArb,
        courtIdArb,
        fc.constantFrom(...CLOCK_CHANGE_SUNDAYS),
        fc.constantFrom("00:00", "01:00", "01:30", "02:00"),
        (window: WindowLiteral, courtId: CourtId, sunday: string, startTime: string): void => {
          const dayTimeWindow: DayTimeWindow = DayTimeWindow.of(window);
          const weekEarlier: string = isoDatePlusDays(sunday, -7);
          // Both dates are Sundays; the oracle says so too, so this also checks the expected value, not just equality.
          const expected: boolean =
            window.day === 0 && window.hourStart <= oracleHour(startTime) && oracleHour(startTime) < window.hourEnd;
          expect(dayTimeWindow.contains(slotIdOf(courtId.value, sunday, startTime))).toBe(expected);
          expect(dayTimeWindow.contains(slotIdOf(courtId.value, weekEarlier, startTime))).toBe(expected);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
