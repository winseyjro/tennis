// Feature: 02-walking-skeleton, Property 1: Slot item round trip
// **Validates: Requirements 7.1, 7.2, 7.5**
//
// courtAvailabilityMapper.test.ts pins the DATA_MODEL.md §3.3 example and named edge values (0.29, 10.05, clock-change
// dates). This test covers the space between them: any valid CourtSlot and any write instant. The expected item
// attributes come from oracles that don't call the mapper's helpers: the key is a template string, `ttl` uses
// Date.UTC day arithmetic instead of LondonDate.plusDays, and `cost` parses the pence as a two-decimal literal
// instead of dividing.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { CourtAvailabilityItem } from "../../../../../src/adapters/dynamodb/court-availability/CourtAvailabilityItem";
import {
  toDomain,
  toItem,
  ttlFor,
} from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityMapper";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../../src/domain/slots/SlotId";

const RUNS = 100; // D20

const COURT_ID_CHARS: readonly string[] = [..."abcdefghijklmnopqrstuvwxyz0123456789-"];

const courtIdArb: fc.Arbitrary<CourtId> = fc
  .string({ unit: fc.constantFrom(...COURT_ID_CHARS), minLength: 1, maxLength: 64 })
  .map((value: string): CourtId => CourtId.of(value));

const dateArb: fc.Arbitrary<LondonDate> = fc
  .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2100-12-31T00:00:00Z"), noInvalidDate: true })
  .map((instant: Date): LondonDate => LondonDate.parse(instant.toISOString().slice(0, 10)));

const startTimeArb: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([hour, minute]: [number, number]): string => `${pad(hour)}:${pad(minute)}`);

// Better-shaped URLs (what S02 writes) and fast-check's general https URLs (with paths, queries, fragments and
// percent-encoding), since the item schema must accept every URL CourtSlot accepts or a stored slot couldn't be read.
const bookingUrlArb: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(
      fc.string({ unit: fc.constantFrom(...COURT_ID_CHARS), minLength: 1, maxLength: 30 }),
      fc.string({ unit: fc.constantFrom(...COURT_ID_CHARS), minLength: 1, maxLength: 30 }),
      dateArb,
    )
    .map(
      ([venue, activity, date]: [string, string, LondonDate]): string =>
        `https://bookings.better.org.uk/location/${venue}/${activity}/${date.toString()}/by-time`,
    ),
  fc.webUrl({ validSchemes: ["https"], withQueryParameters: true, withFragments: true }),
);

const slotArb: fc.Arbitrary<CourtSlot> = fc
  .record({
    courtId: courtIdArb,
    date: dateArb,
    startTime: startTimeArb,
    isOpen: fc.boolean(),
    spaces: fc.integer({ min: 0, max: 50 }),
    costPence: fc.integer({ min: 0, max: 100_000 }),
    bookingUrl: bookingUrlArb,
  })
  .map(
    (r): CourtSlot =>
      CourtSlot.create({
        id: SlotId.of(r.courtId, r.date, r.startTime),
        isOpen: r.isOpen,
        spaces: r.spaces,
        costPence: r.costPence,
        bookingUrl: r.bookingUrl,
      }),
  );

const instantArb: fc.Arbitrary<Date> = fc.date({
  min: new Date("2000-01-01T00:00:00Z"),
  max: new Date("2100-12-31T23:59:59.999Z"),
  noInvalidDate: true,
});

describe("Property 1 / R7.1 / R7.2 / R7.5 slot item round trip", () => {
  it("toItem writes exactly the §3.3 attributes with the expected values, and the item passes the schema", async () => {
    await fc.assert(
      fc.property(slotArb, instantArb, (slot: CourtSlot, at: Date): void => {
        const item: CourtAvailabilityItem = toItem(slot, at);
        const courtId: string = slot.id.courtId.value;
        const date: string = slot.id.date.toString();
        // toStrictEqual: exactly these ten attributes (R7.1), none extra and none undefined.
        expect(item).toStrictEqual({
          courtDate: `${courtId}#${date}`,
          startTime: slot.id.startTime,
          courtId,
          date,
          available: slot.isOpen,
          spaces: slot.spaces,
          cost: expectedPounds(slot.costPence),
          bookingUrl: slot.bookingUrl,
          ttl: expectedTtl(date),
          updatedAt: at.toISOString(),
        });
        expect(item.ttl).toBe(ttlFor(slot.id.date));
        // parse output equal to the input: the schema accepts the item without changing or stripping anything.
        expect(CourtAvailabilityItem.parse(item)).toStrictEqual(item);
      }),
      { numRuns: RUNS },
    );
  });

  it("toDomain(toItem(slot, at)) equals the original slot", async () => {
    await fc.assert(
      fc.property(slotArb, instantArb, (slot: CourtSlot, at: Date): void => {
        const back: CourtSlot = toDomain(toItem(slot, at));
        expect(back).toBeInstanceOf(CourtSlot);
        expect(back.id.equals(slot.id)).toBe(true);
        expect({
          id: back.id.toString(),
          isOpen: back.isOpen,
          spaces: back.spaces,
          costPence: back.costPence,
          bookingUrl: back.bookingUrl,
        }).toEqual({
          id: slot.id.toString(),
          isOpen: slot.isOpen,
          spaces: slot.spaces,
          costPence: slot.costPence,
          bookingUrl: slot.bookingUrl,
        });
      }),
      { numRuns: RUNS },
    );
  });
});

/** Pounds as the double nearest the two-decimal literal, e.g. 1005 → 10.05 (D12). */
function expectedPounds(pence: number): number {
  return Number(`${Math.floor(pence / 100)}.${pad(pence % 100)}`);
}

/** Epoch seconds of UTC midnight at the start of `date` + 7 days. Date.UTC rolls day overflow into the next month. */
function expectedTtl(date: string): number {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day + 7) / 1000;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
