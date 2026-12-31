import type { BookingProvider } from "../../../application/ports/BookingProvider";
import type { Clock } from "../../../application/ports/Clock";
import type { ClubSparkVenue, Court } from "../../../domain/courts/Court";
import { ValidationError } from "../../../domain/shared/errors";
import { LondonDate } from "../../../domain/shared/LondonDate";
import { CourtSlot } from "../../../domain/slots/CourtSlot";
import { SlotId } from "../../../domain/slots/SlotId";
import type { ClubSparkDay, ClubSparkResource, ClubSparkSession, ClubSparkSessionsResponse } from "./clubsparkApi";
import type { ClubSparkApiClient } from "./ClubSparkApiClient";

// Resource Category 1 is Tennis; mixed venues list padel, netball and others in the same response (D2, I9).
const TENNIS: number = 1;
const DAY_MS: number = 86_400_000;

// Built once: constructing an Intl.DateTimeFormat is far slower than formatting with one. h23, so midnight is "00"
// rather than "24".
const LONDON_TIME: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

interface Start {
  /** Resource IDs, so a court with two sessions covering the same start counts once (R11.1). */
  readonly courts: Set<string>;
  /** Pounds, as ClubSpark sends them. */
  cheapest: number;
}

/** ClubSpark availability as domain slots: the bookable starts of free tennis courts, all open (BookingProvider port). */
export class ClubSparkProvider implements BookingProvider {
  constructor(
    private readonly client: ClubSparkApiClient,
    private readonly clock: Clock,
  ) { }

  async fetchAvailability(court: Court, date: LondonDate): Promise<readonly CourtSlot[]> {
    // Court.venue is a union, so a wiring mistake fails loudly here instead of calling ClubSpark with no venue (R11.5).
    const venue: Court["venue"] = court.venue;
    if (venue.system !== "clubspark") {
      throw new ValidationError(`ClubSparkProvider was given ${court.id.value}, a ${venue.system} court`);
    }

    // One clock read, so the requested range, Day_Offset and Now_Minute all describe the same instant.
    const now: Date = this.clock.now();
    const today: LondonDate = LondonDate.today(now);
    const offset: number = daysBetween(today, date);

    // Every date of a check asks for the same range, so the client's coalescing turns them into one request (D6,
    // R7.1). A date outside it (a check that runs across midnight) asks for itself alone (R7.5).
    const inRange: boolean = offset >= 0 && offset <= court.daysAhead;
    const from: LondonDate = inRange ? today : date;
    const to: LondonDate = inRange ? today.plusDays(court.daysAhead) : date;
    const response: ClubSparkSessionsResponse = await this.client.fetchSessions(venue, from, to);

    const nowMinute: number = londonMinuteOfDay(now);
    // The server returns free sessions outside the booking window, which the booking page hides (D8, I7, I16).
    if (!isWindowOpen(venue, offset, nowMinute)) return [];

    const starts: Map<number, Start> = bookableStarts(response, venue, date, offset === 0 ? nowMinute : 0);
    const url: string = bookingUrl(venue, date);
    return [...starts.entries()]
      .sort(([a]: [number, Start], [b]: [number, Start]) => a - b)
      .map(
        ([minute, start]: [number, Start]): CourtSlot =>
          CourtSlot.create({
            id: SlotId.of(court.id, date, formatMinute(minute)),
            isOpen: true,
            spaces: start.courts.size,
            costPence: Math.round(start.cheapest * 100),
            bookingUrl: url,
          }),
      );
  }
}

/**
 * The page where the public books the venue's courts: its LTA Play page, because signed-out ClubSpark visitors are
 * sent there (D13, I15). The type takes `date` so the signature matches Better's bookingUrl, but the body ignores it
 * until LTA Play is known to take a date (Q8).
 */
export const bookingUrl: (venue: ClubSparkVenue, date: LondonDate) => string = (venue: ClubSparkVenue): string =>
  venue.bookingPageUrl;

