import type { BookingProvider } from "../../../../src/application/ports/BookingProvider";
import type { BookingProviders } from "../../../../src/application/ports/BookingProviders";
import type { Clock } from "../../../../src/application/ports/Clock";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
  CourtCheckError,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import type { SlotId } from "../../../../src/domain/slots/SlotId";
import { FakeBookingProvider, type FetchCall } from "../../../fakes/FakeBookingProvider";
import { FixedClock } from "../../../fakes/FixedClock";
import {
  type ClosedSlot,
  InMemorySlotRepository,
  type InMemorySlotRepositoryOptions,
  type SavedSlot,
} from "../../../fakes/InMemorySlotRepository";
import { buildSlot, type SlotOverrides } from "../../domain/slots/buildSlot";
import { testCourt } from "../courts";

// 10:00 UTC on 27 December is 10:00 in London (GMT), and the week crosses the year end.
const NOW: Date = new Date("2026-12-27T10:00:00Z");
const WEEK: readonly string[] = [
  "2026-12-27",
  "2026-12-28",
  "2026-12-29",
  "2026-12-30",
  "2026-12-31",
  "2027-01-01",
  "2027-01-02",
];

const HIGHBURY: Court = testCourt("highbury-tennis");
// A second court, so "the catalogue court is passed" can't be satisfied by passing any court.
const OTHER: Court = testCourt("other-court");

function day(index: number): string {
  return WEEK[index] as string;
}

function slotOn(date: string, startTime: string, overrides: SlotOverrides = {}): CourtSlot {
  return buildSlot({ ...overrides, courtId: "highbury-tennis", date, startTime });
}

function idOn(date: string, startTime: string): string {
  return `highbury-tennis#${date}#${startTime}`;
}

interface HarnessOptions {
  readonly initial?: readonly CourtSlot[];
  readonly now?: Date;
  readonly clock?: Clock;
  /** Fetches stay pending until the test releases them (D21). */
  readonly hold?: boolean;
  /** Builds the repository with the shared journal, so a failing subclass still journals its calls. */
  readonly makeRepository?: (options: InMemorySlotRepositoryOptions) => InMemorySlotRepository;
  /** The catalogue courts. Defaults to HIGHBURY and OTHER; S12 adds courts with other `daysAhead` values. */
  readonly courts?: readonly Court[];
}

interface Harness {
  readonly journal: string[];
  readonly provider: FakeBookingProvider;
  readonly repository: InMemorySlotRepository;
  /** Every court `forCourt` was asked about, to check the provider is chosen for the catalogue court. */
  readonly providerLookups: Court[];
  readonly useCase: CheckCourtAvailability;
}

// The provider and the repository share one journal, so a test can check the order of fetches, reads and writes
// across both (R6.3) rather than only within each fake.
function harness(options: HarnessOptions = {}): Harness {
  const journal: string[] = [];
  const provider: FakeBookingProvider = new FakeBookingProvider({ journal, hold: options.hold ?? false });
  const repositoryOptions: InMemorySlotRepositoryOptions = { journal, initial: options.initial };
  const repository: InMemorySlotRepository =
    options.makeRepository?.(repositoryOptions) ?? new InMemorySlotRepository(repositoryOptions);
  const providerLookups: Court[] = [];
  const providers: BookingProviders = {
    forCourt: (court: Court): BookingProvider => {
      providerLookups.push(court);
      return provider;
    },
  };
  const useCase: CheckCourtAvailability = new CheckCourtAvailability(
    new CourtCatalogue(options.courts ?? [HIGHBURY, OTHER]),
    providers,
    repository,
    options.clock ?? new FixedClock(options.now ?? NOW),
  );
  return { journal, provider, repository, providerLookups, useCase };
}

// A fresh instance equal to the catalogue's ID, as the worker builds it from the message body.
function highburyId(): CourtId {
  return CourtId.of("highbury-tennis");
}

function savedIds(repository: InMemorySlotRepository): string[] {
  return repository.saves.map((saved: SavedSlot) => saved.slot.id.toString());
}

/** Close calls as [slotId, at, closed], so a mismatch prints readably. */
function closeCalls(repository: InMemorySlotRepository): [string, string, boolean][] {
  return repository.closes.map((call: ClosedSlot) => [call.slotId.toString(), call.at.toISOString(), call.closed]);
}

