import type { CourtId } from "./CourtId";
export type BookingSystem = "better" | "clubspark";
/** Where a Better court is booked: the two slugs in the Better API and booking URLs. */
export interface BetterVenue {
  readonly system: "better";
  readonly venueSlug: string; // e.g. "islington-tennis-centre"
  readonly activitySlug: string; // e.g. "highbury-tennis"
}
/** A ClubSpark venue on clubspark.lta.org.uk, with the booking window its Guest role sees (S12 D4, D13). */
export interface ClubSparkVenue {
  readonly system: "clubspark";
  /** The path segment on clubspark.lta.org.uk, case as ClubSpark spells it: "brockwellpark", "WimbledonPark". */
  readonly venueIdentifier: string;
  /** The Guest role's AdvancedBookingPeriod, in days (investigation I16). 0 means no limit. */
  readonly advancedBookingDays: number;
  /** NewDayBookingAvailabilityTime: minutes after midnight, London time, when the newest day opens (I16). */
  readonly releaseMinute: number;
  /**
   * The venue's LTA Play page, where the public books (I15, D13):
   * https://www.lta.org.uk/play/book-a-tennis-court/courts/…
   */
  readonly bookingPageUrl: string;
}
export interface Court {
  readonly id: CourtId;
  readonly displayName: string;
  readonly venue: BetterVenue | ClubSparkVenue;
  /** The last date checked is today + daysAhead (S12 D5). */
  readonly daysAhead: number;
  /** WGS84, 5 decimal places. Used only to sort courts by distance in the finder (S17 D2). */
  readonly location: { readonly lat: number; readonly lng: number };
  /** London borough, e.g. "Islington". */
  readonly area: string;
  /** Courts at the court's venue. Informational only: never drives matching or polling (S17 R1.4). */
  readonly courtCount: number;
}