/** The booking page's own rule from comp-booking.js (I16, glossary Window_Open). */
function isWindowOpen(venue: ClubSparkVenue, offset: number, nowMinute: number): boolean {
  const limit: number = venue.advancedBookingDays;
  if (offset < 0) return false;
  // 0 means the venue sets no limit (R10.3).
  if (limit === 0) return true;
  if (offset > limit) return false;
  return offset < limit || nowMinute >= venue.releaseMinute;
}

/**
 * Every Bookable_Start on `date` with the free tennis courts behind it and their lowest price (D7, D9). Starts
 * before `earliest` are dropped; it's Now_Minute on Today and 0 otherwise (R9.2).
 */
function bookableStarts(
  response: ClubSparkSessionsResponse,
  venue: ClubSparkVenue,
  date: LondonDate,
  earliest: number,
): Map<number, Start> {
  const wanted: string = date.toString();
  const starts: Map<number, Start> = new Map();
  for (const resource of response.Resources) {
    if (resource.Category !== TENNIS) continue;
    const day: ClubSparkDay | undefined = resource.Days.find((d: ClubSparkDay) => d.Date.slice(0, 10) === wanted);
    for (const session of day?.Sessions ?? []) {
      if (!isFree(session)) continue;
      const cost: number = priceOf(session, venue, date, resource);
      // A venue's minimum booking can be longer than one interval, so a start needs that much free time after it.
      const minLength: number = Math.max(response.MinimumInterval, session.Interval);
      for (let t: number = session.StartTime; t + minLength <= session.EndTime; t += session.Interval) {
        if (t < earliest) continue;
        const start: Start | undefined = starts.get(t);
        if (start === undefined) {
          starts.set(t, { courts: new Set([resource.ID]), cheapest: cost });
        } else {
          start.courts.add(resource.ID);
          start.cheapest = Math.min(start.cheapest, cost);
        }
      }
    }
  }
  return starts;
}

/**
 * Free as the booking page decides it: bookable capacity and no restrictions, whatever the session's Category or
 * Name (R8.2, I6). Capacity isn't a court count, so any value above 0 is free.
 */
function isFree(session: ClubSparkSession): boolean {
  return session.Capacity > 0 && !hasRestrictions(session.Restrictions);
}

/**
 * Absent, null and empty mean none. Every restriction seen was a non-empty array; anything else non-empty is read as
 * a restriction too, so an unfamiliar shape hides a slot instead of alerting for one that can't be booked.
 */
function hasRestrictions(restrictions: unknown): boolean {
  if (restrictions === undefined || restrictions === null || restrictions === "") return false;
  if (Array.isArray(restrictions)) return restrictions.length > 0;
  if (typeof restrictions === "object") return Object.keys(restrictions).length > 0;
  return true;
}

/** A free session's price. ClubSpark sent one on every free session seen (I14), so a missing one is a contract change. */
function priceOf(session: ClubSparkSession, venue: ClubSparkVenue, date: LondonDate, resource: ClubSparkResource): number {
  if (session.Cost === undefined) {
    throw new ValidationError(
      `ClubSpark session at ${venue.venueIdentifier} on ${date.toString()} for resource ${resource.ID} ` +
      `(${session.StartTime}–${session.EndTime}) is free but has no Cost`,
    );
  }
  return session.Cost;
}

/** Day_Offset: whole days from `from` to `to`. LondonDates hold no zone, so UTC midnight arithmetic is exact. */
function daysBetween(from: LondonDate, to: LondonDate): number {
  return Math.round((Date.parse(`${to.toString()}T00:00:00Z`) - Date.parse(`${from.toString()}T00:00:00Z`)) / DAY_MS);
}

/** Now_Minute: the London wall-clock time of `instant` as minutes after midnight, 0–1439. Seconds are dropped. */
function londonMinuteOfDay(instant: Date): number {
  const parts: Intl.DateTimeFormatPart[] = LONDON_TIME.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p: Intl.DateTimeFormatPart) => p.type === type)?.value);
  return part("hour") * 60 + part("minute");
}

/** 570 → "09:30". */
function formatMinute(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}
