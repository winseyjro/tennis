// Feature: 02-walking-skeleton, Property 2: Key builders round trip
// **Validates: Requirements 7.2, 7.3**
//
// courtAvailabilityKeys.test.ts pins the formats with a few named values. This test covers every valid court ID and
// London date: R7.2 needs parseCourtDate to read back exactly what courtDate wrote, and R7.3 needs distinct court-days
// to get distinct partition keys, or AP-01 would return another court-day's slots. The oracle is the raw strings the
// generators drew, compared with `.value` and `toString()`, so it doesn't rely on CourtId.equals or LondonDate.equals.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import {
  courtDate,
  parseCourtDate,
  primaryKey,
} from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityKeys";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { SlotId } from "../../../../../src/domain/slots/SlotId";

const RUNS = 100; // D20

const COURT_ID_CHARS: readonly string[] = [..."abcdefghijklmnopqrstuvwxyz0123456789-"];

/** Any value CourtId.of accepts: 1–64 chars of lowercase letters, digits and hyphens. */
const courtIdArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...COURT_ID_CHARS),
  minLength: 1,
  maxLength: 64,
});

/** Any calendar date 2000–2100 as YYYY-MM-DD, taken from a UTC instant so every drawn date exists. */
const dateArb: fc.Arbitrary<string> = fc
  .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2100-12-31T23:59:59Z"), noInvalidDate: true })
  .map((instant: Date): string => instant.toISOString().slice(0, 10));

const startTimeArb: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([hour, minute]: [number, number]): string => `${pad(hour)}:${pad(minute)}`);

interface CourtDay {
  readonly courtId: string;
  readonly date: string;
}

const courtDayArb: fc.Arbitrary<CourtDay> = fc.record({ courtId: courtIdArb, date: dateArb });

// Two independent court-days almost always differ in both parts, which would make the injectivity check trivial.
// Half the pairs therefore share the court ID or the date, and the court IDs are short with a hyphen-heavy alphabet,
// so near-collisions such as "a-1" vs "a-1-" or neighbouring dates come up often.
const shortCourtIdArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom("a", "1", "-"),
  minLength: 1,
  maxLength: 4,
});
const nearbyDateArb: fc.Arbitrary<string> = fc
  .integer({ min: 0, max: 40 })
  .map((offset: number): string => new Date(Date.UTC(2026, 11, 20 + offset)).toISOString().slice(0, 10));
const closeCourtDayArb: fc.Arbitrary<CourtDay> = fc.record({ courtId: shortCourtIdArb, date: nearbyDateArb });

const courtDayPairArb: fc.Arbitrary<[CourtDay, CourtDay]> = fc.oneof(
  fc.tuple(courtDayArb, courtDayArb),
  fc.tuple(closeCourtDayArb, closeCourtDayArb),
  fc
    .tuple(closeCourtDayArb, nearbyDateArb)
    .map(([a, date]: [CourtDay, string]): [CourtDay, CourtDay] => [a, { courtId: a.courtId, date }]),
  fc
    .tuple(closeCourtDayArb, shortCourtIdArb)
    .map(([a, courtId]: [CourtDay, string]): [CourtDay, CourtDay] => [a, { courtId, date: a.date }]),
);

function build({ courtId, date }: CourtDay): string {
  return courtDate(CourtId.of(courtId), LondonDate.parse(date));
}

describe("Property 2 / R7.2 / R7.3 key builders round trip", () => {
  it("parseCourtDate(courtDate(courtId, date)) returns the same court ID and date", async () => {
    await fc.assert(
      fc.property(courtDayArb, (day: CourtDay): void => {
        const parsed: { courtId: CourtId; date: LondonDate } = parseCourtDate(build(day));
        // Rebuilt as a plain object: fast-check 5's fc.record yields null-prototype objects, which toStrictEqual
        // treats as a different type.
        expect({ courtId: parsed.courtId.value, date: parsed.date.toString() }).toStrictEqual({
          courtId: day.courtId,
          date: day.date,
        });
      }),
      { numRuns: RUNS },
    );
  });

  it("two different court-days never produce the same courtDate", async () => {
    await fc.assert(
      fc.property(courtDayPairArb, ([a, b]: [CourtDay, CourtDay]): void => {
        const same: boolean = a.courtId === b.courtId && a.date === b.date;
        expect(build(a) === build(b)).toBe(same);
      }),
      { numRuns: RUNS },
    );
  });

  // primaryKey is the item key AP-01 and AP-02 address, so its partition part must be the same courtDate AP-01
  // queries for that court-day, and its sort part the slot's own start time.
  it("primaryKey of a slot is that court-day's courtDate plus the start time", async () => {
    await fc.assert(
      fc.property(courtDayArb, startTimeArb, (day: CourtDay, startTime: string): void => {
        const id: SlotId = SlotId.of(CourtId.of(day.courtId), LondonDate.parse(day.date), startTime);
        expect(primaryKey(id)).toStrictEqual({ courtDate: build(day), startTime });
      }),
      { numRuns: RUNS },
    );
  });
});

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
