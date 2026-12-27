// Feature: 02-walking-skeleton, Property 5: A check covers the London week and leaves the repository matching the provider
// **Validates: Requirements 6.2, 6.3, 6.5, 6.9**
//
// CheckCourtAvailability.test.ts pins named cases on one fixed week. This test runs the use case with the fakes for
// any clock instant (steered towards clock changes and London midnight) and any mix, per date, of new slots, slots
// stored with the same state, slots stored with another state and stored slots the provider no longer returns.
// The oracles share no logic with the code under test: the week comes from a separately built Intl formatter plus
// Date.UTC day steps, and the expected saves come from a linear search of the seeded slots comparing isOpen, spaces
// and costPence directly, without SlotChangeDetector or CourtSlot.hasSameStateAs.
//
// S05 changes (05-court-polling R13.9, journal order and result fields): the dates now run in parallel, so the journal
// is checked per date (fetch, then read, then that date's saves and closes) and the dates may interleave. The closes
// themselves are S05 Property 2's job; here they only have to come after their date's read, and the result's
// slotsClosed must equal the closes the fake recorded as true.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import type { BookingProvider } from "../../../../src/application/ports/BookingProvider";
import type { BookingProviders } from "../../../../src/application/ports/BookingProviders";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { FakeBookingProvider, type FetchCall } from "../../../fakes/FakeBookingProvider";
import { FixedClock } from "../../../fakes/FixedClock";
import { type ClosedSlot, InMemorySlotRepository, type SavedSlot } from "../../../fakes/InMemorySlotRepository";
import { testCourt } from "../courts";

const RUNS = 100; // D20
const DAYS = 7;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

const COURT: Court = testCourt("highbury-tennis");
// A second catalogue court whose stored slots share the checked court's dates and start times, so reading or writing
// the wrong court-day would show up as unexpected saves or a wrong final state.
const OTHER: Court = testCourt("other-court");

interface SlotState {
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
}

// How one start time on one date is set up before the check. "same" and "other" are both stored and fetched; "other"
// draws the stored state independently from small ranges, so it is sometimes equal by chance, and the oracle (not
// the label) decides whether a save is expected.
type Kind = "new" | "same" | "other" | "storedOnly";

interface Entry {
  readonly startTime: string;
  readonly kind: Kind;
  readonly fetchedState: SlotState;
  readonly storedState: SlotState;
  /** Stored bookingUrl differs from the fetched one when true; a URL-only difference must not cause a save. */
  readonly storedUrlDiffers: boolean;
}

interface DaySetup {
  readonly entries: readonly Entry[];
  /** Seed the other court with the same start times on this date. */
  readonly seedOtherCourt: boolean;
}

interface Scenario {
  readonly now: Date;
  readonly days: readonly DaySetup[];
}

// ---------------------------------------------------------------------------------------------------------- oracles

const londonIsoDate: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The 7 London dates starting at the London date of `now`, stepped on UTC calendar days (no 23- or 25-hour days). */
function expectedWeek(now: Date): string[] {
  const [year, month, day] = londonIsoDate.format(now).split("-").map(Number) as [number, number, number];
  const first: number = Date.UTC(year, month - 1, day);
  return Array.from({ length: DAYS }, (_: unknown, i: number): string =>
    new Date(first + i * DAY_MS).toISOString().slice(0, 10),
  );
}

function sameState(a: SlotState, b: SlotState): boolean {
  return a.isOpen === b.isOpen && a.spaces === b.spaces && a.costPence === b.costPence;
}

// ------------------------------------------------------------------------------------------------------- generators

/** UK clocks change at 01:00 UTC on the last Sunday of March and of October. */
function clockChange(year: number, month: 2 | 9): number {
  const lastOfMonth: Date = new Date(Date.UTC(year, month, 31, 1));
  return lastOfMonth.getTime() - lastOfMonth.getUTCDay() * DAY_MS;
}

// Two thirds of the instants are steered to where the London week is easy to get wrong: up to 7 days before a clock
// change (so the week crosses it) to 1 day after, and within 2 hours of midnight UTC (the BST London date is a day
// ahead of the UTC date from 23:00 UTC).
const instantArb: fc.Arbitrary<Date> = fc.oneof(
  fc.date({
    min: new Date(Date.UTC(MIN_YEAR, 0, 1)),
    max: new Date(Date.UTC(MAX_YEAR, 11, 24)),
    noInvalidDate: true,
  }),
  fc
    .record({
      year: fc.integer({ min: MIN_YEAR, max: MAX_YEAR - 1 }),
      month: fc.constantFrom<2 | 9>(2, 9),
      offsetMs: fc.integer({ min: -7 * DAY_MS, max: DAY_MS }),
    })
    .map(({ year, month, offsetMs }): Date => new Date(clockChange(year, month) + offsetMs)),
  fc
    .record({
      day: fc.integer({ min: Date.UTC(MIN_YEAR, 0, 2) / DAY_MS, max: Date.UTC(MAX_YEAR, 11, 24) / DAY_MS }),
      offsetMs: fc.integer({ min: -2 * HOUR_MS, max: 2 * HOUR_MS }),
    })
    .map(({ day, offsetMs }): Date => new Date(day * DAY_MS + offsetMs)),
);

