// S05 (05-court-polling) property tests for CheckCourtAvailability: parallel dates, AP-03 and per-date failures.
// Each property is one test below, tagged with its own Feature comment. The helpers at the top are shared by all of
// them; generators and oracles used by one property only sit next to its test.
//
// The oracles share no logic with the code under test: the week comes from a separately built Intl formatter plus
// Date.UTC day steps (not LondonDate), and the expected calls are plain loops over the generated data (not
// SlotChangeDetector or CourtSlot.hasSameStateAs).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import type { BookingProvider } from "../../../../src/application/ports/BookingProvider";
import type { BookingProviders } from "../../../../src/application/ports/BookingProviders";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
  CourtCheckError,
  type FailedDate,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { FakeBookingProvider, type FetchCall } from "../../../fakes/FakeBookingProvider";
import { FixedClock } from "../../../fakes/FixedClock";
import {
  type ClosedSlot,
  InMemorySlotRepository,
  type InMemorySlotRepositoryOptions,
  type SavedSlot,
} from "../../../fakes/InMemorySlotRepository";
import { testCourt } from "../courts";

// ===================================================================================================== shared helpers

const RUNS = 100;
const DAYS = 7;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

const COURT: Court = testCourt("highbury-tennis");
// A second catalogue court, so a check that picked the wrong catalogue entry, or touched another court's court-days,
// shows up in the calls.
const OTHER: Court = testCourt("other-court");

interface SlotState {
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
}

// -------------------------------------------------------------------------------------------------- week oracle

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

// ---------------------------------------------------------------------------------------------------- instants

/** UK clocks change at 01:00 UTC on the last Sunday of March and of October. */
function clockChange(year: number, month: 2 | 9): number {
  const lastOfMonth: Date = new Date(Date.UTC(year, month, 31, 1));
  return lastOfMonth.getTime() - lastOfMonth.getUTCDay() * DAY_MS;
}

// The S02 Property 5 generator (CheckCourtAvailability.property.test.ts), copied because that file doesn't export it
// and importing a test file would also register its tests. Two thirds of the instants are steered to where the London
// week is easy to get wrong: up to 7 days before a clock change (so the week crosses it) to 1 day after, and within
// 2 hours of midnight UTC (the BST London date is a day ahead of the UTC date from 23:00 UTC).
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

// -------------------------------------------------------------------------------------------------------- setup

/** `urlSuffix` gives a stored slot a bookingUrl other than the fetched one, which isn't state and mustn't cause a save. */
function slot(court: Court, date: string, startTime: string, state: SlotState, urlSuffix: string = ""): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(court.id, LondonDate.parse(date), startTime),
    ...state,
    bookingUrl: `https://bookings.example.org/${court.id.value}/${date}${urlSuffix}`,
  });
}

interface Harness {
  readonly journal: string[];
  readonly provider: FakeBookingProvider;
  readonly repository: InMemorySlotRepository;
  readonly useCase: CheckCourtAvailability;
}

interface HarnessOptions {
  readonly now: Date;
  readonly initial?: readonly CourtSlot[];
  readonly fetched?: ReadonlyMap<string, readonly CourtSlot[]>;
  /** Fetches stay pending until the test releases them (D21). */
  readonly hold?: boolean;
}

/** The use case on the fakes, with the provider and the repository writing to one journal. */
function harness(options: HarnessOptions): Harness {
  const journal: string[] = [];
  const provider: FakeBookingProvider = new FakeBookingProvider({ journal, hold: options.hold ?? false });
  for (const [date, slots] of options.fetched ?? new Map<string, readonly CourtSlot[]>()) {
    provider.respond(date, slots);
  }
  const repository: InMemorySlotRepository = new InMemorySlotRepository({ journal, initial: options.initial ?? [] });
  const providers: BookingProviders = { forCourt: (): BookingProvider => provider };
  const useCase: CheckCourtAvailability = new CheckCourtAvailability(
    new CourtCatalogue([COURT, OTHER]),
    providers,
    repository,
    new FixedClock(options.now),
  );
  return { journal, provider, repository, useCase };
}

/** Lets every pending promise continuation run, so a released date gets as far as it can before the next step. */
function flush(): Promise<void> {
  return new Promise<void>((resolve: () => void) => setImmediate(resolve));
}

// ========================================================================================================= Property 1

// Feature: 05-court-polling, Property 1: All fetches start together and each date keeps its order
// **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
//
// Every date has one new fetched slot (a save) and one stored open slot the provider no longer returns (a close), so
// each date's AP-01 read has AP-02 and AP-03 calls to precede. The test writes a "release" line to the journal just
// before it releases a date, so "read after the fetch completed" (R3.2) is checked against the release, not against
// the fetch call. Release orders are a shuffled subarray of the 7 date indices, released one at a time with a flush
// in between, then releaseAll() for the rest, so dates complete in any order and some complete together.

