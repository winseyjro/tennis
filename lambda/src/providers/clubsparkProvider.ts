/**
 * ClubSpark LTA booking provider implementation.
 */

import type {
  BookingProvider,
  NormalizedSlot,
  ProviderVenueConfig,
} from "../../types/booking-provider";
import * as clubsparkClient from "../clubsparkClient";
import { minutesToTime } from "../../types/clubspark-api";

/**
 * Provider for ClubSpark LTA venue bookings.
 */
export class ClubSparkProvider implements BookingProvider {
  readonly name = "ClubSpark";

  async fetchAvailability(
    venue: ProviderVenueConfig,
    date: string
  ): Promise<NormalizedSlot[]> {
    // ClubSpark requires a date range, so we'll query just this single date
    const venueResponse = await clubsparkClient.fetchVenueSessions(
      venue.venueIdentifier,
      date,
      date
    );

    // Get all sessions for this date
    const allSessions = clubsparkClient.getSessionsForDate(venueResponse, date);

    // Filter to only available sessions
    const availableSessions =
      clubsparkClient.filterAvailableSessions(allSessions);

    // Normalize to common format
    return availableSessions.map((s) => ({
      courtName: `${venue.displayName} - ${s.courtName}`,
      date,
      startTime: minutesToTime(s.session.StartTime),
      endTime: minutesToTime(s.session.EndTime),
      costPence: s.session.CourtCost + s.session.LightingCost,
      spaces: s.session.Capacity,
      bookingUrl: clubsparkClient.buildBookingUrl(venue.venueIdentifier, date),
      metadata: {
        sessionId: s.session.ID,
        sessionName: s.session.Name,
        courtName: s.courtName,
        interval: s.session.Interval,
      },
    }));
  }

  // ClubSpark doesn't expose a simple "available dates" endpoint
  // We would need to query a date range and check each day
  // For now, we'll leave this unimplemented
}
