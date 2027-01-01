// Feature: 02-walking-skeleton, Property 6: Better parsing keeps exactly the bookable slots
// **Validates: Requirements 5.2, 5.3**
import * as fc from "fast-check";

import { BetterApiClient } from "../../../../../src/adapters/booking-providers/better/BetterApiClient";
import { BetterProvider, parsePence } from "../../../../../src/adapters/booking-providers/better/BetterProvider";
import type { BetterVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import {
  dateString,
  entry,
  formatPounds,
  isBookable,
  slug,
  toWire,
  view,
  type GeneratedEntry,
} from "./betterArbitraries";
import { fakeFetch, forbidLiveFetch, type FakeFetch } from "./betterFixtures";

// Every test here fails if globalThis.fetch is called, so a generated case can never reach Better (R15.1).
forbidLiveFetch();

const RUNS: number = 100; // D20

describe("Property 6: Better parsing keeps exactly the bookable slots (R5.2, R5.3)", () => {
  it("returns one open slot per BOOK entry with spaces > 0, in response order, and nothing else", async () => {
    await fc.assert(
      fc.asyncProperty(
        slug,
        slug,
        slug,
        dateString,
        fc.array(entry, { maxLength: 16 }),
        async (courtId: string, venueSlug: string, activitySlug: string, date: string, entries: GeneratedEntry[]) => {
          const venue: BetterVenue = { system: "better", venueSlug, activitySlug };
          const court: Court = { id: CourtId.of(courtId), displayName: "Generated court", venue, daysAhead: 6, location: { lat: 51.5, lng: -0.1 }, area: "Islington", courtCount: 1 };
          const fake: FakeFetch = fakeFetch({ json: { data: entries.map((e) => toWire(e, date)) } });
          const provider: BetterProvider = new BetterProvider(new BetterApiClient({ fetchImpl: fake.fetchImpl }));

          const slots: readonly CourtSlot[] = await provider.fetchAvailability(court, LondonDate.parse(date));

          // Oracle: costs come from the generated integer pence, not from parsePence, and the URL is a template
          // over the generated slugs (always [a-z0-9-], so encoding is the identity).
          const url: string = `https://bookings.better.org.uk/location/${venueSlug}/${activitySlug}/${date}/by-time`;
          const expected: Record<string, unknown>[] = entries.filter(isBookable).map((e) => ({
            id: `${courtId}#${date}#${e.startTime}`,
            isOpen: true,
            spaces: e.spaces,
            costPence: e.pence,
            bookingUrl: url,
          }));
          expect(slots.map(view)).toStrictEqual(expected);
          expect(fake.requests).toHaveLength(1);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("parsePence reads back any integer pence formatted as £x.yy", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000_000_000 }), (pence: number) => {
        expect(parsePence(formatPounds(pence))).toBe(pence);
      }),
      { numRuns: RUNS },
    );
  });
});
