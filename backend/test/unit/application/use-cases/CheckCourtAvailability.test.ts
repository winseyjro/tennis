import type { BookingProvider } from "../../../../src/application/ports/BookingProvider";
import type { BookingProviders } from "../../../../src/application/ports/BookingProviders";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { FakeBookingProvider, type FetchCall } from "../../../fakes/FakeBookingProvider";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemorySlotRepository, type SavedSlot } from "../../../fakes/InMemorySlotRepository";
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

function slotOn(date: string, startTime: string, overrides: SlotOverrides = {}): CourtSlot {
  return buildSlot({ ...overrides, courtId: "highbury-tennis", date, startTime });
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
function harness(options: { initial?: readonly CourtSlot[]; now?: Date; repository?: InMemorySlotRepository } = {}): Harness {
  const journal: string[] = [];
  const provider: FakeBookingProvider = new FakeBookingProvider({ journal });
  const repository: InMemorySlotRepository =
    options.repository ?? new InMemorySlotRepository({ journal, initial: options.initial });
  const providerLookups: Court[] = [];
  const providers: BookingProviders = {
    forCourt: (court: Court): BookingProvider => {
      providerLookups.push(court);
      return provider;
    },
  };
  const useCase: CheckCourtAvailability = new CheckCourtAvailability(
    new CourtCatalogue([HIGHBURY, OTHER]),
    providers,
    repository,
    new FixedClock(options.now ?? NOW),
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

describe("R6.2 CheckCourtAvailability fetches the 7 London dates in order for the catalogue court", () => {
  it("fetches today's London date and the next 6, one call each, in date order", async () => {
    const { provider, useCase } = harness();

    await useCase.execute(highburyId());

    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual(WEEK);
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

describe("R6.3 / AP-01 CheckCourtAvailability reads each stored court-day before writing it", () => {
  it("for every date: fetches, then reads that court-day, then writes its changes, before the next date", async () => {
    const { journal, provider, useCase } = harness();
    provider.respond(WEEK[0] as string, [slotOn("2026-12-27", "13:00"), slotOn("2026-12-27", "14:00")]);
    provider.respond(WEEK[2] as string, [slotOn("2026-12-29", "09:00")]);

    await useCase.execute(highburyId());

    expect(journal).toEqual([
      "fetch highbury-tennis 2026-12-27",
      "list highbury-tennis 2026-12-27",
      "save highbury-tennis#2026-12-27#13:00",
      "save highbury-tennis#2026-12-27#14:00",
      "fetch highbury-tennis 2026-12-28",
      "list highbury-tennis 2026-12-28",
      "fetch highbury-tennis 2026-12-29",
      "list highbury-tennis 2026-12-29",
      "save highbury-tennis#2026-12-29#09:00",
      ...WEEK.slice(3).flatMap((date: string) => [`fetch highbury-tennis ${date}`, `list highbury-tennis ${date}`]),
    ]);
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

// S03 criteria are prefixed "S03" because this file uses S02's requirement numbers. SlotChangeDetector now returns
// toClose, but the deployed worker must not apply it until S05 adds AP-03 and dynamodb:UpdateItem (D14).
describe("S03 R24.2 CheckCourtAvailability ignores toClose until S05", () => {
  it("leaves a stored open slot the provider no longer returns open, and writes nothing for it", async () => {
    const vanished: CourtSlot = slotOn("2026-12-27", "10:00", { spaces: 2 });
    const { journal, provider, repository, useCase } = harness({ initial: [vanished] });
    provider.respond("2026-12-27", [slotOn("2026-12-27", "13:00")]);

    const result: CheckCourtAvailabilityResult = await useCase.execute(highburyId());

    expect(savedIds(repository)).toEqual(["highbury-tennis#2026-12-27#13:00"]);
    expect(journal.filter((line: string) => !line.startsWith("fetch ") && !line.startsWith("list "))).toEqual([
      "save highbury-tennis#2026-12-27#13:00",
    ]);
    const stored: readonly CourtSlot[] = await repository.listForCourtDay(highburyId(), LondonDate.parse("2026-12-27"));
    expect(stored.find((s: CourtSlot) => s.id.equals(vanished.id))).toBe(vanished);
    expect(result.slotsWritten).toBe(1);
  });
});

describe("R6.7 CheckCourtAvailability stops and rethrows on a provider or repository error", () => {
  it("rethrows a provider error at date 3, keeps dates 1-2 saved and fetches no later date", async () => {
    const { provider, repository, useCase } = harness();
    const failure: Error = new Error("Better returned 503");
    provider.respond(WEEK[0] as string, [slotOn(WEEK[0] as string, "13:00")]);
    provider.respond(WEEK[1] as string, [slotOn(WEEK[1] as string, "13:00")]);
    provider.respond(WEEK[3] as string, [slotOn(WEEK[3] as string, "13:00")]);
    provider.failOn(WEEK[2] as string, failure);

    await expect(useCase.execute(highburyId())).rejects.toBe(failure);

    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual(WEEK.slice(0, 3));
    expect(savedIds(repository)).toEqual(["highbury-tennis#2026-12-27#13:00", "highbury-tennis#2026-12-28#13:00"]);
  });

  it("rethrows a repository error at date 2 and fetches no later date", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    // Fails AP-01 for the second date only; the in-memory behaviour is otherwise unchanged.
    class FailingOnSecondDay extends InMemorySlotRepository {
      override listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
        return date.toString() === WEEK[1] ? Promise.reject(failure) : super.listForCourtDay(courtId, date);
      }
    }
    const { provider, useCase } = harness({ repository: new FailingOnSecondDay() });

    await expect(useCase.execute(highburyId())).rejects.toBe(failure);

    expect(provider.calls.map((call: FetchCall) => call.date.toString())).toEqual(WEEK.slice(0, 2));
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

    expect(result).toEqual({ courtId: "highbury-tennis", dates: WEEK, slotsFetched: 4, slotsWritten: 3 });
  });
});