async function storedSlot(repository: InMemorySlotRepository, date: string, startTime: string): Promise<CourtSlot> {
  const stored: readonly CourtSlot[] = await repository.listForCourtDay(highburyId(), LondonDate.parse(date));
  const match: CourtSlot | undefined = stored.find((slot: CourtSlot) => slot.id.toString() === idOn(date, startTime));
  if (match === undefined) {
    throw new Error(`no stored slot ${idOn(date, startTime)}`);
  }
  return match;
}

/** Lets every pending promise callback run, so a test can look at what the use case did while fetches are held. */
function flush(): Promise<void> {
  return new Promise<void>((resolve: () => void) => setImmediate(resolve));
}

async function releaseInOrder(provider: FakeBookingProvider, dates: readonly string[]): Promise<void> {
  for (const date of dates) {
    provider.release(date);
    await flush();
  }
}

/**
 * What `run` rejects with. The handler is attached at once, so the rejection counts as handled while the test is
 * still releasing held fetches.
 */
function rejectionOf(run: Promise<unknown>): Promise<unknown> {
  return run.then(
    (value: unknown) => Promise.reject(new Error(`expected the check to reject, it returned ${JSON.stringify(value)}`)),
    (error: unknown) => error,
  );
}

async function courtCheckErrorOf(rejection: Promise<unknown>): Promise<CourtCheckError> {
  const error: unknown = await rejection;
  expect(error).toBeInstanceOf(CourtCheckError);
  return error as CourtCheckError;
}

function failedDatesOf(error: CourtCheckError): string[] {
  return error.failedDates.map((failed: { readonly date: string }) => failed.date);
}

interface RepositoryFailures {
  /** AP-01 rejects for these dates (YYYY-MM-DD). */
  readonly list?: ReadonlyMap<string, unknown>;
  /** AP-02 rejects for these slot IDs. */
  readonly save?: ReadonlyMap<string, unknown>;
  /** AP-03 rejects for these slot IDs. */
  readonly close?: ReadonlyMap<string, unknown>;
  /** AP-03 resolves false for these slot IDs: another writer closed the slot after AP-01 read it. */
  readonly lostCloseRaces?: ReadonlySet<string>;
}

/** An InMemorySlotRepository whose chosen calls fail. Every save and close attempt is recorded, failed or not. */
class FailingSlotRepository extends InMemorySlotRepository {
  readonly attempts: string[] = [];

  constructor(
    options: InMemorySlotRepositoryOptions,
    private readonly failures: RepositoryFailures,
  ) {
    super(options);
  }

  override listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    const failure: unknown = this.failures.list?.get(date.toString());
    return failure === undefined ? super.listForCourtDay(courtId, date) : Promise.reject(failure);
  }

  override save(slot: CourtSlot, at: Date): Promise<void> {
    this.attempts.push(`save ${slot.id.toString()}`);
    const failure: unknown = this.failures.save?.get(slot.id.toString());
    return failure === undefined ? super.save(slot, at) : Promise.reject(failure);
  }

  override close(slotId: SlotId, at: Date): Promise<boolean> {
    this.attempts.push(`close ${slotId.toString()}`);
    const failure: unknown = this.failures.close?.get(slotId.toString());
    if (failure !== undefined) {
      return Promise.reject(failure);
    }
    if (this.failures.lostCloseRaces?.has(slotId.toString()) === true) {
      return Promise.resolve(false);
    }
    return super.close(slotId, at);
  }
}

function failingHarness(failures: RepositoryFailures, options: Omit<HarnessOptions, "makeRepository"> = {}): Harness & {
  readonly repository: FailingSlotRepository;
} {
  const built: Harness = harness({
    ...options,
    makeRepository: (repositoryOptions: InMemorySlotRepositoryOptions) =>
      new FailingSlotRepository(repositoryOptions, failures),
  });
  return { ...built, repository: built.repository as FailingSlotRepository };
}

/** Returns `first` on its first call and `later` on every call after, so a second read of the clock shows. */
class SteppingClock implements Clock {
  private reads: number = 0;

  constructor(
    private readonly first: Date,
    private readonly later: Date,
  ) { }

