// Feature: 03-domain-model, Property 8: Change detection writes the changes and closes exactly the vanished open slots
// **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.7**
//
// SlotChangeDetector.test.ts pins the named toClose cases, and S02's SlotChangeDetector.property.test.ts keeps checking
// toWrite on its own. This file checks both lists together over any mix of stored-only, fetched-only and both-sides
// slots for one court-day, with every combination of open and closed on each side. The oracles search the lists
// linearly by start time and read the raw fields, so they share neither the detector's Map/Set nor
// CourtSlot.hasSameStateAs. A further property covers R10.5 (repeated stored IDs throw), which the named cases only
// check for two fixed lists.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import type { CourtId } from "../../../../src/domain/courts/CourtId";
import type { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotChangeDetector } from "../../../../src/domain/slots/SlotChangeDetector";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { courtIdArb, londonDateArb, startTimeArb } from "../arbitraries";

const RUNS = 100;

interface SlotState {
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
}

// Where one start time appears. "both" gets a sub-choice that copies the stored state about half the time, because
// independent random states would almost never be equal and the "unchanged" branch would go untested.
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
  readonly courtId: CourtId;
  readonly date: LondonDate;
  readonly stored: readonly CourtSlot[];
  readonly fetched: readonly CourtSlot[];
}

// Small ranges, so equal spaces and cost on both sides come up without the sameState branch too.
const stateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.boolean(),
  spaces: fc.integer({ min: 0, max: 3 }),
  costPence: fc.constantFrom(0, 500, 1285),
});

// bookingUrl varies independently of state, because a URL-only difference must cause neither a write nor a close.
const urlArb: fc.Arbitrary<string> = fc
  .constantFrom("a", "b", "")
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

// One court-day with unique start times, so neither list repeats a SlotId (the detector's precondition).
const courtDayArb: fc.Arbitrary<CourtDay> = fc
  .tuple(
    courtIdArb,
    londonDateArb,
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
    return { courtId, date, stored, fetched };
  });

const detector: SlotChangeDetector = new SlotChangeDetector();

describe("Property 8 / R10.1–R10.4, R10.7 change detection writes the changes and closes exactly the vanished open slots", () => {
  it("R10.1 toWrite is the S02 rule: fetched slots that are new or changed, as the fetched instances, in fetched order", async () => {
    await fc.assert(
      fc.property(courtDayArb, ({ stored, fetched }: CourtDay): void => {
        const { toWrite } = detector.diff(stored, fetched);
        // Indices into `fetched` cover identity, no repeats and order in one assertion.
        expect(toWrite.map((slot: CourtSlot): number => fetched.indexOf(slot))).toEqual(
          expectedWriteIndices(stored, fetched),
        );
      }),
      { numRuns: RUNS },
    );
  });

  it("R10.2/R10.3 toClose is the stored open slots not fetched, as the stored instances, in stored order", async () => {
    await fc.assert(
      fc.property(courtDayArb, ({ stored, fetched }: CourtDay): void => {
        const { toClose } = detector.diff(stored, fetched);
        // Indices into `stored`: S05 closes the stored instances, so identity matters, not just equal values.
        expect(toClose.map((slot: CourtSlot): number => stored.indexOf(slot))).toEqual(
          expectedCloseIndices(stored, fetched),
        );
      }),
      { numRuns: RUNS },
    );
  });

  it("R10.4 no SlotId is in both toWrite and toClose", async () => {
    await fc.assert(
      fc.property(courtDayArb, ({ stored, fetched }: CourtDay): void => {
        const { toWrite, toClose } = detector.diff(stored, fetched);
        const written: string[] = toWrite.map((slot: CourtSlot): string => slot.id.startTime);
        const closed: string[] = toClose.map((slot: CourtSlot): string => slot.id.startTime);
        expect(closed.filter((startTime: string): boolean => written.includes(startTime))).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("R10.7 applying toWrite and toClose, then diffing again with the same fetched slots, gives two empty lists", async () => {
    await fc.assert(
      fc.property(courtDayArb, ({ stored, fetched }: CourtDay): void => {
        const { toWrite, toClose } = detector.diff(stored, fetched);
        const again = detector.diff(applyDiff(stored, toWrite, toClose), fetched);
        expect(again.toWrite).toEqual([]);
        expect(again.toClose).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Property 8 / R10.5 a repeated stored SlotId is rejected", () => {
  it("throws a ValidationError naming the SlotId, wherever the repeat sits and whatever its state", async () => {
    await fc.assert(
      fc.property(
        courtDayArb.filter((day: CourtDay): boolean => day.stored.length > 0),
        fc.nat(),
        fc.nat(),
        stateArb,
        ({ stored, fetched }: CourtDay, pick: number, position: number, state: SlotState): void => {
          const original: CourtSlot = stored[pick % stored.length] as CourtSlot;
          // A second state for the same slot, as a repository bug would return it.
          const repeat: CourtSlot = CourtSlot.create({
            id: SlotId.of(original.id.courtId, original.id.date, original.id.startTime),
            ...state,
            bookingUrl: original.bookingUrl,
          });
          const at: number = position % (stored.length + 1);
          const withRepeat: CourtSlot[] = [...stored.slice(0, at), repeat, ...stored.slice(at)];

          let thrown: unknown;
          try {
            detector.diff(withRepeat, fetched);
          } catch (error: unknown) {
            thrown = error;
          }
          expect(thrown).toBeInstanceOf(ValidationError);
          expect((thrown as ValidationError).message).toContain(original.id.toString());
        },
      ),
      { numRuns: RUNS },
    );
  });
});

/** Oracle for toWrite: indices of fetched slots that are new, or whose isOpen, spaces or costPence differ from the
 *  stored slot with the same start time. All slots are one court-day, so the start time identifies the slot. */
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

/** Oracle for toClose: indices of stored slots that are open and have no fetched slot with the same start time. */
function expectedCloseIndices(stored: readonly CourtSlot[], fetched: readonly CourtSlot[]): number[] {
  const indices: number[] = [];
  stored.forEach((slot: CourtSlot, index: number): void => {
    const stillListed: boolean = fetched.some((f: CourtSlot): boolean => f.id.startTime === slot.id.startTime);
    if (slot.isOpen && !stillListed) {
      indices.push(index);
    }
  });
  return indices;
}

/** What AP-02 then AP-03 would leave stored: each written slot replaces the stored slot with its start time (or is
 *  added), and each slot to close is replaced by its close()d copy in place. */
function applyDiff(
  stored: readonly CourtSlot[],
  toWrite: readonly CourtSlot[],
  toClose: readonly CourtSlot[],
): CourtSlot[] {
  const sameSlot = (a: CourtSlot, b: CourtSlot): boolean => a.id.startTime === b.id.startTime;
  const kept: CourtSlot[] = stored
    .filter((s: CourtSlot): boolean => !toWrite.some((w: CourtSlot): boolean => sameSlot(w, s)))
    .map((s: CourtSlot): CourtSlot => (toClose.some((c: CourtSlot): boolean => sameSlot(c, s)) ? s.close() : s));
  return [...kept, ...toWrite];
}
