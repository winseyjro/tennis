// Feature: 06-matching-and-notification, Property 1: Entries that can't be booked yet change nothing
// **Validates: Requirements 1.1, 1.2, 1.3, 1.5**
import * as fc from "fast-check";

import type { BetterSlot } from "../../../../../src/adapters/booking-providers/better/betterApi";
import { BetterApiClient } from "../../../../../src/adapters/booking-providers/better/BetterApiClient";
import { BetterProvider } from "../../../../../src/adapters/booking-providers/better/BetterProvider";
import type { BetterVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import {
  dateString,
  entry,
  formatPounds,
  slug,
  startTime,
  toWire,
  view,
  type GeneratedEntry,
} from "./betterArbitraries";
import { fakeFetch, forbidLiveFetch, type FakeFetch } from "./betterFixtures";

// Every test here fails if globalThis.fetch is called, so a generated case can never reach Better (R2.6).
forbidLiveFetch();

const RUNS: number = 100;

/** An entry Better lists but can't book yet: `{ status: null }` as the logs show, or `{}` with no status key (Q1). */
interface NotBookableYetEntry {
  readonly startTime: string;
  readonly statusKey: "null" | "missing";
  readonly spaces: number;
  readonly price: string;
  readonly extra: boolean;
}

// Prices include ones parsePence rejects, so the property also shows these entries' prices are never parsed.
const anyPrice: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0, max: 100_000 }).map(formatPounds),
  fc.constantFrom("Members only", "£12.8", "12.85", ""),
  fc.string({ maxLength: 12 }),
);

const notBookableYet: fc.Arbitrary<NotBookableYetEntry> = fc
  .tuple(startTime, fc.constantFrom("null", "missing"), fc.integer({ min: 0, max: 10 }), anyPrice, fc.boolean())
  .map(
    ([t, statusKey, spaces, price, extra]: [string, "null" | "missing", number, string, boolean]) => ({
      startTime: t,
      statusKey,
      spaces,
      price,
      extra,
    }),
  );

function notBookableYetWire(e: NotBookableYetEntry, date: string): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    starts_at: { format_24_hour: e.startTime },
    action_to_show: e.statusKey === "null" ? { status: null } : {},
    spaces: e.spaces,
    price: { formatted_amount: e.price },
    date,
  };
  if (e.extra) {
    wire["booking"] = null;
    wire["name"] = "Tennis court";
  }
  return wire;
}

/** One entry of the combined response, tagged so the oracle knows which entries were inserted. */
type Item =
  | { readonly kind: "base"; readonly entry: GeneratedEntry }
  | { readonly kind: "inserted"; readonly entry: NotBookableYetEntry };

// A mixed array puts the inserted entries at any positions, including first, last and runs of them.
const items: fc.Arbitrary<Item[]> = fc.array(
  fc.oneof(
    entry.map((e: GeneratedEntry): Item => ({ kind: "base", entry: e })),
    notBookableYet.map((e: NotBookableYetEntry): Item => ({ kind: "inserted", entry: e })),
  ),
  { maxLength: 24 },
);

function wireOf(item: Item, date: string): Record<string, unknown> {
  return item.kind === "base" ? toWire(item.entry, date) : notBookableYetWire(item.entry, date);
}

describe("Property 1: Entries that can't be booked yet change nothing (R1.1, R1.2, R1.3, R1.5)", () => {
  it("accepts inserted null-status entries as null and returns the same slots as without them", async () => {
    await fc.assert(
      fc.asyncProperty(
        slug,
        slug,
        slug,
        dateString,
        items,
        async (courtId: string, venueSlug: string, activitySlug: string, date: string, mixed: Item[]) => {
          const venue: BetterVenue = { system: "better", venueSlug, activitySlug };
          const court: Court = { id: CourtId.of(courtId), displayName: "Generated court", venue, daysAhead: 6, location: { lat: 51.5, lng: -0.1 }, area: "Islington", courtCount: 1 };
          const londonDate: LondonDate = LondonDate.parse(date);
          const base: Item[] = [];
          for (const item of mixed) {
            if (item.kind === "base") base.push(item);
          }
          const withInserted: unknown = { data: mixed.map((item: Item) => wireOf(item, date)) };
          const without: unknown = { data: base.map((item: Item) => wireOf(item, date)) };

          // R1.1, R1.2: the client resolves, keeps every entry in order, and reads each inserted status as null.
          const clientFetch: FakeFetch = fakeFetch({ json: withInserted });
          const returned: readonly BetterSlot[] = await new BetterApiClient({ fetchImpl: clientFetch.fetchImpl })
            .fetchTimes(venue, londonDate);
          expect(returned).toHaveLength(mixed.length);
          for (let i = 0; i < mixed.length; i++) {
            const item: Item = mixed[i]!;
            const status: string | null = returned[i]!.action_to_show.status;
            expect(status).toBe(item.kind === "inserted" ? null : item.entry.status);
          }

          // R1.3, R1.5: the provider's slots are exactly those for the response without the inserted entries.
          const withFetch: FakeFetch = fakeFetch({ json: withInserted });
          const withoutFetch: FakeFetch = fakeFetch({ json: without });
          const slotsWith: readonly CourtSlot[] = await new BetterProvider(
            new BetterApiClient({ fetchImpl: withFetch.fetchImpl }),
          ).fetchAvailability(court, londonDate);
          const slotsWithout: readonly CourtSlot[] = await new BetterProvider(
            new BetterApiClient({ fetchImpl: withoutFetch.fetchImpl }),
          ).fetchAvailability(court, londonDate);
          expect(slotsWith.map(view)).toStrictEqual(slotsWithout.map(view));
        },
      ),
      { numRuns: RUNS },
    );
  });
});