  now(): Date {
    this.reads += 1;
    return new Date((this.reads === 1 ? this.first : this.later).getTime());
  }
}

describe("R6.2 CheckCourtAvailability fetches the 7 London dates in order for the catalogue court", () => {
  it("fetches today's London date and the next 6, one call each, in date order", async () => {
    const { provider, useCase } = harness();

    await useCase.execute(highburyId());

    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual(WEEK);
  });

  // S05 R3.1 changes this S02 case (R13.9): the dates are no longer fetched one after another. Every read after the
  // first returns an instant two London days later, so a week recomputed per date would shift.
  it("computes the week once and starts all 7 fetches before any completes", async () => {
    const clock: SteppingClock = new SteppingClock(NOW, new Date("2026-12-29T23:30:00Z"));
    const { journal, provider, useCase } = harness({ clock, hold: true });

    const run: Promise<CheckCourtAvailabilityResult> = useCase.execute(highburyId());
    await flush();

    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual(WEEK);
    expect(journal.filter((line: string) => !line.startsWith("fetch "))).toEqual([]);

    provider.releaseAll();
    expect((await run).dates).toEqual(WEEK);
  });

  it("passes the catalogue Court to the provider, and asks for the provider of that court", async () => {
    const { provider, providerLookups, useCase } = harness();

    await useCase.execute(highburyId());

    expect(provider.calls).toHaveLength(7);
    for (const call of provider.calls) {
      expect(call.court).toBe(HIGHBURY);
    }
    expect(providerLookups.length).toBeGreaterThan(0);
    for (const court of providerLookups) {
      expect(court).toBe(HIGHBURY);
    }
  });

  // 23:30 UTC on 30 June is 00:30 on 1 July in London (BST): the week must start on the London date.
  it("starts the week at the London date, not the UTC date", async () => {
    const { provider, useCase } = harness({ now: new Date("2026-06-30T23:30:00Z") });

    await useCase.execute(highburyId());

    const dates: string[] = provider.calls.map((call: FetchCall) => call.date.toString());
    expect(dates[0]).toBe("2026-07-01");
    expect(dates[6]).toBe("2026-07-07");
  });
});

describe("S12 R4.1, R4.3 CheckCourtAvailability fetches today to today + court.daysAhead", () => {
  // Wimbledon Park's window (design D10): today + 8, so 9 dates.
  const NINE_DAYS: readonly string[] = [...WEEK, "2027-01-03", "2027-01-04"];
  const EIGHT_AHEAD: Court = { ...testCourt("eight-ahead"), daysAhead: 8 };
  const TODAY_ONLY: Court = { ...testCourt("today-only"), daysAhead: 0 };

  it("R4.3 a court with daysAhead 8 gets 9 fetches, today to today + 8, all started before any completes", async () => {
    const { journal, provider, useCase } = harness({ courts: [HIGHBURY, EIGHT_AHEAD], hold: true });

    const run: Promise<CheckCourtAvailabilityResult> = useCase.execute(CourtId.of("eight-ahead"));
    await flush();

    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual(NINE_DAYS);
    for (const call of provider.calls) {
      expect(call.court).toBe(EIGHT_AHEAD);
    }
    // Only fetches so far: no date has completed, so none has been read or written.
    expect(journal.filter((line: string) => !line.startsWith("fetch "))).toEqual([]);

    provider.releaseAll();
    expect((await run).dates).toEqual(NINE_DAYS);
  });

  it("R4.1 a court with daysAhead 0 gets one fetch, for today", async () => {
    const { provider, useCase } = harness({ courts: [HIGHBURY, TODAY_ONLY] });

    const result: CheckCourtAvailabilityResult = await useCase.execute(CourtId.of("today-only"));

    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual([day(0)]);
    expect(result.dates).toEqual([day(0)]);
  });
});

