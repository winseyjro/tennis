import { z } from "zod";

import { CourtId } from "../../../domain/courts/CourtId";
import { LondonDate } from "../../../domain/shared/LondonDate";
import { courtDate } from "./courtAvailabilityKeys";

/**
 * One stored CourtAvailability item (DATA_MODEL.md §3.3). This file is the only place its attribute names live
 * (SOFTWARE_ARCHITECTURE.md §6.1).
 */
export interface CourtAvailabilityItem {
  /** Partition key, `<courtId>#<YYYY-MM-DD>`. */
  courtDate: string;
  /** Sort key, `HH:mm`. */
  startTime: string;
  courtId: string;
  date: string;
  available: boolean;
  spaces: number;
  /** Pounds, at most two decimal places (D12). */
  cost: number;
  bookingUrl: string;
  /** Epoch seconds. */
  ttl: number;
  /** ISO 8601 UTC. */
  updatedAt: string;
}

// The same rule as SlotId's start time, since the sort key is the slot's start time.
const START_TIME: RegExp = /^([01]\d|2[0-3]):[0-5]\d$/;

/** True when `parse` accepts the value. Reuses the domain's rules so the stored and domain formats can't drift. */
function accepts(parse: (value: string) => unknown): (value: string) => boolean {
  return (value: string): boolean => {
    try {
      parse(value);
      return true;
    } catch {
      return false;
    }
  };
}

const isCourtId: (value: string) => boolean = accepts(CourtId.of);
const isLondonDate: (value: string) => boolean = accepts(LondonDate.parse);

/** At most two decimal places, allowing for binary floating point (0.29 is stored as 0.28999…). */
function hasWholePence(pounds: number): boolean {
  const pence: number = pounds * 100;
  return Math.abs(pence - Math.round(pence)) < 1e-6;
}

/**
 * Parsed on every read, including stream images (rule 3, D13). Strict, so a hand-edited or legacy-shaped item
 * (`endTime`, `costPence`, `lastSeen`, `checkRunId`) fails loudly instead of being read with fields dropped.
 */
export const CourtAvailabilityItem: z.ZodType<CourtAvailabilityItem> = z
  .object({
    courtDate: z.string(),
    startTime: z.string().regex(START_TIME, "must be HH:mm from 00:00 to 23:59"),
    courtId: z.string().refine(isCourtId, "must be 1-64 lowercase letters, digits or hyphens"),
    date: z.string().refine(isLondonDate, "must be a calendar date in YYYY-MM-DD form"),
    available: z.boolean(),
    spaces: z.number().int().nonnegative(),
    cost: z.number().nonnegative().refine(hasWholePence, "must be pounds with at most 2 decimal places"),
    bookingUrl: z.url({ protocol: /^https$/, error: "must be an https URL" }),
    ttl: z.number().int().nonnegative(),
    // Z only, no offset: toItem always writes toISOString().
    updatedAt: z.iso.datetime({ error: "must be an ISO 8601 UTC timestamp" }),
  })
  .strict()
  // Zod still runs this when a field check above failed (those issues don't abort), so an invalid courtId or date
  // is left to its own issue here instead of being reported twice.
  .refine(
    (item: { courtDate: unknown; courtId: unknown; date: unknown }): boolean => {
      // typeof first: a missing attribute arrives here as undefined, and RegExp.test(undefined) tests "undefined".
      if (typeof item.courtId !== "string" || typeof item.date !== "string") return true;
      if (!isCourtId(item.courtId) || !isLondonDate(item.date)) return true;
      return item.courtDate === courtDate(CourtId.of(item.courtId), LondonDate.parse(item.date));
    },
    { path: ["courtDate"], message: "must equal <courtId>#<date>" },
  );
