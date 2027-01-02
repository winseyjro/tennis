// S19 Part B: CheckCourtAvailability asks only for datesToCheck(court, now). The 22:00 switch is taken from the dev
// worker's logs, so these tests say "from the 22:00 run", not a verified release minute.
import type { BookingProvider } from "../../../../src/application/ports/BookingProvider";
import type { BookingProviders } from "../../../../src/application/ports/BookingProviders";
import { CheckCourtAvailability } from "../../../../src/application/use-cases/CheckCourtAvailability";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { FakeBookingProvider } from "../../../fakes/FakeBookingProvider";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";
import { buildSlot } from "../../domain/slots/buildSlot";
import { testCourt } from "../courts";

const COURT: Court = { ...testCourt("highbury-tennis"), daysAhead: 5, extraDayFrom: "22:00" };
// 12:00 UTC on 27 December is 12:00 in London (GMT). today + 5 is 2027-01-01 and today + 6 is 2027-01-02.
const DAYTIME: Date = new Date("2026-12-27T12:00:00Z");
const FROM_22: Date = new Date("2026-12-27T22:00:00Z");
const SIX: readonly string[] = ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];
const SEVEN: readonly string[] = [...SIX, "2027-01-02"];

function slotOn(date: string, startTime: string): CourtSlot {
  return buildSlot({ courtId: "highbury-tennis", date, startTime });
}

function harness(now: Date, initial: readonly CourtSlot[] = []) {
  const journal: string[] = [];
  const provider: FakeBookingProvider = new FakeBookingProvider({ journal });
  const repository: InMemorySlotRepository = new InMemorySlotRepository({ journal, initial });
  const providers: BookingProviders = { forCourt: (): BookingProvider => provider };
  const useCase: CheckCourtAvailability = new CheckCourtAvailability(
    new CourtCatalogue([COURT]),
    providers,
    repository,
    new FixedClock(now),
  );
  return { journal, provider, repository, useCase };
}

const ID: () => CourtId = () => CourtId.of("highbury-tennis");

describe("S19 R7.3, R7.4, R7.5, R7.9 CheckCourtAvailability requests exactly datesToCheck", () => {
  it("S19 R7.4 at 12:00 London asks for 6 dates and never for today + 6", async () => {
    const { provider, useCase } = harness(DAYTIME);
    const result = await useCase.execute(ID());
    expect(provider.calls.map((call) => call.date.toString())).toEqual(SIX);
    expect(provider.calls.map((call) => call.date.toString())).not.toContain("2027-01-02");
    expect(result.dates).toEqual(SIX);
  });

  it("S19 R7.5 from the 22:00 run asks for 7 dates, ending at today + 6", async () => {
    const { provider, useCase } = harness(FROM_22);
    const result = await useCase.execute(ID());
    expect(provider.calls.map((call) => call.date.toString())).toEqual(SEVEN);
    expect(result.dates).toEqual(SEVEN);
  });

  it("S19 R7.3 reads the clock once per check", async () => {
    let reads = 0;
    const provider: FakeBookingProvider = new FakeBookingProvider();
    const useCase: CheckCourtAvailability = new CheckCourtAvailability(
      new CourtCatalogue([COURT]),
      { forCourt: (): BookingProvider => provider },
      new InMemorySlotRepository(),
      // The first read is before 22:00 and later ones are after, so a second read would change the date list.
      { now: (): Date => (reads++ === 0 ? new Date("2026-12-27T21:59:59Z") : FROM_22) },
    );
    await useCase.execute(ID());
    expect(provider.calls).toHaveLength(6);
  });
});

describe("S19 R7.7 a date the check did not request is never written or closed", () => {
  it("leaves a stored open slot on today + 6 alone before the 22:00 run", async () => {
    const stale: CourtSlot = slotOn("2027-01-02", "12:00");
    const { journal, repository, useCase } = harness(DAYTIME, [stale]);
    await useCase.execute(ID());
    expect(repository.closes).toEqual([]);
    expect(repository.saves).toEqual([]);
    expect(journal.filter((line: string) => line.includes("2027-01-02"))).toEqual([]);
  });

  it("still closes a stored open slot on a fetched date that Better now lists as empty", async () => {
    const stored: CourtSlot = slotOn("2026-12-28", "12:00");
    const { repository, useCase } = harness(DAYTIME, [stored]);
    const result = await useCase.execute(ID());
    expect(repository.closes.map((call) => [call.slotId.toString(), call.closed])).toEqual([
      ["highbury-tennis#2026-12-28#12:00", true],
    ]);
    expect(result.slotsClosed).toBe(1);
  });

  it("closes a stored slot on today + 6 when it is fetched empty from the 22:00 run", async () => {
    const stored: CourtSlot = slotOn("2027-01-02", "12:00");
    const { repository, useCase } = harness(FROM_22, [stored]);
    await useCase.execute(ID());
    expect(repository.closes.map((call) => call.slotId.toString())).toEqual(["highbury-tennis#2027-01-02#12:00"]);
  });

  it("writes a slot on today + 6 only from the 22:00 run", async () => {
    const fresh: CourtSlot = slotOn("2027-01-02", "18:00");
    const before = harness(DAYTIME);
    before.provider.respond("2027-01-02", [fresh]);
    await before.useCase.execute(ID());
    expect(before.repository.saves).toEqual([]);

    const after = harness(FROM_22);
    after.provider.respond("2027-01-02", [fresh]);
    await after.useCase.execute(ID());
    expect(after.repository.saves.map((saved) => saved.slot.id.toString())).toEqual([
      "highbury-tennis#2027-01-02#18:00",
    ]);
  });
});