describe("R6.3 / AP-01 CheckCourtAvailability reads each stored court-day before writing it", () => {
  // S05 fetches the dates in parallel, so only the order within each date is fixed (R13.9, S05 R3.2).
  it("for every date: fetches, then reads that court-day, then writes its changes, before the next date", async () => {
    const { journal, provider, useCase } = harness();
    provider.respond(day(0), [slotOn(day(0), "13:00"), slotOn(day(0), "14:00")]);
    provider.respond(day(2), [slotOn(day(2), "09:00")]);

    await useCase.execute(highburyId());

    const expectedSaves: Record<string, string[]> = {
      [day(0)]: [`save ${idOn(day(0), "13:00")}`, `save ${idOn(day(0), "14:00")}`],
      [day(2)]: [`save ${idOn(day(2), "09:00")}`],
    };
    for (const date of WEEK) {
      expect(journal.filter((line: string) => line.includes(date))).toEqual([
        `fetch highbury-tennis ${date}`,
        `list highbury-tennis ${date}`,
        ...(expectedSaves[date] ?? []),
      ]);
    }
    expect(journal).toHaveLength(7 * 2 + 3);
  });
});

describe("R6.4, R6.5 / AP-02 CheckCourtAvailability writes only new or changed slots, at clock.now()", () => {
  const initial: readonly CourtSlot[] = [
    slotOn("2026-12-27", "10:00", { spaces: 2 }), // fetched unchanged
    slotOn("2026-12-27", "11:00", { spaces: 2 }), // fetched with 4 spaces
    slotOn("2026-12-27", "12:00", { isOpen: false, spaces: 0 }), // fetched open again
  ];
  const fetched: readonly CourtSlot[] = [
    slotOn("2026-12-27", "10:00", { spaces: 2 }),
    slotOn("2026-12-27", "11:00", { spaces: 4 }),
    slotOn("2026-12-27", "12:00", { spaces: 1 }),
    slotOn("2026-12-27", "13:00"), // new
  ];

  it("saves the changed, reopened and new slots, each once, and skips the unchanged one", async () => {
    const { provider, repository, useCase } = harness({ initial });
    provider.respond("2026-12-27", fetched);

    await useCase.execute(highburyId());

    expect(savedIds(repository)).toEqual([
      "highbury-tennis#2026-12-27#11:00",
      "highbury-tennis#2026-12-27#12:00",
      "highbury-tennis#2026-12-27#13:00",
    ]);
    for (const saved of repository.saves) {
      expect(saved.at).toEqual(NOW);
    }
  });

  it("leaves the stored court-day matching what the provider returned", async () => {
    const { provider, repository, useCase } = harness({ initial });
    provider.respond("2026-12-27", fetched);

    await useCase.execute(highburyId());

    const stored: readonly CourtSlot[] = await repository.listForCourtDay(highburyId(), LondonDate.parse("2026-12-27"));
    expect(stored).toHaveLength(fetched.length);
    for (const slot of fetched) {
      const match: CourtSlot | undefined = stored.find((s: CourtSlot) => s.id.equals(slot.id));
      expect(match?.hasSameStateAs(slot)).toBe(true);
    }
  });

  it("saves nothing on a second run with the same provider responses", async () => {
    const { provider, repository, useCase } = harness();
    provider.respond("2026-12-27", fetched);
    await useCase.execute(highburyId());
    const savesAfterFirstRun: number = repository.saves.length;

    const second: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(repository.saves).toHaveLength(savesAfterFirstRun);
    expect(second.slotsWritten).toBe(0);
  });
});

describe("R6.8 CheckCourtAvailability rejects a court that isn't in the catalogue", () => {
  it("throws a ValidationError before any fetch, read or write", async () => {
    const { journal, provider, useCase } = harness();

    await expect(useCase.execute(CourtId.of("unknown-court"))).rejects.toThrow(ValidationError);

    expect(provider.calls).toEqual([]);
    expect(journal).toEqual([]);
  });
});

describe("R6.9 CheckCourtAvailability returns the court, the dates and the counts", () => {
  it("returns the court ID, the 7 dates in order, all open slots fetched and the number of saves", async () => {
    const { provider, useCase } = harness({ initial: [slotOn("2026-12-28", "10:00")] });
    provider.respond("2026-12-27", [slotOn("2026-12-27", "13:00"), slotOn("2026-12-27", "14:00")]);
    provider.respond("2026-12-28", [slotOn("2026-12-28", "10:00")]); // unchanged: fetched but not written
    provider.respond("2027-01-02", [slotOn("2027-01-02", "18:00")]);

    const result: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    // S05 adds slotsClosed (R13.9); nothing stored vanished, so nothing is closed.
    expect(result).toEqual({
      courtId: "highbury-tennis",
      dates: WEEK,
      slotsFetched: 4,
      slotsWritten: 3,
      slotsClosed: 0,
    });
  });
});