const NEW_START = "10:00";
const VANISHED_START = "11:00";
const OPEN: SlotState = { isOpen: true, spaces: 1, costPence: 1285 };

interface SchedulingScenario {
  readonly now: Date;
  /** Indices into the week of the dates released one at a time, in this order, before releaseAll(). */
  readonly releaseOrder: readonly number[];
}

const schedulingScenarioArb: fc.Arbitrary<SchedulingScenario> = fc.record({
  now: instantArb,
  releaseOrder: fc.shuffledSubarray([0, 1, 2, 3, 4, 5, 6]),
});

describe("Property 1 / R3.1–R3.4 all fetches start together and each date keeps its order", () => {
  it("starts one fetch per London date for the catalogue court before any completes, reads each date after its fetch and before its writes, and returns the dates in order", async () => {
    await fc.assert(
      fc.asyncProperty(schedulingScenarioArb, async (scenario: SchedulingScenario): Promise<void> => {
        const week: string[] = expectedWeek(scenario.now);
        const fetched: Map<string, readonly CourtSlot[]> = new Map<string, readonly CourtSlot[]>();
        const initial: CourtSlot[] = [];
        for (const date of week) {
          fetched.set(date, [slot(COURT, date, NEW_START, OPEN)]);
          initial.push(slot(COURT, date, VANISHED_START, OPEN));
        }
        const { journal, provider, useCase } = harness({ now: scenario.now, initial, fetched, hold: true });

        const running: Promise<CheckCourtAvailabilityResult> = useCase.execute(CourtId.of(COURT.id.value));
        await flush();

        // R3.1, R3.3: with nothing released, exactly one fetch per oracle date is in flight, each for the catalogue
        // court, and no date has gone further.
        expect(provider.calls.map((call: FetchCall): string => call.date.toString()).sort()).toEqual(week);
        provider.calls.forEach((call: FetchCall): void => expect(call.court).toBe(COURT));
        expect([...journal].sort()).toEqual(week.map((date: string): string => `fetch ${COURT.id.value} ${date}`));

        for (const index of scenario.releaseOrder) {
          const date: string = week[index] as string;
          journal.push(`release ${COURT.id.value} ${date}`);
          provider.release(date);
          await flush();
        }
        const released: ReadonlySet<number> = new Set<number>(scenario.releaseOrder);
        week.forEach((date: string, index: number): void => {
          if (!released.has(index)) {
            journal.push(`release ${COURT.id.value} ${date}`);
          }
        });
        provider.releaseAll();

        const result: CheckCourtAvailabilityResult = await running;

        // Still one fetch per date: no date was fetched again after its release.
        expect(provider.calls).toHaveLength(DAYS);

        // R3.2: per date, the fetch, then its release, then the AP-01 read, then that date's AP-02 and AP-03 calls
        // (which go out together, so their order between themselves is free).
        for (const date of week) {
          const lines: string[] = journal.filter((line: string): boolean => line.includes(date));
          expect([...lines.slice(0, 3), ...lines.slice(3).sort()]).toEqual([
            `fetch ${COURT.id.value} ${date}`,
            `release ${COURT.id.value} ${date}`,
            `list ${COURT.id.value} ${date}`,
            `close ${COURT.id.value}#${date}#${VANISHED_START}`,
            `save ${COURT.id.value}#${date}#${NEW_START}`,
          ]);
        }

        // R3.4: the dates come back in date order whatever order the fetches completed in.
        expect(result.courtId).toBe(COURT.id.value);
        expect(result.dates).toEqual(week);
      }),
      { numRuns: RUNS },
    );
  });
});

// ============================================================================================ repository scenarios

// The scenario generator of Property 2, hoisted out of its section because Property 3 runs the same scenarios twice.
// A scenario says, per Check_Date and start time, what is stored for the checked court and what the provider returns,
// plus the other court's stored slots at the same dates and start times and the checked court's stored slots on dates
// outside the week. Start times are unique per date, so the provider never repeats a SlotId (R5.5's precondition).

/** One start time of one Check_Date: its stored state and its fetched state, null where there is no slot. */
type EntryKind = "new" | "same" | "otherState" | "storedOnly" | "storedClosed";

interface EntrySlots {
  readonly kind: EntryKind;
  readonly stored: SlotState | null;
  readonly fetched: SlotState | null;
}

interface WeekEntry {
  readonly startTime: string;
  readonly slots: EntrySlots;
  /** The stored bookingUrl differs from the fetched one. */
  readonly storedUrlDiffers: boolean;
  /** The other court's stored slot at the same date and start time, if any. */
  readonly otherCourt: SlotState | null;
}

/** A stored slot of the checked court on a date outside the week, which the check must leave alone. */
interface OutsideEntry {
  /** Days from the first Check_Date: -3 to -1 before the week, 7 to 9 after it. */
  readonly dayOffset: number;
  readonly startTime: string;
  readonly state: SlotState;
}