const startTimeArb: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([hour, minute]: [number, number]): string => `${pad(hour)}:${pad(minute)}`);

// The provider port returns open slots only (BookingProvider), so fetched states are always open.
const fetchedStateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.constant(true),
  spaces: fc.integer({ min: 1, max: 3 }),
  costPence: fc.constantFrom(0, 1285, 1500),
});

// Same small ranges as the fetched state, plus closed slots, so an independent draw equals the fetched state often.
const storedStateArb: fc.Arbitrary<SlotState> = fc.oneof(
  fetchedStateArb,
  fc.record({ isOpen: fc.constant(false), spaces: fc.constant(0), costPence: fc.constantFrom(1285, 1500) }),
);

const entryArb: fc.Arbitrary<Entry> = fc.record({
  startTime: startTimeArb,
  kind: fc.constantFrom<Kind>("new", "same", "other", "storedOnly"),
  fetchedState: fetchedStateArb,
  storedState: storedStateArb,
  storedUrlDiffers: fc.boolean(),
});

// Unique start times per date: a court-day holds one slot per SlotId, and the detector rejects repeated fetched IDs.
const daySetupArb: fc.Arbitrary<DaySetup> = fc.record({
  entries: fc.uniqueArray(entryArb, { selector: (entry: Entry): string => entry.startTime, maxLength: 6 }),
  seedOtherCourt: fc.boolean(),
});

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  now: instantArb,
  days: fc.array(daySetupArb, { minLength: DAYS, maxLength: DAYS }),
});

// ------------------------------------------------------------------------------------------------------------ setup

function slot(court: Court, date: string, startTime: string, state: SlotState, urlSuffix: string = ""): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(court.id, LondonDate.parse(date), startTime),
    ...state,
    bookingUrl: `https://bookings.example.org/${court.id.value}/${date}${urlSuffix}`,
  });
}

interface Materialised {
  readonly week: readonly string[];
  readonly initial: readonly CourtSlot[];
  /** Fetched slots per date, in the order the provider returns them. */
  readonly fetched: ReadonlyMap<string, readonly CourtSlot[]>;
}

/** Turns per-day-offset setups into dated slots, using the oracle's week so they land on the dates the check reads. */
function materialise(scenario: Scenario): Materialised {
  const week: string[] = expectedWeek(scenario.now);
  const initial: CourtSlot[] = [];
  const fetched: Map<string, CourtSlot[]> = new Map<string, CourtSlot[]>();
  week.forEach((date: string, i: number): void => {
    const setup: DaySetup = scenario.days[i] as DaySetup;
    const dayFetched: CourtSlot[] = [];
    for (const entry of setup.entries) {
      if (entry.kind !== "storedOnly") {
        dayFetched.push(slot(COURT, date, entry.startTime, entry.fetchedState));
      }
      if (entry.kind !== "new") {
        const stored: SlotState = entry.kind === "same" ? entry.fetchedState : entry.storedState;
        initial.push(slot(COURT, date, entry.startTime, stored, entry.storedUrlDiffers ? "?old" : ""));
      }
      if (setup.seedOtherCourt) {
        initial.push(slot(OTHER, date, entry.startTime, entry.storedState));
      }
    }
    fetched.set(date, dayFetched);
  });
  return { week, initial, fetched };
}

/** The oracle for saves on one date: fetched slots with no seeded slot of the same court and start time, or whose
 *  state differs from it. Returned as SlotId strings, sorted, because the writes for one date run in parallel. */
function expectedSaves(date: string, fetched: readonly CourtSlot[], initial: readonly CourtSlot[]): string[] {
  return fetched
    .filter((f: CourtSlot): boolean => {
      const before: CourtSlot | undefined = initial.find(
        (s: CourtSlot): boolean =>
          s.id.courtId.value === COURT.id.value && s.id.date.toString() === date && s.id.startTime === f.id.startTime,
      );
      return before === undefined || !sameState(before, f);
    })
    .map((f: CourtSlot): string => f.id.toString())
    .sort();
}

