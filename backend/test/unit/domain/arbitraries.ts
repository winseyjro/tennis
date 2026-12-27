// Shared fast-check generators for the S03 domain property tests (task 1.3). Later property tasks import these
// read-only and keep generators specific to one area in their own files, so a change here can't silently reshape
// another area's input space. S02's property files keep their own generators unchanged.
//
// Uniform generators rarely hit the cases the matching rules care about (clock-change days, London midnight, :00 and
// :30 starts, repeated courts), so each generator below mixes a uniform branch with a branch steered at those cases.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { CourtId } from "../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../src/domain/shared/LondonDate";

export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;
export const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The UK clock-change days used in tests (requirements glossary: Clock_Change_Sundays). */
export const CLOCK_CHANGE_SUNDAYS: readonly string[] = ["2026-03-29", "2026-10-25", "2027-03-28", "2027-10-31"];

/**
 * A small fixed pool, so the same court comes up repeatedly within one run (duplicate courts, shared keys). It holds
 * both catalogue courts, a ClubSpark-style ID that the catalogue doesn't have, and short IDs so string keys built
 * from them sit close together.
 */
export const COURT_ID_POOL: readonly string[] = [
  "highbury-tennis",
  "tennis-court-outdoor",
  "battersea-park-tennis",
  "a",
  "a-1",
];

export const courtIdArb: fc.Arbitrary<CourtId> = fc
  .constantFrom(...COURT_ID_POOL)
  .map((value: string): CourtId => CourtId.of(value));

const FIRST_EPOCH_DAY: number = Date.UTC(MIN_YEAR, 0, 1) / DAY_MS;
const LAST_EPOCH_DAY: number = Date.UTC(MAX_YEAR, 11, 31) / DAY_MS;

/** YYYY-MM-DD of an epoch day. Date at midnight UTC has no time zone, so this is plain calendar arithmetic. */
function isoDateOfEpochDay(epochDay: number): string {
  return new Date(epochDay * DAY_MS).toISOString().slice(0, 10);
}

/** YYYY-MM-DD strings from 2000 to 2100, a quarter of them one of the Clock_Change_Sundays. Exported as strings so an
 *  oracle can read the calendar parts without going through LondonDate. */
export const londonDateStringArb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.integer({ min: FIRST_EPOCH_DAY, max: LAST_EPOCH_DAY }).map(isoDateOfEpochDay), weight: 3 },
  { arbitrary: fc.constantFrom(...CLOCK_CHANGE_SUNDAYS), weight: 1 },
);

export const londonDateArb: fc.Arbitrary<LondonDate> = londonDateStringArb.map(
  (value: string): LondonDate => LondonDate.parse(value),
);

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** HH:mm from 00:00 to 23:59. Better lists slots on the hour or half hour, so those minutes get most of the weight;
 *  the uniform branch keeps the other minutes, which SlotId accepts, in play. */
export const startTimeArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 0, max: 23 }),
    fc.oneof(
      { arbitrary: fc.constantFrom(0, 30), weight: 3 },
      { arbitrary: fc.integer({ min: 0, max: 59 }), weight: 1 },
    ),
  )
  .map(([hour, minute]: [number, number]): string => `${pad2(hour)}:${pad2(minute)}`);

/** Lowercase 8-4-4-4-12 hex UUIDs, the shape of a Cognito `sub` (D11). fast-check emits lowercase hex already; the
 *  toLowerCase only guards that against a library change. */
export const uuidArb: fc.Arbitrary<string> = fc.uuid().map((value: string): string => value.toLowerCase());

/** UK clocks change at 01:00 UTC on the last Sunday of March (month 2) and of October (month 9). */
export function ukClockChange(year: number, month: 2 | 9): number {
  const lastOfMonth: Date = new Date(Date.UTC(year, month, 31, 1));
  return lastOfMonth.getTime() - lastOfMonth.getUTCDay() * DAY_MS;
}

const anyInstantArb: fc.Arbitrary<Date> = fc.date({
  min: new Date(Date.UTC(MIN_YEAR, 0, 1)),
  max: new Date(Date.UTC(MAX_YEAR, 11, 31, 23, 59, 59, 999)),
  noInvalidDate: true,
});

// From 15 days before a change (so a 14-day range starting there crosses it) to 1 day after.
const nearClockChangeArb: fc.Arbitrary<Date> = fc
  .record({
    year: fc.integer({ min: MIN_YEAR, max: MAX_YEAR }),
    month: fc.constantFrom<2 | 9>(2, 9),
    offsetMs: fc.integer({ min: -15 * DAY_MS, max: DAY_MS }),
  })
  .map(({ year, month, offsetMs }): Date => new Date(ukClockChange(year, month) + offsetMs));

// Within 2 hours of midnight UTC, where the BST London date is one day ahead of the UTC date. The last day is left out
// so +2 hours stays inside 2100.
const nearMidnightUtcArb: fc.Arbitrary<Date> = fc
  .record({
    day: fc.integer({ min: FIRST_EPOCH_DAY + 1, max: LAST_EPOCH_DAY }),
    offsetMs: fc.integer({ min: -2 * HOUR_MS, max: 2 * HOUR_MS }),
  })
  .map(({ day, offsetMs }): Date => new Date(day * DAY_MS + offsetMs));

/** Instants from 2000 to 2100: a third uniform, a third near a UK clock change, a third near midnight UTC. */
export const instantArb: fc.Arbitrary<Date> = fc.oneof(anyInstantArb, nearClockChangeArb, nearMidnightUtcArb);