describe("S05 R3.4 CheckCourtAvailability returns the dates in date order whatever order the fetches complete in", () => {
  it("returns the 7 dates in date order when the fetches complete last date first", async () => {
    const { journal, provider, useCase } = harness({ hold: true });
    provider.respond(day(0), [slotOn(day(0), "13:00")]);
    provider.respond(day(6), [slotOn(day(6), "18:00")]);

    const run: Promise<CheckCourtAvailabilityResult> = useCase.execute(highburyId());
    await flush();
    await releaseInOrder(provider, [...WEEK].reverse());
    const result: CheckCourtAvailabilityResult = await run;

    // Each date's read follows its own fetch, so the reads show the completion order really was reversed.
    expect(journal.filter((line: string) => line.startsWith("list "))).toEqual(
      [...WEEK].reverse().map((date: string) => `list highbury-tennis ${date}`),
    );
    expect(result.dates).toEqual(WEEK);
    expect(result).toMatchObject({ slotsFetched: 2, slotsWritten: 2, slotsClosed: 0 });
  });
});

describe("S05 R3.5 / D20 CheckCourtAvailability closes the stored open slots of a date with no fetched slots", () => {
  // BetterProvider turns Better's 422 date error into [] (S02 D32), so the use case sees an unreleased date exactly
  // as a date Better lists nothing for.
  it("closes every stored open slot of an empty date and completes without an error", async () => {
    const initial: readonly CourtSlot[] = [
      slotOn(day(6), "10:00"),
      slotOn(day(6), "11:00", { spaces: 4 }),
      slotOn(day(6), "12:00", { isOpen: false, spaces: 0 }),
    ];
    const { repository, useCase } = harness({ initial });

    const result: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(closeCalls(repository)).toEqual([
      [idOn(day(6), "10:00"), NOW.toISOString(), true],
      [idOn(day(6), "11:00"), NOW.toISOString(), true],
    ]);
    expect(repository.saves).toEqual([]);
    expect((await storedSlot(repository, day(6), "10:00")).isOpen).toBe(false);
    expect((await storedSlot(repository, day(6), "11:00")).isOpen).toBe(false);
    expect(result).toEqual({ courtId: "highbury-tennis", dates: WEEK, slotsFetched: 0, slotsWritten: 0, slotsClosed: 2 });
  });
});

describe("S05 R4.3 / AP-02 CheckCourtAvailability saves a stored closed slot that is fetched open", () => {
  it("saves the fetched open slot once at clock.now() and closes nothing", async () => {
    const { provider, repository, useCase } = harness({
      initial: [slotOn(day(1), "12:00", { isOpen: false, spaces: 0 })],
    });
    provider.respond(day(1), [slotOn(day(1), "12:00", { spaces: 2 })]);

    const result: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(repository.saves.map((saved: SavedSlot) => [saved.slot.id.toString(), saved.at.toISOString()])).toEqual([
      [idOn(day(1), "12:00"), NOW.toISOString()],
    ]);
    expect(repository.closes).toEqual([]);
    const stored: CourtSlot = await storedSlot(repository, day(1), "12:00");
    expect({ isOpen: stored.isOpen, spaces: stored.spaces }).toEqual({ isOpen: true, spaces: 2 });
    expect(result).toMatchObject({ slotsFetched: 1, slotsWritten: 1, slotsClosed: 0 });
  });
});

describe("S05 R5.1 / AP-03 CheckCourtAvailability closes a vanished open slot", () => {
  it("closes a stored open slot the provider no longer returns, once, at clock.now(), after reading its court-day", async () => {
    const { journal, provider, repository, useCase } = harness({ initial: [slotOn(day(0), "10:00", { spaces: 2 })] });
    provider.respond(day(0), [slotOn(day(0), "13:00")]);

    const result: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(closeCalls(repository)).toEqual([[idOn(day(0), "10:00"), NOW.toISOString(), true]]);
    expect(journal.indexOf(`close ${idOn(day(0), "10:00")}`)).toBeGreaterThan(
      journal.indexOf(`list highbury-tennis ${day(0)}`),
    );
    expect((await storedSlot(repository, day(0), "10:00")).isOpen).toBe(false);
    expect(savedIds(repository)).toEqual([idOn(day(0), "13:00")]);
    expect(result.slotsClosed).toBe(1);
    expect(result).toMatchObject({ slotsFetched: 1, slotsWritten: 1 });
  });
});

