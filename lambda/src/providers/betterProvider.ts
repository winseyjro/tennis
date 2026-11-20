/**
 * Better.org.uk booking provider implementation.
 */

import type {
  BookingProvider,
  NormalizedSlot,
  ProviderVenueConfig,
} from "../../types/booking-provider";
import * as betterClient from "../betterClient";

/**
 * Provider for Better.org.uk tennis court bookings.
 */
export class BetterProvider implements BookingProvider {
  readonly name = "Better";

  async fetchAvailability(
    venue: ProviderVenueConfig,
    date: string
  ): Promise<NormalizedSlot[]> {
    if (!venue.activityIdentifier) {
      throw new Error(
        `Better provider requires activityIdentifier for venue ${venue.id}`
      );
    }

    // Fetch all slots for the date
    const slots = await betterClient.fetchSlots(
      venue.venueIdentifier,
      venue.activityIdentifier,
      date
    );

    // Filter to only available slots and normalize
    const availableSlots = slots.filter(betterClient.isAvailable);

    return availableSlots.map((slot) => {
      // Parse price from formatted_amount (e.g., "£12.85" -> 1285 pence)
      const priceMatch = slot.price.formatted_amount.match(/£?(\d+\.?\d*)/);
      const pricePounds = priceMatch ? parseFloat(priceMatch[1]) : 0;
      const costPence = Math.round(pricePounds * 100);

      return {
        courtName: venue.displayName,
        date,
        startTime: slot.starts_at.format_24_hour,
        endTime: slot.ends_at.format_24_hour,
        costPence,
        spaces: slot.spaces,
        bookingUrl: betterClient.buildBookingUrl(
          venue.venueIdentifier,
          venue.activityIdentifier!,
          date
        ),
        metadata: {
          compositeKey: slot.composite_key,
          activityName: slot.name,
        },
      };
    });
  }

  async fetchAvailableDates(venue: ProviderVenueConfig): Promise<string[]> {
    if (!venue.activityIdentifier) {
      throw new Error(
        `Better provider requires activityIdentifier for venue ${venue.id}`
      );
    }

    const dates = await betterClient.fetchAvailableDates(
      venue.venueIdentifier,
      venue.activityIdentifier
    );

    return dates.map((d) => d.raw);
  }
}