/** The court-day a journal line is about, as "<courtId> <date>": fetch and list lines name it, save and close lines
 *  hold a "<courtId>#<date>#<startTime>" slot ID. */
function courtDayOf(line: string): string {
  const [verb, subject, date] = line.split(" ") as [string, string, string | undefined];
  if (verb === "fetch" || verb === "list") {
    return `${subject} ${date ?? ""}`;
  }
  const [courtId, slotDate] = subject.split("#") as [string, string];
  return `${courtId} ${slotDate}`;
}

/**
 * Splits the journal by court-day, keeping call order within each, then sorts every line after the first two of each
 * court-day: the dates run in parallel and the saves and closes of one date go out together, so only the fetch and
 * the read have a fixed order.
 */
function journalByCourtDay(journal: readonly string[]): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  for (const line of journal) {
    const key: string = courtDayOf(line);
    (groups[key] ??= []).push(line);
  }
  for (const [key, lines] of Object.entries(groups)) {
    groups[key] = [...lines.slice(0, 2), ...lines.slice(2).sort()];
  }
  return groups;
}

// ------------------------------------------------------------------------------------------------------------- test

describe("Property 5 / R6.2, R6.3, R6.5, R6.9 a check covers the London week and matches the provider", () => {
  it("fetches each London date once in order, reads before writing, saves only new or changed slots", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario: Scenario): Promise<void> => {
        const { week, initial, fetched } = materialise(scenario);
        const journal: string[] = [];
        const provider: FakeBookingProvider = new FakeBookingProvider({ journal });
        for (const [date, slots] of fetched) {
          provider.respond(date, slots);
        }
        const repository: InMemorySlotRepository = new InMemorySlotRepository({ journal, initial });
        const providers: BookingProviders = { forCourt: (): BookingProvider => provider };
        const useCase: CheckCourtAvailability = new CheckCourtAvailability(
          new CourtCatalogue([COURT, OTHER]),
          providers,
          repository,
          new FixedClock(scenario.now),
        );

        const result: CheckCourtAvailabilityResult = await useCase.execute(CourtId.of(COURT.id.value));

        // R6.2: one fetch per London date, in order, each for the catalogue court.
        expect(provider.calls.map((call: FetchCall): string => call.date.toString())).toEqual(week);
        provider.calls.forEach((call: FetchCall): void => expect(call.court).toBe(COURT));

        // R6.3, R6.5 (S05 R3.2, R4.1, R4.2): per date, fetch then AP-01 read then exactly the expected AP-02 saves and
        // the AP-03 closes the fake recorded for that date, with the dates in any interleaving. No line names another
        // court-day.
        const expectedJournal: Record<string, string[]> = {};
        for (const date of week) {
          const saves: string[] = expectedSaves(date, fetched.get(date) ?? [], initial).map(
            (id: string): string => `save ${id}`,
          );
          const closes: string[] = repository.closes
            .filter((c: ClosedSlot): boolean => c.slotId.toString().startsWith(`${COURT.id.value}#${date}#`))
            .map((c: ClosedSlot): string => `close ${c.slotId.toString()}`);
          expectedJournal[`${COURT.id.value} ${date}`] = [
            `fetch ${COURT.id.value} ${date}`,
            `list ${COURT.id.value} ${date}`,
            ...[...saves, ...closes].sort(),
          ];
        }
        expect(journalByCourtDay(journal)).toEqual(expectedJournal);
        // R6.5: every save uses clock.now() as the write time.
        repository.saves.forEach((saved: SavedSlot): void => expect(saved.at.getTime()).toBe(scenario.now.getTime()));

        // Every fetched slot is now stored with the fetched state.
        for (const date of week) {
          const stored: readonly CourtSlot[] = await repository.listForCourtDay(COURT.id, LondonDate.parse(date));
          for (const f of fetched.get(date) ?? []) {
            const match: CourtSlot | undefined = stored.find(
              (s: CourtSlot): boolean => s.id.startTime === f.id.startTime,
            );
            expect(match === undefined ? undefined : sameState(match, f)).toBe(true);
          }
        }

        // R6.9 (S05 R7.1): the result names the court, the week and the counts; slotsClosed counts only the closes
        // that changed a stored slot.
        const totalFetched: number = [...fetched.values()].reduce(
          (n: number, s: readonly CourtSlot[]): number => n + s.length,
          0,
        );
        expect(result).toEqual({
          courtId: COURT.id.value,
          dates: week,
          slotsFetched: totalFetched,
          slotsWritten: repository.saves.length,
          slotsClosed: repository.closes.filter((c: ClosedSlot): boolean => c.closed).length,
        });
      }),
      { numRuns: RUNS },
    );
  });
});

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