interface RepositoryScenario {
  readonly now: Date;
  /** One list per Check_Date, in date order. */
  readonly days: readonly (readonly WeekEntry[])[];
  readonly outside: readonly OutsideEntry[];
}

const OUTSIDE_OFFSETS: readonly number[] = [-3, -2, -1, 7, 8, 9];

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

const startTimeArb: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([hour, minute]: [number, number]): string => `${pad(hour)}:${pad(minute)}`);

// The provider port returns open slots only (BookingProvider), so fetched states are always open. The ranges are small
// so that independently drawn states are often equal.
const openStateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.constant(true),
  spaces: fc.integer({ min: 1, max: 3 }),
  costPence: fc.constantFrom(0, 1285, 1500),
});
const closedStateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.constant(false),
  spaces: fc.constantFrom(0, 1),
  costPence: fc.constantFrom(1285, 1500),
});
const storedStateArb: fc.Arbitrary<SlotState> = fc.oneof(openStateArb, closedStateArb);

function sameState(a: SlotState, b: SlotState): boolean {
  return a.isOpen === b.isOpen && a.spaces === b.spaces && a.costPence === b.costPence;
}

const entrySlotsArb: fc.Arbitrary<EntrySlots> = fc.oneof(
  openStateArb.map((fetched: SlotState): EntrySlots => ({ kind: "new", stored: null, fetched })),
  openStateArb.map((fetched: SlotState): EntrySlots => ({ kind: "same", stored: { ...fetched }, fetched })),
  // Includes a stored closed slot fetched open again (R4.3).
  fc
    .tuple(storedStateArb, openStateArb)
    .filter(([stored, fetched]: [SlotState, SlotState]): boolean => !sameState(stored, fetched))
    .map(([stored, fetched]: [SlotState, SlotState]): EntrySlots => ({ kind: "otherState", stored, fetched })),
  openStateArb.map((stored: SlotState): EntrySlots => ({ kind: "storedOnly", stored, fetched: null })),
  closedStateArb.map((stored: SlotState): EntrySlots => ({ kind: "storedClosed", stored, fetched: null })),
);

const weekEntryArb: fc.Arbitrary<WeekEntry> = fc.record({
  startTime: startTimeArb,
  slots: entrySlotsArb,
  storedUrlDiffers: fc.boolean(),
  otherCourt: fc.option(storedStateArb, { nil: null }),
});

const outsideEntryArb: fc.Arbitrary<OutsideEntry> = fc.record({
  dayOffset: fc.constantFrom(...OUTSIDE_OFFSETS),
  startTime: startTimeArb,
  state: storedStateArb,
});

const repositoryScenarioArb: fc.Arbitrary<RepositoryScenario> = fc.record({
  now: instantArb,
  days: fc.array(
    fc.uniqueArray(weekEntryArb, { selector: (entry: WeekEntry): string => entry.startTime, maxLength: 6 }),
    { minLength: DAYS, maxLength: DAYS },
  ),
  outside: fc.uniqueArray(outsideEntryArb, {
    selector: (entry: OutsideEntry): string => `${entry.dayOffset} ${entry.startTime}`,
    maxLength: 4,
  }),
});

/** The UTC calendar date `days` after an ISO date, like the week oracle's steps. */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

interface CourtDay {
  readonly court: Court;
  readonly date: string;
}

interface MaterialisedScenario {
  readonly week: readonly string[];
  readonly initial: readonly CourtSlot[];
  /** Every Check_Date, with the slots the provider returns for it in entry order. */
  readonly fetched: ReadonlyMap<string, readonly CourtSlot[]>;
  /** The court-days the check must leave as they were: the other court's Check_Dates and the court's outside dates. */
  readonly untouched: readonly CourtDay[];
}

/** Turns a scenario into dated slots, using the oracle's week so they land on the dates the check reads. */
function materialise(scenario: RepositoryScenario): MaterialisedScenario {
  const week: string[] = expectedWeek(scenario.now);
  const initial: CourtSlot[] = [];
  const fetched: Map<string, CourtSlot[]> = new Map<string, CourtSlot[]>();
  week.forEach((date: string, index: number): void => {
    const dayFetched: CourtSlot[] = [];
    for (const entry of scenario.days[index] ?? []) {
      if (entry.slots.stored !== null) {
        initial.push(slot(COURT, date, entry.startTime, entry.slots.stored, entry.storedUrlDiffers ? "?old" : ""));
      }
      if (entry.slots.fetched !== null) {
        dayFetched.push(slot(COURT, date, entry.startTime, entry.slots.fetched));
      }
      if (entry.otherCourt !== null) {
        initial.push(slot(OTHER, date, entry.startTime, entry.otherCourt));
      }
    }
    fetched.set(date, dayFetched);
  });
  const first: string = week[0] as string;
  for (const entry of scenario.outside) {
    initial.push(slot(COURT, addDays(first, entry.dayOffset), entry.startTime, entry.state));
  }
  const untouched: CourtDay[] = [
    ...week.map((date: string): CourtDay => ({ court: OTHER, date })),
    ...OUTSIDE_OFFSETS.map((offset: number): CourtDay => ({ court: COURT, date: addDays(first, offset) })),
  ];
  return { week, initial, fetched, untouched };
}