describe("S05 R5.2 / AP-03 CheckCourtAvailability closes only the slots in toClose", () => {
  it("doesn't close a stored closed slot or any fetched slot", async () => {
    const { provider, repository, useCase } = harness({
      initial: [
        slotOn(day(0), "09:00", { isOpen: false, spaces: 0 }), // stored closed, not fetched
        slotOn(day(0), "10:00", { spaces: 2 }), // fetched unchanged
        slotOn(day(0), "11:00", { spaces: 2 }), // fetched with 4 spaces
        slotOn(day(0), "12:00", { isOpen: false, spaces: 0 }), // stored closed, fetched open
      ],
    });
    provider.respond(day(0), [
      slotOn(day(0), "10:00", { spaces: 2 }),
      slotOn(day(0), "11:00", { spaces: 4 }),
      slotOn(day(0), "12:00", { spaces: 1 }),
      slotOn(day(0), "13:00"), // new
    ]);

    const result: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(repository.closes).toEqual([]);
    expect(result).toMatchObject({ slotsFetched: 4, slotsWritten: 3, slotsClosed: 0 });
  });
});

describe("S05 R5.3 / AP-03 CheckCourtAvailability treats a close that resolves false as a lost race", () => {
  it("completes without an error and counts only the close that resolved true", async () => {
    const raced: string = idOn(day(3), "10:00");
    const { repository, useCase } = failingHarness(
      { lostCloseRaces: new Set<string>([raced]) },
      { initial: [slotOn(day(3), "10:00"), slotOn(day(3), "11:00")] },
    );

    const result: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(repository.attempts).toEqual([`close ${raced}`, `close ${idOn(day(3), "11:00")}`]);
    expect(result).toEqual({ courtId: "highbury-tennis", dates: WEEK, slotsFetched: 0, slotsWritten: 0, slotsClosed: 1 });
  });
});

