// Properties 1–4 of the S12 design, over generated GetVenueSessions days. Property 5 (coalescing) is in
// ClubSparkApiClient.test.ts. The oracles are plain loops over the generated data, not the provider's helpers.
import * as fc from "fast-check";

import { ClubSparkApiClient } from "../../../../../src/adapters/booking-providers/clubspark/ClubSparkApiClient";
import { ClubSparkProvider } from "../../../../../src/adapters/booking-providers/clubspark/ClubSparkProvider";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import { FixedClock } from "../../../../fakes/FixedClock";
import { forbidLiveFetch, type FakeFetch } from "../better/betterFixtures";
import { anyScenario, openScenario, toWireBody, type ProviderScenario } from "./clubsparkArbitraries";
import { forbidLiveHttps, servingRange } from "./clubsparkFixtures";

// Every generated case is served by an injected fetch; reaching globalThis.fetch or https.request fails the test
// (R13.1).
forbidLiveFetch();
forbidLiveHttps();

const RUNS: number = 100;

async function slotsFor(s: ProviderScenario): Promise<readonly CourtSlot[]> {
  const fake: FakeFetch = servingRange(toWireBody(s.response, s.date));
  const clock: FixedClock = new FixedClock(s.instant);
  const provider: ClubSparkProvider = new ClubSparkProvider(
    new ClubSparkApiClient({ fetchImpl: fake.fetchImpl, clock }),
    clock,
  );
  return provider.fetchAvailability(s.court, s.date);
}

interface ExpectedStart {
  readonly courts: Set<string>;
  readonly costs: number[];
}

/** Every Bookable_Start of a Free_Session on a Tennis_Resource, with the courts and prices behind it. */
function bookableStarts(s: ProviderScenario): Map<number, ExpectedStart> {
  const starts: Map<number, ExpectedStart> = new Map();
  for (const resource of s.response.resources) {
    if (resource.Category !== 1) continue;
    for (const session of resource.sessions) {
      if (session.Capacity <= 0 || session.restrictions === "some") continue;
      const minLength: number = Math.max(s.response.MinimumInterval, session.Interval);
      for (let t: number = session.StartTime; t + minLength <= session.EndTime; t += session.Interval) {
        const start: ExpectedStart = starts.get(t) ?? { courts: new Set(), costs: [] };
        start.courts.add(resource.ID);
        if (session.Cost !== undefined) start.costs.push(session.Cost);
        starts.set(t, start);
      }
    }
  }
  return starts;
}

/** The booking page's window rule (I16), written out from the glossary's Window_Open. */
function isWindowOpen(s: ProviderScenario): boolean {
  const limit: number = s.venue.advancedBookingDays;
  if (s.offset < 0) return false;
  if (limit !== 0 && s.offset > limit) return false;
  if (limit !== 0 && s.offset === limit && s.nowMinute < s.venue.releaseMinute) return false;
  return true;
}

function minuteOf(startTime: string): number {
  return Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5));
}

describe("Property 1: Every slot is backed by free tennis courts (R8.1, R8.2, R9.1, R11.1)", () => {
  // Feature: 12-clubspark-provider, Property 1: Every slot is backed by free tennis courts
  // **Validates: Requirements 8.1, 8.2, 9.1, 11.1**
  it("gives each slot's start as a Bookable_Start, with spaces = the tennis courts free from it", async () => {
    await fc.assert(
      fc.asyncProperty(openScenario, async (s: ProviderScenario) => {
        const slots: readonly CourtSlot[] = await slotsFor(s);

        const expected: Map<number, ExpectedStart> = bookableStarts(s);
        for (const slot of slots) {
          const start: ExpectedStart | undefined = expected.get(minuteOf(slot.id.startTime));
          expect(start).toBeDefined();
          expect(slot.spaces).toBe(start?.courts.size);
          expect(slot.spaces).toBeGreaterThan(0);
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Property 2: Nothing outside the booking window (R9.2, R10.1, R10.2, R10.3)", () => {
  // Feature: 12-clubspark-provider, Property 2: Nothing outside the booking window
  // **Validates: Requirements 9.2, 10.1, 10.2, 10.3**
  it("returns [] for a date that isn't Window_Open, and no start before now on Today", async () => {
    await fc.assert(
      fc.asyncProperty(anyScenario, async (s: ProviderScenario) => {
        const slots: readonly CourtSlot[] = await slotsFor(s);

        if (!isWindowOpen(s)) expect(slots).toEqual([]);
        if (s.offset === 0) {
          for (const slot of slots) expect(minuteOf(slot.id.startTime)).toBeGreaterThanOrEqual(s.nowMinute);
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Property 3: The price is the cheapest free court's (R11.2)", () => {
  // Feature: 12-clubspark-provider, Property 3: The price is the cheapest free court's
  // **Validates: Requirements 11.2**
  it("gives costPence = round(min Cost × 100) over the free sessions counted at that start", async () => {
    await fc.assert(
      fc.asyncProperty(openScenario, async (s: ProviderScenario) => {
        const slots: readonly CourtSlot[] = await slotsFor(s);

        const expected: Map<number, ExpectedStart> = bookableStarts(s);
        for (const slot of slots) {
          const costs: readonly number[] = expected.get(minuteOf(slot.id.startTime))?.costs ?? [];
          expect(costs.length).toBeGreaterThan(0);
          let cheapest: number = Number.POSITIVE_INFINITY;
          for (const cost of costs) if (cost < cheapest) cheapest = cost;
          expect(slot.costPence).toBe(Math.round(cheapest * 100));
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Property 4: Start times are unique and ascending (R9.3)", () => {
  // Feature: 12-clubspark-provider, Property 4: Start times are unique and ascending
  // **Validates: Requirements 9.3**
  it("gives SlotIds for the court and date, each start once, in ascending order", async () => {
    await fc.assert(
      fc.asyncProperty(openScenario, async (s: ProviderScenario) => {
        const slots: readonly CourtSlot[] = await slotsFor(s);

        for (let i: number = 0; i < slots.length; i++) {
          const slot: CourtSlot = slots[i] as CourtSlot;
          expect(slot.id.courtId.equals(s.court.id)).toBe(true);
          expect(slot.id.date.equals(s.date)).toBe(true);
          expect(slot.id.startTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
          if (i > 0) {
            const previous: CourtSlot = slots[i - 1] as CourtSlot;
            expect(minuteOf(slot.id.startTime)).toBeGreaterThan(minuteOf(previous.id.startTime));
          }
        }
      }),
      { numRuns: RUNS },
    );
  });
});