// ========================================================================================================= Property 2

// Feature: 05-court-polling, Property 2: A successful check leaves the repository matching the provider
// **Validates: Requirements 4.1, 4.2, 4.3, 5.1, 5.2, 5.5, 7.1**
//
// No fetch is held and nothing fails, so the check completes. The save and close oracles and the expected Check_Date
// contents come from one loop over the scenario's entries; the other court-days are compared with what was seeded.
// Slots are compared as strings, so a closed slot is checked only for being closed (AP-03 changes only `available`),
// an open one for its spaces and cost, and the bookingUrl only where the court-day must be unchanged (RI3).

/** A Check_Date slot as R5.5 describes it. */
function checkDateView(courtSlot: CourtSlot): string {
  return courtSlot.isOpen
    ? `${courtSlot.id.toString()} open ${courtSlot.spaces} ${courtSlot.costPence}`
    : `${courtSlot.id.toString()} closed`;
}

/** Every field, for court-days that must stay as seeded. */
function fullView(courtSlot: CourtSlot): string {
  return `${courtSlot.id.toString()} ${courtSlot.isOpen} ${courtSlot.spaces} ${courtSlot.costPence} ${courtSlot.bookingUrl}`;
}

async function readCourtDay(repository: InMemorySlotRepository, courtDay: CourtDay): Promise<readonly CourtSlot[]> {
  return repository.listForCourtDay(courtDay.court.id, LondonDate.parse(courtDay.date));
}

describe("Property 2 / R4.1–R4.3, R5.1, R5.2, R5.5, R7.1 a successful check leaves the repository matching the provider", () => {
  it("saves each new or changed fetched slot once and closes each vanished open slot once, both at clock.now(), leaves each Check_Date matching the provider and every other court-day as it was, and returns the counts", async () => {
    await fc.assert(
      fc.asyncProperty(repositoryScenarioArb, async (scenario: RepositoryScenario): Promise<void> => {
        const { week, initial, fetched, untouched } = materialise(scenario);
        const { repository, useCase } = harness({ now: scenario.now, initial, fetched });

        const result: CheckCourtAvailabilityResult = await useCase.execute(CourtId.of(COURT.id.value));

        const at: number = scenario.now.getTime();
        const expectedSaves: string[] = [];
        const expectedCloses: string[] = [];
        const expectedCheckDates: Record<string, string[]> = {};
        let expectedFetched: number = 0;
        week.forEach((date: string, index: number): void => {
          const lines: string[] = [];
          for (const entry of scenario.days[index] ?? []) {
            const id: string = `${COURT.id.value}#${date}#${entry.startTime}`;
            const { stored, fetched: fetchedState } = entry.slots;
            if (fetchedState !== null) {
              expectedFetched += 1;
              // R4.1, R4.2, R4.3: saved when new or when isOpen, spaces or costPence differ; the URL doesn't count.
              const changed: boolean =
                stored === null ||
                stored.isOpen !== fetchedState.isOpen ||
                stored.spaces !== fetchedState.spaces ||
                stored.costPence !== fetchedState.costPence;
              if (changed) {
                expectedSaves.push(`${id} at ${at}`);
              }
              lines.push(`${id} open ${fetchedState.spaces} ${fetchedState.costPence}`);
            } else if (stored !== null) {
              // R5.1, R5.2: only a stored open slot that wasn't fetched is closed; a stored closed one stays as it is.
              if (stored.isOpen) {
                expectedCloses.push(`${id} at ${at} resolved true`);
              }
              lines.push(`${id} closed`);
            }
          }
          expectedCheckDates[date] = lines.sort();
        });

        // R4.1, R4.2, R4.3: each expected save exactly once at clock.now(), and no other.
        expect(
          repository.saves.map((saved: SavedSlot): string => `${saved.slot.id.toString()} at ${saved.at.getTime()}`).sort(),
        ).toEqual(expectedSaves.sort());

        // R5.1, R5.2: each expected close exactly once at clock.now(), and no other; each closed an open slot.
        expect(
          repository.closes
            .map((closed: ClosedSlot): string => `${closed.slotId.toString()} at ${closed.at.getTime()} resolved ${closed.closed}`)
            .sort(),
        ).toEqual(expectedCloses.sort());

        // R5.5: each Check_Date holds every fetched slot open with its fetched state, every other stored slot closed,
        // and nothing else.
        const actualCheckDates: Record<string, string[]> = {};
        for (const date of week) {
          const slots: readonly CourtSlot[] = await readCourtDay(repository, { court: COURT, date });
          actualCheckDates[date] = slots.map(checkDateView).sort();
        }
        expect(actualCheckDates).toEqual(expectedCheckDates);

        // The other court's Check_Dates and the court's dates outside the week are exactly as seeded.
        for (const courtDay of untouched) {
          const seeded: string[] = [];
          for (const courtSlot of initial) {
            if (courtSlot.id.courtId.value === courtDay.court.id.value && courtSlot.id.date.toString() === courtDay.date) {
              seeded.push(fullView(courtSlot));
            }
          }
          const slots: readonly CourtSlot[] = await readCourtDay(repository, courtDay);
          expect(slots.map(fullView).sort()).toEqual(seeded.sort());
        }

        // R7.1: the result's counts are the oracle's.
        expect(result).toEqual({
          courtId: COURT.id.value,
          dates: week,
          slotsFetched: expectedFetched,
          slotsWritten: expectedSaves.length,
          slotsClosed: expectedCloses.length,
        });
      }),
      { numRuns: RUNS },
    );
  });
});

