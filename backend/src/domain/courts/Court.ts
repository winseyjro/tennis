import type { CourtId } from "./CourtId";

export type BookingSystem = "better"; // "clubspark" arrives with the first ClubSpark court

/** Where a Better court is booked: the two slugs in the Better API and booking URLs. */
export interface BetterVenue {
  readonly system: "better";
  readonly venueSlug: string; // e.g. "islington-tennis-centre"
  readonly activitySlug: string; // e.g. "highbury-tennis"
}

export interface Court {
  readonly id: CourtId;
  readonly displayName: string;
  readonly venue: BetterVenue; // becomes a union once a second booking system exists
}
