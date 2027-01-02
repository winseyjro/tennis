import { z } from "zod";

/**
 * One entry of the Better `/v2/times` response, cut down to the five fields the adapter reads. Better sends many
 * more (ends_at, composite_key, restrictions, booking, …); they are stripped, so a change to them can't fail a court
 * check (design Data Models).
 */
export interface BetterSlot {
  readonly starts_at: { readonly format_24_hour: string };
  /** null when Better lists the entry but it can't be booked yet; a missing key is read as null (S06 D1). */
  readonly action_to_show: { readonly status: string | null };
  readonly spaces: number;
  /** Not checked here: only BOOK entries are priced, by BetterProvider.parsePence (R5.6). */
  readonly price: { readonly formatted_amount: string };
  readonly date: string;
}

export interface BetterTimesResponse {
  readonly data: readonly BetterSlot[];
}

// The same rule as SlotId's start time, so a start time that passes here can't fail SlotId.of later.
const START_TIME: RegExp = /^([01]\d|2[0-3]):[0-5]\d$/;
// Shape only. BetterApiClient compares each entry's date with the requested date, which also rules out impossible
// dates, so LondonDate.parse isn't needed here.
const DATE: RegExp = /^\d{4}-\d{2}-\d{2}$/;

const BetterSlotSchema: z.ZodType<BetterSlot> = z.object({
  starts_at: z.object({ format_24_hour: z.string().regex(START_TIME, "must be HH:mm from 00:00 to 23:59") }),
  // A missing action_to_show, or a status that is a number, object or anything but a string or null, still fails
  // with its path, as before (R1.4). The default fills a missing key only, never a present non-string value.
  action_to_show: z.object({ status: z.string().nullable().default(null) }),
  spaces: z.number().int().nonnegative(),
  price: z.object({ formatted_amount: z.string() }),
  date: z.string().regex(DATE, "must be YYYY-MM-DD"),
});

/** The Better times response body. Objects are non-strict (Zod's default), so unknown fields are stripped. */
export const BetterTimesResponse: z.ZodType<BetterTimesResponse> = z.object({
  data: z.array(BetterSlotSchema),
});

/**
 * The part of Better's 422 body that marks a date outside the bookable window, recorded live on 2026-12-26 for
 * today + 6 when that was still outside the window (task 13.1): `{ "message": …, "data": "", "errors": { "date": [ "The date
 * should be within the valid days you are able to view." ] }, "status": 422 }`. Only a non-empty `errors.date` list
 * of strings counts (D32); the message text isn't matched, so a reworded message still counts.
 */
export const BetterDateNotViewable: z.ZodType<{ readonly errors: { readonly date: readonly string[] } }> = z.object({
  errors: z.object({ date: z.array(z.string()).min(1) }),
});