// ========================================================================================================= Property 3

// Feature: 05-court-polling, Property 3: A repeated check changes nothing
// **Validates: Requirements 5.6, 4.2**
//
// The Property 2 scenarios, checked twice on one harness: the provider gives the same responses and the clock the
// same instant, and the repository keeps what the first run wrote. The first run's calls are Property 2's concern;
// here only the calls after it are looked at, so any second-run save or close shows up by its SlotId.

describe("Property 3 / R5.6, R4.2 a repeated check changes nothing", () => {
  it("makes no save and no close on a second run with the same provider responses and clock, and returns slotsWritten 0 and slotsClosed 0", async () => {
    await fc.assert(
      fc.asyncProperty(repositoryScenarioArb, async (scenario: RepositoryScenario): Promise<void> => {
        const { initial, fetched } = materialise(scenario);
        const { repository, useCase } = harness({ now: scenario.now, initial, fetched });

        await useCase.execute(CourtId.of(COURT.id.value));
        const savesAfterFirst: number = repository.saves.length;
        const closesAfterFirst: number = repository.closes.length;

        const second: CheckCourtAvailabilityResult = await useCase.execute(CourtId.of(COURT.id.value));

        // R4.2: every fetched slot now has the same state stored, so none is saved again.
        expect(
          repository.saves.slice(savesAfterFirst).map((saved: SavedSlot): string => saved.slot.id.toString()),
        ).toEqual([]);
        // R5.6: every vanished slot is now stored closed, so none is closed again.
        expect(
          repository.closes.slice(closesAfterFirst).map((closed: ClosedSlot): string => closed.slotId.toString()),
        ).toEqual([]);
        expect({ slotsWritten: second.slotsWritten, slotsClosed: second.slotsClosed }).toEqual({
          slotsWritten: 0,
          slotsClosed: 0,
        });
      }),
      { numRuns: RUNS },
    );
  });
});

// ========================================================================================================= Property 4

// Feature: 05-court-polling, Property 4: A failing date doesn't change what happens on the other dates
// **Validates: Requirements 5.3, 6.1, 6.2, 6.3, 6.4, 6.6**
//
// The Property 2 scenarios, each with a failure plan: a record of date index and step for every failing date, and
// the closes that resolve false. Each scenario runs twice on fresh fakes: once with no failure (the oracle for which
// AP-02 and AP-03 calls each date gets, R6.6) and once with the plan applied. The diff step fails through a repeated
// fetched SlotId, the one way to make the real SlotChangeDetector throw. The plan's write subsets and the expected
// counts and first errors come from a plain loop over the scenario's entries, in the use case's call order (a date's
// saves in fetched order, then its closes in stored order, which is entry order here; D13).

type FailureStep =
  | { readonly kind: "fetch" }
  | { readonly kind: "list" }
  | { readonly kind: "diff" }
  /** Call keys (`save <SlotId>` or `close <SlotId>`) of the date's AP-02 and AP-03 calls that reject; never empty. */
  | { readonly kind: "writes"; readonly failing: readonly string[] };

interface DateFailure {
  readonly dateIndex: number;
  readonly step: FailureStep;
}

interface FailureScenario {
  readonly scenario: RepositoryScenario;
  /** At most one per date, in any order. Empty in some runs, so the no-failure case with lost races is covered. */
  readonly failures: readonly DateFailure[];
  /** SlotIds whose close resolves false: another writer closed the slot after AP-01 read it (R5.3). */
  readonly lostRaces: readonly string[];
}

/** One date's AP-02 and AP-03 calls on a fault-free run, as SlotIds in call order. */
interface PlannedCalls {
  readonly saves: readonly string[];
  readonly closes: readonly string[];
}