describe("S05 R6.1–R6.4 CheckCourtAvailability checks every other date when one date fails", () => {
  it("R6.1, R6.2 a provider failure on date 3: the other dates are written and closed, date 3 is neither", async () => {
    const failure: Error = new Error("Better returned 503");
    const { journal, provider, repository, useCase } = harness({
      initial: [slotOn(day(0), "09:00"), slotOn(day(2), "09:00")],
    });
    provider.respond(day(0), [slotOn(day(0), "13:00")]);
    provider.respond(day(3), [slotOn(day(3), "13:00"), slotOn(day(3), "14:00")]);
    provider.failOn(day(2), failure);

    const error: CourtCheckError = await courtCheckErrorOf(rejectionOf(useCase.execute(highburyId())));

    expect(error.name).toBe("CourtCheckError");
    expect(error.courtId).toBe("highbury-tennis");
    expect(failedDatesOf(error)).toEqual([day(2)]);
    expect(error.failedDates[0]?.error).toBe(failure);
    expect(error.counts).toEqual({ slotsFetched: 3, slotsWritten: 3, slotsClosed: 1 });
    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual(WEEK);
    expect(journal.filter((line: string) => line.includes(day(2)))).toEqual([`fetch highbury-tennis ${day(2)}`]);
    expect(savedIds(repository).sort()).toEqual([idOn(day(0), "13:00"), idOn(day(3), "13:00"), idOn(day(3), "14:00")]);
    expect(closeCalls(repository)).toEqual([[idOn(day(0), "09:00"), NOW.toISOString(), true]]);
    expect((await storedSlot(repository, day(2), "09:00")).isOpen).toBe(true);
  });

  it("R6.1, R6.2 an AP-01 failure on date 2: no write for date 2, its fetched slots still counted (D13)", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    const { provider, repository, useCase } = failingHarness(
      { list: new Map<string, unknown>([[day(1), failure]]) },
      { initial: [slotOn(day(1), "09:00")] },
    );
    provider.respond(day(0), [slotOn(day(0), "13:00")]);
    provider.respond(day(1), [slotOn(day(1), "13:00"), slotOn(day(1), "14:00")]);
    provider.respond(day(6), [slotOn(day(6), "18:00")]);

    const error: CourtCheckError = await courtCheckErrorOf(rejectionOf(useCase.execute(highburyId())));

    expect(failedDatesOf(error)).toEqual([day(1)]);
    expect(error.failedDates[0]?.error).toBe(failure);
    expect(error.counts).toEqual({ slotsFetched: 4, slotsWritten: 2, slotsClosed: 0 });
    expect(repository.attempts.filter((line: string) => line.includes(day(1)))).toEqual([]);
    expect(savedIds(repository).sort()).toEqual([idOn(day(0), "13:00"), idOn(day(6), "18:00")]);
  });

  it("R6.3 a save failure and a close failure on one date: every other write of that date is still made", async () => {
    const saveFailure: Error = new Error("PutItem throttled");
    const closeFailure: Error = new Error("UpdateItem throttled");
    const { provider, repository, useCase } = failingHarness(
      {
        save: new Map<string, unknown>([[idOn(day(0), "14:00"), saveFailure]]),
        close: new Map<string, unknown>([[idOn(day(0), "09:00"), closeFailure]]),
      },
      { initial: [slotOn(day(0), "09:00"), slotOn(day(0), "10:00")] },
    );
    provider.respond(day(0), [slotOn(day(0), "13:00"), slotOn(day(0), "14:00"), slotOn(day(0), "15:00")]);
    provider.respond(day(4), [slotOn(day(4), "13:00")]);

    const error: CourtCheckError = await courtCheckErrorOf(rejectionOf(useCase.execute(highburyId())));

    expect(repository.attempts.filter((line: string) => line.includes(day(0))).sort()).toEqual([
      `close ${idOn(day(0), "09:00")}`,
      `close ${idOn(day(0), "10:00")}`,
      `save ${idOn(day(0), "13:00")}`,
      `save ${idOn(day(0), "14:00")}`,
      `save ${idOn(day(0), "15:00")}`,
    ]);
    expect(savedIds(repository).sort()).toEqual([idOn(day(0), "13:00"), idOn(day(0), "15:00"), idOn(day(4), "13:00")]);
    expect(closeCalls(repository)).toEqual([[idOn(day(0), "10:00"), NOW.toISOString(), true]]);
    // The first error in call order: the saves are called before the closes (D13).
    expect(failedDatesOf(error)).toEqual([day(0)]);
    expect(error.failedDates[0]?.error).toBe(saveFailure);
    expect(error.counts).toEqual({ slotsFetched: 4, slotsWritten: 3, slotsClosed: 1 });
  });

  it("R6.3 a close failure alone fails its date, and that date's save is still made", async () => {
    const closeFailure: Error = new Error("UpdateItem throttled");
    const { provider, repository, useCase } = failingHarness(
      { close: new Map<string, unknown>([[idOn(day(5), "09:00"), closeFailure]]) },
      { initial: [slotOn(day(5), "09:00")] },
    );
    provider.respond(day(5), [slotOn(day(5), "13:00")]);

    const error: CourtCheckError = await courtCheckErrorOf(rejectionOf(useCase.execute(highburyId())));

    expect(savedIds(repository)).toEqual([idOn(day(5), "13:00")]);
    expect(failedDatesOf(error)).toEqual([day(5)]);
    expect(error.failedDates[0]?.error).toBe(closeFailure);
    expect(error.counts).toEqual({ slotsFetched: 1, slotsWritten: 1, slotsClosed: 0 });
  });

  it("R6.4 two dates failing in reverse date order are reported in date order, each with its own error", async () => {
    const earlier: Error = new Error("Better returned 503");
    const later: Error = new Error("Better timed out");
    const { provider, repository, useCase } = harness({ hold: true });
    provider.failOn(day(1), earlier);
    provider.failOn(day(4), later);
    provider.respond(day(5), [slotOn(day(5), "13:00")]);

    const rejection: Promise<unknown> = rejectionOf(useCase.execute(highburyId()));
    await flush();
    // Date 5 fails before date 2.
    await releaseInOrder(provider, [...WEEK].reverse());
    const error: CourtCheckError = await courtCheckErrorOf(rejection);

    expect(error.name).toBe("CourtCheckError");
    expect(error.courtId).toBe("highbury-tennis");
    expect(failedDatesOf(error)).toEqual([day(1), day(4)]);
    expect(error.failedDates[0]?.error).toBe(earlier);
    expect(error.failedDates[1]?.error).toBe(later);
    expect(error.counts).toEqual({ slotsFetched: 1, slotsWritten: 1, slotsClosed: 0 });
    expect(savedIds(repository)).toEqual([idOn(day(5), "13:00")]);
  });

  it("R6.4 throws only after every date has finished: a held healthy date keeps the check pending", async () => {
    const failure: Error = new Error("Better returned 503");
    const { journal, provider, useCase } = harness({ hold: true });
    provider.failOn(day(0), failure);
    provider.respond(day(6), [slotOn(day(6), "18:00")]);

    let settled: boolean = false;
    const rejection: Promise<unknown> = rejectionOf(
      useCase.execute(highburyId()).finally(() => {
        settled = true;
      }),
    );
    await flush();
    await releaseInOrder(provider, WEEK.slice(0, 6));

    expect(settled).toBe(false);
    expect(journal).not.toContain(`list highbury-tennis ${day(6)}`);

    provider.release(day(6));
    const error: CourtCheckError = await courtCheckErrorOf(rejection);

    expect(journal).toContain(`save ${idOn(day(6), "18:00")}`);
    expect(failedDatesOf(error)).toEqual([day(0)]);
    expect(error.counts).toEqual({ slotsFetched: 1, slotsWritten: 1, slotsClosed: 0 });
  });
});

