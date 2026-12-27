import type { Court } from "../../domain/courts/Court";
import type { BookingProvider } from "./BookingProvider";

/** Picks the provider for a court's booking system, so use cases never branch on `venue.system`. */
export interface BookingProviders {
  /** The provider for court.venue.system. */
  forCourt(court: Court): BookingProvider;
}