function plannedCalls(date: string, entries: readonly WeekEntry[]): PlannedCalls {
  const saves: string[] = [];
  const closes: string[] = [];
  for (const entry of entries) {
    const id: string = `${COURT.id.value}#${date}#${entry.startTime}`;
    const { stored, fetched } = entry.slots;
    if (fetched !== null) {
      if (
        stored === null ||
        stored.isOpen !== fetched.isOpen ||
        stored.spaces !== fetched.spaces ||
        stored.costPence !== fetched.costPence
      ) {
        saves.push(id);
      }
    } else if (stored !== null && stored.isOpen) {
      closes.push(id);
    }
  }
  return { saves, closes };
}

function callKeys(calls: PlannedCalls): string[] {
  return [
    ...calls.saves.map((id: string): string => `save ${id}`),
    ...calls.closes.map((id: string): string => `close ${id}`),
  ];
}

const fetchStep: FailureStep = { kind: "fetch" };
const listStep: FailureStep = { kind: "list" };
const diffStep: FailureStep = { kind: "diff" };

/** A write failure is offered only where the date has writes, and weighted up because it has the most to check. */
function failureStepArb(calls: PlannedCalls): fc.Arbitrary<FailureStep> {
  const keys: string[] = callKeys(calls);
  const fixed: fc.WeightedArbitrary<FailureStep>[] = [
    { arbitrary: fc.constant(fetchStep), weight: 1 },
    { arbitrary: fc.constant(listStep), weight: 1 },
    { arbitrary: fc.constant(diffStep), weight: 1 },
  ];
  if (keys.length === 0) {
    return fc.oneof(...fixed);
  }
  return fc.oneof(...fixed, {
    arbitrary: fc
      .subarray(keys, { minLength: 1 })
      .map((failing: string[]): FailureStep => ({ kind: "writes", failing })),
    weight: 3,
  });
}

// Chained on the scenario because a write failure names calls that only exist for that scenario's entries.
const failureScenarioArb: fc.Arbitrary<FailureScenario> = repositoryScenarioArb.chain(
  (scenario: RepositoryScenario): fc.Arbitrary<FailureScenario> => {
    const week: string[] = expectedWeek(scenario.now);
    const planned: PlannedCalls[] = week.map(
      (date: string, index: number): PlannedCalls => plannedCalls(date, scenario.days[index] ?? []),
    );
    const failingIndicesArb: fc.Arbitrary<number[]> = fc.oneof(
      { arbitrary: fc.constant<number[]>([]), weight: 1 },
      { arbitrary: fc.shuffledSubarray([0, 1, 2, 3, 4, 5, 6], { minLength: 1 }), weight: 5 },
    );
    return fc
      .record({
        failingIndices: failingIndicesArb,
        steps: fc.tuple(...planned.map(failureStepArb)),
        lostRaces: fc.subarray(planned.flatMap((calls: PlannedCalls): readonly string[] => calls.closes)),
      })
      .map(
        ({ failingIndices, steps, lostRaces }): FailureScenario => ({
          scenario,
          failures: failingIndices.map(
            (dateIndex: number): DateFailure => ({ dateIndex, step: steps[dateIndex] as FailureStep }),
          ),
          lostRaces,
        }),
      );
  },
);

interface RepositoryFailures {
  /** AP-01 rejects for these dates (YYYY-MM-DD). */
  readonly list: ReadonlyMap<string, Error>;
  /** AP-02 or AP-03 rejects for these call keys. */
  readonly writes: ReadonlyMap<string, Error>;
  /** AP-03 resolves false for these SlotIds, leaving the stored slot as it is. */
  readonly lostRaces: ReadonlySet<string>;
}

/**
 * An InMemorySlotRepository whose planned calls fail, after the pattern in CheckCourtAvailability.test.ts (copied, as
 * test files aren't imported). Every save and close attempt is recorded with its time, failed or not.
 */
class FailingSlotRepository extends InMemorySlotRepository {
  readonly attempts: string[] = [];

  constructor(
    options: InMemorySlotRepositoryOptions,
    private readonly failures: RepositoryFailures,
  ) {
    super(options);
  }

  override listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    const failure: Error | undefined = this.failures.list.get(date.toString());
    return failure === undefined ? super.listForCourtDay(courtId, date) : Promise.reject(failure);
  }

  override save(slot: CourtSlot, at: Date): Promise<void> {
    const key: string = `save ${slot.id.toString()}`;
    this.attempts.push(`${key} at ${at.getTime()}`);
    const failure: Error | undefined = this.failures.writes.get(key);
    return failure === undefined ? super.save(slot, at) : Promise.reject(failure);
  }

  override close(slotId: SlotId, at: Date): Promise<boolean> {
    const key: string = `close ${slotId.toString()}`;
    this.attempts.push(`${key} at ${at.getTime()}`);
    const failure: Error | undefined = this.failures.writes.get(key);
    if (failure !== undefined) {
      return Promise.reject(failure);
    }
    if (this.failures.lostRaces.has(slotId.toString())) {
      return Promise.resolve(false);
    }
    return super.close(slotId, at);
  }
}

