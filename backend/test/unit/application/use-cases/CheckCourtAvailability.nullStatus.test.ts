// S06 R1.7 / R3.2: the court check with the real BetterProvider and BetterApiClient over an injected fetch, so a
// Better body holding entries that can't be booked yet is tested end to end through the parsing, not through a fake
// provider. No request reaches the live Better API (R2.6).
import { BetterApiClient, type Fetch } from "../../../../src/adapters/booking-providers/better/BetterApiClient";
import { BetterProvider } from "../../../../src/adapters/booking-providers/better/BetterProvider";
import type { BookingProviders } from "../../../../src/application/ports/BookingProviders";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { FixedClock } from "../../../fakes/FixedClock";
import { type ClosedSlot, InMemorySlotRepository, type SavedSlot } from "../../../fakes/InMemorySlotRepository";
import { fakeFetch, forbidLiveFetch, type FakeFetch } from "../../adapters/booking-providers/better/betterFixtures";
import { buildSlot } from "../../domain/slots/buildSlot";
import { testCourt } from "../courts";

// 20:30 UTC on 12 November is 20:30 in London (GMT): the hour before the 22:00 release, when the newest date of the
// week (today + 6) is where Better lists entries that can't be booked yet.
const NOW: Date = new Date("2026-11-12T20:30:00Z");
const NEWEST_DATE: string = "2026-11-18";
const HIGHBURY: Court = testCourt("highbury-tennis");

forbidLiveFetch();

function entry(startTime: string, status: string | null, spaces: number): Record<string, unknown> {
  return {
    starts_at: { format_24_hour: startTime },
    action_to_show: { status },
    spaces,
    price: { formatted_amount: "£12.85" },
    date: NEWEST_DATE,
  };
}

/**
 * One fakeFetch per date: `bodies[date]` for the dates given and an empty data list for every other date of the
 * week, so each entry's date matches the requested one and the client's date-mismatch check is satisfied.
 */
function fetchByDate(bodies: Readonly<Record<string, unknown>>): Fetch {
  const empty: FakeFetch = fakeFetch({ json: { data: [] } });
  const byDate: Map<string, FakeFetch> = new Map<string, FakeFetch>(
    Object.entries(bodies).map(([date, json]: [string, unknown]): [string, FakeFetch] => [date, fakeFetch({ json })]),
  );
  return (input: string, init: RequestInit): Promise<Response> => {
    const date: string = new URL(input).searchParams.get("date") ?? "";
    return (byDate.get(date) ?? empty).fetchImpl(input, init);
  };
}

function useCaseOver(fetchImpl: Fetch, repository: InMemorySlotRepository): CheckCourtAvailability {
  const provider: BetterProvider = new BetterProvider(new BetterApiClient({ fetchImpl }));
  const providers: BookingProviders = { forCourt: (): BetterProvider => provider };
  return new CheckCourtAvailability(new CourtCatalogue([HIGHBURY]), providers, repository, new FixedClock(NOW));
}

describe("S06 R1.7 a stored open slot whose entry can't be booked yet is closed with AP-03", () => {
  it("closes the 21:00 slot when Better now lists it with status null", async () => {
    const repository: InMemorySlotRepository = new InMemorySlotRepository({
      initial: [buildSlot({ courtId: "highbury-tennis", date: NEWEST_DATE, startTime: "21:00", isOpen: true })],
    });
    const useCase: CheckCourtAvailability = useCaseOver(
      fetchByDate({ [NEWEST_DATE]: { data: [entry("21:00", null, 4)] } }),
      repository,
    );

    const result: CheckCourtAvailabilityResult = await useCase.execute(CourtId.of("highbury-tennis"));

    expect(repository.closes.map((call: ClosedSlot) => [call.slotId.toString(), call.closed])).toEqual([
      [`highbury-tennis#${NEWEST_DATE}#21:00`, true],
    ]);
    expect(repository.saves).toEqual([]);
    const stored: readonly CourtSlot[] = await repository.listForCourtDay(
      CourtId.of("highbury-tennis"),
      LondonDate.parse(NEWEST_DATE),
    );
    expect(stored.map((slot: CourtSlot) => [slot.id.startTime, slot.isOpen])).toEqual([["21:00", false]]);
    expect(result.slotsClosed).toBe(1);
  });
});

describe("S06 R3.2 a body with BOOK, other string statuses and null entries is no failed date", () => {
  it("resolves, and stores only the BOOK slot with spaces", async () => {
    const repository: InMemorySlotRepository = new InMemorySlotRepository();
    const useCase: CheckCourtAvailability = useCaseOver(
      fetchByDate({
        [NEWEST_DATE]: {
          data: [
            entry("18:00", "BOOK", 2),
            entry("19:00", "FULL", 0),
            entry("20:00", "LOGIN", 3),
            entry("21:00", null, 4),
            entry("22:00", null, 0),
          ],
        },
      }),
      repository,
    );

    const result: CheckCourtAvailabilityResult = await useCase.execute(CourtId.of("highbury-tennis"));

    expect(result.dates).toHaveLength(7);
    expect(result.dates[6]).toBe(NEWEST_DATE);
    expect(result.slotsFetched).toBe(1);
    expect(repository.saves.map((saved: SavedSlot) => saved.slot.id.toString())).toEqual([
      `highbury-tennis#${NEWEST_DATE}#18:00`,
    ]);
  });
});
