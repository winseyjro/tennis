// The Better response arbitraries of S02 Property 6, shared so S06 Property 1 generates the same responses.
import * as fc from "fast-check";

import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";

const SLUG_CHARS: readonly string[] = [..."abcdefghijklmnopqrstuvwxyz0123456789-"];
export const slug: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...SLUG_CHARS),
  minLength: 1,
  maxLength: 40,
});

/** Dates 2000–2100 as strings, so the oracle builds URLs and IDs from text, not from LondonDate. */
export const dateString: fc.Arbitrary<string> = fc
  .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 11, 31) })
  .map((ms: number): string => new Date(ms).toISOString().slice(0, 10));

export const startTime: fc.Arbitrary<string> = fc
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
export function formatPounds(pence: number): string {
  return `£${Math.floor(pence / 100)}.${String(pence % 100).padStart(2, "0")}`;
}

export interface GeneratedEntry {
  readonly startTime: string;
  readonly status: string;
  readonly spaces: number;
  readonly pence: number;
  /** A price that isn't £x.yy, used only on entries that aren't bookable: the provider must not parse those. */
  readonly oddPrice: string | undefined;
  /** Extra fields that real responses carry and the schema strips. */
  readonly extra: boolean;
}

export const entry: fc.Arbitrary<GeneratedEntry> = fc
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

export function isBookable(e: GeneratedEntry): boolean {
  return e.status === "BOOK" && e.spaces > 0;
}

/** The JSON Better would send for one entry. Plain object literals, not fc.record output (null prototypes). */
export function toWire(e: GeneratedEntry, date: string): Record<string, unknown> {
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

export function view(slot: CourtSlot): Record<string, unknown> {
  return {
    id: slot.id.toString(),
    isOpen: slot.isOpen,
    spaces: slot.spaces,
    costPence: slot.costPence,
    bookingUrl: slot.bookingUrl,
  };
}