function writeFailure(key: string): Error {
  return new Error(`${key} rejected`);
}

/** A copy of the date's first fetched slot, or two copies of a slot at a start time the date doesn't use. */
function withRepeatedSlot(
  date: string,
  entries: readonly WeekEntry[],
  fetched: readonly CourtSlot[],
): { readonly response: readonly CourtSlot[]; readonly repeatedId: string } {
  const first: CourtSlot | undefined = fetched[0];
  if (first !== undefined) {
    return { response: [...fetched, first], repeatedId: first.id.toString() };
  }
  const used: ReadonlySet<string> = new Set<string>(entries.map((entry: WeekEntry): string => entry.startTime));
  let minute: number = 0;
  while (used.has(`00:${pad(minute)}`)) {
    minute += 1;
  }
  const extra: CourtSlot = slot(COURT, date, `00:${pad(minute)}`, OPEN);
  return { response: [extra, extra], repeatedId: extra.id.toString() };
}

/** What a failure-run check is expected to do, from the plan and a plain loop over the entries. */
interface FailureOracle {
  readonly fetched: ReadonlyMap<string, readonly CourtSlot[]>;
  readonly fetchFailures: ReadonlyMap<string, Error>;
  readonly repositoryFailures: RepositoryFailures;
  /** In date order, as plain literals. */
  readonly failedDates: readonly { readonly date: string; readonly name: string; readonly message: string }[];
  /** Dates whose fetch, read or diff fails, so they get no AP-02 or AP-03 call. */
  readonly withoutWrites: ReadonlySet<string>;
  readonly slotsFetched: number;
  readonly slotsWritten: number;
  readonly slotsClosed: number;
}

function failureOracle(plan: FailureScenario, materialised: MaterialisedScenario): FailureOracle {
  const stepByIndex: Map<number, FailureStep> = new Map<number, FailureStep>();
  for (const failure of plan.failures) {
    stepByIndex.set(failure.dateIndex, failure.step);
  }
  const lostRaces: ReadonlySet<string> = new Set<string>(plan.lostRaces);
  const fetched: Map<string, readonly CourtSlot[]> = new Map<string, readonly CourtSlot[]>(materialised.fetched);
  const fetchFailures: Map<string, Error> = new Map<string, Error>();
  const listFailures: Map<string, Error> = new Map<string, Error>();
  const writeFailures: Map<string, Error> = new Map<string, Error>();
  const failedDates: { date: string; name: string; message: string }[] = [];
  const withoutWrites: Set<string> = new Set<string>();
  let slotsFetched: number = 0;
  let slotsWritten: number = 0;
  let slotsClosed: number = 0;

  materialised.week.forEach((date: string, index: number): void => {
    const entries: readonly WeekEntry[] = plan.scenario.days[index] ?? [];
    const step: FailureStep | undefined = stepByIndex.get(index);
    const response: readonly CourtSlot[] = materialised.fetched.get(date) ?? [];

    if (step?.kind === "fetch") {
      const error: Error = new Error(`Better fetch failed for ${date}`);
      fetchFailures.set(date, error);
      failedDates.push({ date, name: "Error", message: error.message });
      withoutWrites.add(date);
      return;
    }
    if (step?.kind === "list") {
      const error: Error = new Error(`AP-01 failed for ${date}`);
      listFailures.set(date, error);
      failedDates.push({ date, name: "Error", message: error.message });
      withoutWrites.add(date);
      slotsFetched += response.length;
      return;
    }
    if (step?.kind === "diff") {
      const { response: repeated, repeatedId } = withRepeatedSlot(date, entries, response);
      fetched.set(date, repeated);
      failedDates.push({ date, name: "ValidationError", message: `Fetched slots repeat ${repeatedId}` });
      withoutWrites.add(date);
      // The fetch succeeded, so its slots count even though the diff then failed (D13).
      slotsFetched += repeated.length;
      return;
    }

    slotsFetched += response.length;
    const calls: PlannedCalls = plannedCalls(date, entries);
    const failing: ReadonlySet<string> = new Set<string>(step?.kind === "writes" ? step.failing : []);
    for (const key of failing) {
      writeFailures.set(key, writeFailure(key));
    }
    for (const id of calls.saves) {
      if (!failing.has(`save ${id}`)) {
        slotsWritten += 1;
      }
    }
    for (const id of calls.closes) {
      // R5.3: a close that resolves false isn't counted, and isn't an error either.
      if (!failing.has(`close ${id}`) && !lostRaces.has(id)) {
        slotsClosed += 1;
      }
    }
    // R6.4: the first error in call order, saves before closes.
    const firstFailing: string | undefined = callKeys(calls).find((key: string): boolean => failing.has(key));
    if (firstFailing !== undefined) {
      failedDates.push({ date, name: "Error", message: writeFailure(firstFailing).message });
    }
  });

  return {
    fetched,
    fetchFailures,
    repositoryFailures: { list: listFailures, writes: writeFailures, lostRaces },
    failedDates,
    withoutWrites,
    slotsFetched,
    slotsWritten,
    slotsClosed,
  };
}

