// Feature: 02-walking-skeleton, Property 4: Change detection writes exactly the new or changed slots
// **Validates: Requirements 6.4**
//
// SlotChangeDetector.test.ts pins the named cases (new, unchanged, changed spaces, changed cost, reopened, duplicate).
// This test covers the space in between: any mix of stored-only, fetched-only and both-sides slots for one court-day,
// in any fetched order. The expected toWrite comes from an oracle that searches the stored list linearly and compares
// the three state fields directly, so it shares neither the detector's Map nor CourtSlot.hasSameStateAs.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { CourtId } from "../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotChangeDetector } from "../../../../src/domain/slots/SlotChangeDetector";
import { SlotId } from "../../../../src/domain/slots/SlotId";

const RUNS = 100; // D20

interface SlotState {
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
}

// Where one start time appears. "both" is the interesting case, so it gets a sub-choice below that copies the stored
// state about half the time; independent random states would almost never be equal.
type Side = "stored" | "fetched" | "both";

interface Entry {
  readonly startTime: string;
  readonly side: Side;
  readonly storedState: SlotState;
  readonly fetchedState: SlotState;
  readonly sameState: boolean;
  readonly storedUrl: string;
  readonly fetchedUrl: string;
  /** Sort key for the fetched list, so fetched order is independent of stored order. */
  readonly fetchedOrder: number;
}

interface CourtDay {
  readonly stored: readonly CourtSlot[];
  readonly fetched: readonly CourtSlot[];
}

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

const stateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.boolean(),
  spaces: fc.integer({ min: 0, max: 50 }),
  costPence: fc.integer({ min: 0, max: 100_000 }),
});

// bookingUrl varies independently of state, because a URL-only difference must not cause a write.
const urlArb: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(...COURT_ID_CHARS), maxLength: 20 })
  .map((path: string): string => `https://bookings.example.org/${path}`);

const entryArb: fc.Arbitrary<Entry> = fc.record({
  startTime: startTimeArb,
  side: fc.constantFrom<Side>("stored", "fetched", "both"),
  storedState: stateArb,
  fetchedState: stateArb,
  sameState: fc.boolean(),
  storedUrl: urlArb,
  fetchedUrl: urlArb,
  fetchedOrder: fc.nat(),
});

// One court-day: unique start times (a court-day can't hold two slots with one SlotId), so stored and fetched each
// have unique IDs, as the detector requires of `fetched` and the table guarantees for `stored`.
const courtDayArb: fc.Arbitrary<CourtDay> = fc
  .tuple(
    courtIdArb,
    dateArb,
    fc.uniqueArray(entryArb, { selector: (entry: Entry): string => entry.startTime, maxLength: 12 }),
  )
  .map(([courtId, date, entries]: [CourtId, LondonDate, Entry[]]): CourtDay => {
    const slot = (entry: Entry, state: SlotState, bookingUrl: string): CourtSlot =>
      CourtSlot.create({ id: SlotId.of(courtId, date, entry.startTime), ...state, bookingUrl });
    const stored: CourtSlot[] = entries
      .filter((entry: Entry): boolean => entry.side !== "fetched")
      .map((entry: Entry): CourtSlot => slot(entry, entry.storedState, entry.storedUrl));
    const fetched: CourtSlot[] = entries
      .filter((entry: Entry): boolean => entry.side !== "stored")
      .sort((a: Entry, b: Entry): number => a.fetchedOrder - b.fetchedOrder)
      .map((entry: Entry): CourtSlot => {
        const state: SlotState = entry.side === "both" && entry.sameState ? entry.storedState : entry.fetchedState;
        return slot(entry, state, entry.fetchedUrl);
      });
    return { stored, fetched };
  });

const detector: SlotChangeDetector = new SlotChangeDetector();

describe("Property 4 / R6.4 / AP-02 change detection writes exactly the new or changed slots", () => {
  it("toWrite is exactly the fetched slots with no stored match or a different state, each once, in fetched order", async () => {
    await fc.assert(
      fc.property(courtDayArb, ({ stored, fetched }: CourtDay): void => {
        const toWrite: readonly CourtSlot[] = detector.diff(stored, fetched).toWrite;
        // Compared as indices into `fetched`, so the check covers identity (the fetched instance is returned), no
        // repeats and order in one assertion.
        expect(toWrite.map((slot: CourtSlot): number => fetched.indexOf(slot))).toEqual(
          expectedWriteIndices(stored, fetched),
        );
      }),
      { numRuns: RUNS },
    );
  });

  it("applying the writes and diffing again with the same fetched slots writes nothing", async () => {
    await fc.assert(
      fc.property(courtDayArb, ({ stored, fetched }: CourtDay): void => {
        const toWrite: readonly CourtSlot[] = detector.diff(stored, fetched).toWrite;
        expect(detector.diff(applyWrites(stored, toWrite), fetched).toWrite).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("diff(x, x) writes nothing", async () => {
    await fc.assert(
      fc.property(courtDayArb, ({ fetched }: CourtDay): void => {
        expect(detector.diff(fetched, fetched).toWrite).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});

/** The oracle: indices of fetched slots that are new or whose isOpen, spaces or costPence differ from the stored slot
 *  with the same start time. All slots are one court-day, so the start time identifies the slot. */
function expectedWriteIndices(stored: readonly CourtSlot[], fetched: readonly CourtSlot[]): number[] {
  const indices: number[] = [];
  fetched.forEach((slot: CourtSlot, index: number): void => {
    const before: CourtSlot | undefined = stored.find((s: CourtSlot): boolean => s.id.startTime === slot.id.startTime);
    const changed: boolean =
      before === undefined ||
      before.isOpen !== slot.isOpen ||
      before.spaces !== slot.spaces ||
      before.costPence !== slot.costPence;
    if (changed) {
      indices.push(index);
    }
  });
  return indices;
}

/** What AP-02 would leave stored: each written slot replaces the stored slot with its start time, or is added. */
function applyWrites(stored: readonly CourtSlot[], toWrite: readonly CourtSlot[]): CourtSlot[] {
  const kept: CourtSlot[] = stored.filter(
    (s: CourtSlot): boolean => !toWrite.some((w: CourtSlot): boolean => w.id.startTime === s.id.startTime),
  );
  return [...kept, ...toWrite];
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
