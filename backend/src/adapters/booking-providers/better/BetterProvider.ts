import type { BookingProvider } from "../../../application/ports/BookingProvider";
import type { BetterVenue, Court } from "../../../domain/courts/Court";
import { ValidationError } from "../../../domain/shared/errors";
import type { LondonDate } from "../../../domain/shared/LondonDate";
import { CourtSlot } from "../../../domain/slots/CourtSlot";
import { SlotId } from "../../../domain/slots/SlotId";
import type { BetterSlot } from "./betterApi";
import type { BetterApiClient } from "./BetterApiClient";

// "£" then whole pounds, a point and exactly two pence digits, as Better formats prices ("£12.85").
const PRICE: RegExp = /^£(\d+)\.(\d{2})$/;

/** Better availability as domain slots: only the bookable entries, all open (BookingProvider port). */
export class BetterProvider implements BookingProvider {
  constructor(private readonly client: BetterApiClient) {}

  async fetchAvailability(court: Court, date: LondonDate): Promise<readonly CourtSlot[]> {
    // Court.venue is a union since S12, so a wiring mistake fails loudly here instead of calling Better with no slugs.
    const venue: Court["venue"] = court.venue;
    if (venue.system !== "better") {
      throw new ValidationError(`BetterProvider was given ${court.id.value}, a ${venue.system} court`);
    }
    const entries: readonly BetterSlot[] = await this.client.fetchTimes(venue, date);
    const url: string = bookingUrl(venue, date);
    // Filter before parsing the price, so an odd price on an entry nobody can book can't fail the court.
    return entries.filter(isBookable).map(
      (entry: BetterSlot): CourtSlot =>
        CourtSlot.create({
          id: SlotId.of(court.id, date, entry.starts_at.format_24_hour),
          isOpen: true,
          spaces: entry.spaces,
          costPence: parsePence(entry.price.formatted_amount),
          bookingUrl: url,
        }),
    );
  }
}

/** The Better page where the court's slots for `date` are booked. */
export function bookingUrl(venue: BetterVenue, date: LondonDate): string {
  return (
    `https://bookings.better.org.uk/location/${encodeURIComponent(venue.venueSlug)}` +
    `/${encodeURIComponent(venue.activitySlug)}/${date.toString()}/by-time`
  );
}

/**
 * bookingUrl with "{date}" where the date goes, for the SPA to fill in per notification (S10 R2.5). Kept beside
 * bookingUrl and built the same way, so Property 9 catches the two drifting apart.
 */
export function bookingUrlTemplate(venue: BetterVenue): string {
  return (
    `https://bookings.better.org.uk/location/${encodeURIComponent(venue.venueSlug)}` +
    `/${encodeURIComponent(venue.activitySlug)}/{date}/by-time`
  );
}

/** "£12.85" → 1285. Anything else throws ValidationError naming the value (R5.6); legacy read it as 0 pence. */
export function parsePence(formatted: string): number {
  const match: RegExpExecArray | null = PRICE.exec(formatted);
  const pounds: number = Number(match?.[1]);
  const pence: number = Number(match?.[2]);
  // Integer arithmetic on the two parts, not parseFloat × 100, so "£0.29" is exactly 29 (D12).
  const total: number = pounds * 100 + pence;
  if (match === null || !Number.isSafeInteger(total)) {
    throw new ValidationError(`Unrecognised Better price ${JSON.stringify(formatted)}: expected £<pounds>.<pp>`);
  }
  return total;
}

/**
 * The legacy rule (isAvailable in legacy/lambda/src/betterClient.ts): status BOOK with at least one space. A null
 * status (an entry Better can't book yet, S06 D1) fails the equality like FULL does, so it needs no branch, and its
 * price is never parsed (R1.3).
 */
function isBookable(entry: BetterSlot): boolean {
  return entry.action_to_show.status === "BOOK" && entry.spaces > 0;
}