function failingCheck(
  now: Date,
  initial: readonly CourtSlot[],
  oracle: FailureOracle,
): { readonly repository: FailingSlotRepository; readonly useCase: CheckCourtAvailability } {
  const provider: FakeBookingProvider = new FakeBookingProvider();
  for (const [date, slots] of oracle.fetched) {
    provider.respond(date, slots);
  }
  for (const [date, error] of oracle.fetchFailures) {
    provider.failOn(date, error);
  }
  const repository: FailingSlotRepository = new FailingSlotRepository({ initial }, oracle.repositoryFailures);
  const providers: BookingProviders = { forCourt: (): BookingProvider => provider };
  const useCase: CheckCourtAvailability = new CheckCourtAvailability(
    new CourtCatalogue([COURT, OTHER]),
    providers,
    repository,
    new FixedClock(now),
  );
  return { repository, useCase };
}

/** The date part of a `save <SlotId> at <ms>` or `close <SlotId> at <ms>` line. */
function dateOfCall(line: string): string {
  return line.split("#")[1] as string;
}

describe("Property 4 / R5.3, R6.1–R6.4, R6.6 a failing date doesn't change what happens on the other dates", () => {
  it("gives every other date the no-failure run's AP-02 and AP-03 calls, gives a date failing at fetch, read or diff none and one failing at a write all of them, and rejects with a CourtCheckError holding the failed dates in date order and the counts, or resolves when no date fails", async () => {
    await fc.assert(
      fc.asyncProperty(failureScenarioArb, async (plan: FailureScenario): Promise<void> => {
        const materialised: MaterialisedScenario = materialise(plan.scenario);
        const { week, initial, fetched } = materialised;
        const oracle: FailureOracle = failureOracle(plan, materialised);

        // The no-failure run: the same stored slots and responses, plain fakes.
        const healthy: Harness = harness({ now: plan.scenario.now, initial, fetched });
        await healthy.useCase.execute(CourtId.of(COURT.id.value));
        const healthyCalls: string[] = [
          ...healthy.repository.saves.map(
            (saved: SavedSlot): string => `save ${saved.slot.id.toString()} at ${saved.at.getTime()}`,
          ),
          ...healthy.repository.closes.map(
            (closed: ClosedSlot): string => `close ${closed.slotId.toString()} at ${closed.at.getTime()}`,
          ),
        ];

        const { repository, useCase } = failingCheck(plan.scenario.now, initial, oracle);
        // The result on success, the rejection otherwise; which one is expected depends on the plan.
        const outcome: unknown = await useCase
          .execute(CourtId.of(COURT.id.value))
          .catch((error: unknown): unknown => error);

        // R6.1, R6.6: each date without a failure gets exactly the no-failure run's calls. R6.3: so does a date
        // failing at a write, failed calls included. R6.2: a date failing at fetch, read or diff gets none.
        const expectedCalls: string[] = healthyCalls.filter(
          (line: string): boolean => !oracle.withoutWrites.has(dateOfCall(line)),
        );
        expect([...repository.attempts].sort()).toEqual(expectedCalls.sort());

        const counts: { slotsFetched: number; slotsWritten: number; slotsClosed: number } = {
          slotsFetched: oracle.slotsFetched,
          slotsWritten: oracle.slotsWritten,
          slotsClosed: oracle.slotsClosed,
        };
        if (oracle.failedDates.length === 0) {
          // R5.3: closes that resolved false are neither a failure nor counted.
          expect(outcome).toEqual({ courtId: COURT.id.value, dates: week, ...counts });
          return;
        }
        // R6.4: one CourtCheckError after every date, with each failed date's first error and the succeeded work.
        expect(outcome).toBeInstanceOf(CourtCheckError);
        const error: CourtCheckError = outcome as CourtCheckError;
        expect({
          name: error.name,
          courtId: error.courtId,
          dates: error.dates,
          failedDates: error.failedDates.map((failed: FailedDate) => ({
            date: failed.date,
            name: failed.error.name,
            message: failed.error.message,
          })),
          counts: error.counts,
        }).toEqual({
          name: "CourtCheckError",
          courtId: COURT.id.value,
          dates: week,
          failedDates: oracle.failedDates,
          counts,
        });
      }),
      { numRuns: RUNS },
    );
  });
});
