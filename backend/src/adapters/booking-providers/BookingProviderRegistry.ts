import type { BookingProvider } from "../../application/ports/BookingProvider";
import type { BookingProviders } from "../../application/ports/BookingProviders";
import type { BookingSystem, Court } from "../../domain/courts/Court";

/** Looks up a court's provider by its booking system. The Record type makes composition supply one per system. */
export class BookingProviderRegistry implements BookingProviders {
  constructor(private readonly providers: Readonly<Record<BookingSystem, BookingProvider>>) {}

  forCourt(court: Court): BookingProvider {
    return this.providers[court.venue.system];
  }
}
