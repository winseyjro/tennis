import type { Court } from "../../domain/courts/Court";
import { bookingUrlTemplate as betterBookingUrlTemplate } from "./better/BetterProvider";

/**
 * The booking template GET /courts sends for a court (S10 R2.5), chosen by its booking system (S12 R17.1). A ClubSpark
 * court's is its LTA Play page as it stands, because that page has no known date parameter (S12 D13, design Q8).
 */
export function bookingUrlTemplate(venue: Court["venue"]): string {
  switch (venue.system) {
    case "better":
      return betterBookingUrlTemplate(venue);
    case "clubspark":
      return venue.bookingPageUrl;
  }
}