describe("S05 R5.6 CheckCourtAvailability changes nothing on a repeated check", () => {
  it("makes no save and no close on a second run with the same responses and clock after a run that closed a slot", async () => {
    const { provider, repository, useCase } = harness({ initial: [slotOn(day(0), "10:00")] });
    provider.respond(day(0), [slotOn(day(0), "13:00")]);
    await useCase.execute(highburyId());
    expect(repository.saves).toHaveLength(1);
    expect(repository.closes).toHaveLength(1);

    const second: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(repository.saves).toHaveLength(1);
    expect(repository.closes).toHaveLength(1);
    expect(second.slotsWritten).toBe(0);
    expect(second.slotsClosed).toBe(0);
  });
});

describe("S05 R6.6 CheckCourtAvailability does the same work on the other dates when one date fails", () => {
  // Every date has a slot that vanishes, a slot whose spaces change, a stored closed slot and a new slot.
  function scenario(failOnDate3: boolean): Harness {
    const initial: CourtSlot[] = WEEK.flatMap((date: string) => [
      slotOn(date, "09:00"),
      slotOn(date, "10:00", { spaces: 2 }),
      slotOn(date, "11:00", { isOpen: false, spaces: 0 }),
    ]);
    const built: Harness = harness({ initial });
    for (const date of WEEK) {
      built.provider.respond(date, [slotOn(date, "10:00", { spaces: 4 }), slotOn(date, "13:00")]);
    }
    if (failOnDate3) {
      built.provider.failOn(day(2), new Error("Better returned 503"));
    }
    return built;
  }

  function writes(repository: InMemorySlotRepository): string[] {
    return [
      ...repository.saves.map((saved: SavedSlot) => `save ${saved.slot.id.toString()} ${saved.at.toISOString()}`),
      ...repository.closes.map((call: ClosedSlot) => `close ${call.slotId.toString()} ${call.at.toISOString()} ${call.closed}`),
    ].sort();
  }

  it("with date 3 failing at fetch, makes exactly the saves and closes of the no-failure run on the other 6 dates", async () => {
    const healthy: Harness = scenario(false);
    await healthy.useCase.execute(highburyId());
    const failing: Harness = scenario(true);
    await expect(failing.useCase.execute(highburyId())).rejects.toBeInstanceOf(CourtCheckError);

    const expected: string[] = writes(healthy.repository).filter((line: string) => !line.includes(day(2)));
    expect(expected).toHaveLength(6 * 3);
    expect(writes(failing.repository)).toEqual(expected);
  });
});
