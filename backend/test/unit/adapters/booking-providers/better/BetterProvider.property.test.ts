// Feature: 02-walking-skeleton, Property 6: Better parsing keeps exactly the bookable slots
// **Validates: Requirements 5.2, 5.3**
import * as fc from "fast-check";

import { BetterApiClient } from "../../../../../src/adapters/booking-providers/better/BetterApiClient";
import { BetterProvider, parsePence } from "../../../../../src/adapters/booking-providers/better/BetterProvider";
import type { BetterVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import { fakeFetch, forbidLiveFetch, type FakeFetch } from "./betterFixtures";

// Every test here fails if globalThis.fetch is called, so a generated case can never reach Better (R15.1).
forbidLiveFetch();

const RUNS: number = 100; // D20

const SLUG_CHARS: readonly string[] = [..."abcdefghijklmnopqrstuvwxyz0123456789-"];
const slug: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(...SLUG_CHARS), minLength: 1, maxLength: 40 });

/** Dates 2000–2100 as strings, so the oracle builds URLs and IDs from text, not from LondonDate. */
const dateString: fc.Arbitrary<string> = fc
  .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 11, 31) })
  .map((ms: number): string => new Date(ms).toISOString().slice(0, 10));

const startTime: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([h, m]: [number, number]): string => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);

// BOOK is weighted up so most responses hold bookable entries; the others are the statuses Better and legacy know,
// plus a lowercase variant and arbitrary text, none of which is bookable.
const status: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constant("BOOK") },
  { weight: 3, arbitrary: fc.constantFrom("FULL", "LOGIN", "REBOOK", "book") },
  { weight: 1, arbitrary: fc.string({ maxLength: 8 }) },
);

/** Integer pence as Better formats it, built independently of parsePence's regex. */
function formatPounds(pence: number): string {
  return `£${Math.floor(pence / 100)}.${String(pence % 100).padStart(2, "0")}`;
}

interface GeneratedEntry {
  readonly startTime: string;
  readonly status: string;
  readonly spaces: number;
  readonly pence: number;
  /** A price that isn't £x.yy, used only on entries that aren't bookable: the provider must not parse those. */
  readonly oddPrice: string | undefined;
  /** Extra fields that real responses carry and the schema strips. */
  readonly extra: boolean;
}

const entry: fc.Arbitrary<GeneratedEntry> = fc
  .tuple(
    startTime,
    status,
    fc.integer({ min: 0, max: 10 }),
    fc.integer({ min: 0, max: 100_000 }),
    fc.option(fc.constantFrom("Members only", "£12.8", "12.85", ""), { nil: undefined }),
    fc.boolean(),
  )
  .map(
    ([t, s, spaces, pence, oddPrice, extra]: [string, string, number, number, string | undefined, boolean]) => ({
      startTime: t,
      status: s,
      spaces,
      pence,
      oddPrice,
      extra,
    }),
  );

function isBookable(e: GeneratedEntry): boolean {
  return e.status === "BOOK" && e.spaces > 0;
}

/** The JSON Better would send for one entry. Plain object literals, not fc.record output (null prototypes). */
function toWire(e: GeneratedEntry, date: string): Record<string, unknown> {
  const price: string = !isBookable(e) && e.oddPrice !== undefined ? e.oddPrice : formatPounds(e.pence);
  const wire: Record<string, unknown> = {
    starts_at: { format_24_hour: e.startTime },
    action_to_show: { status: e.status },
    spaces: e.spaces,
    price: { formatted_amount: price },
    date,
  };
  if (e.extra) {
    wire["booking"] = null;
    wire["ends_at"] = { format_24_hour: "23:59" };
    wire["name"] = "Tennis court";
  }
  return wire;
}

function view(slot: CourtSlot): Record<string, unknown> {
  return {
    id: slot.id.toString(),
    isOpen: slot.isOpen,
    spaces: slot.spaces,
    costPence: slot.costPence,
    bookingUrl: slot.bookingUrl,
  };
}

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
          const court: Court = { id: CourtId.of(courtId), displayName: "Generated court", venue };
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

  it("parsePence reads back any integer pence formatted as £x.yy", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000_000_000 }), (pence: number) => {
        expect(parsePence(formatPounds(pence))).toBe(pence);
      }),
      { numRuns: RUNS },
    );
  });
});
