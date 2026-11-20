/**
 * Availability checker.
 *
 * Loops over each configured court and each upcoming date,
 * fetches slots from different providers, and returns a summary
 * of available slots ready to be passed to the notifier.
 */

import { COURT_CONFIGS, type CourtConfig } from "./config";
import type { NormalizedSlot } from "../types/booking-provider";
import { supportsDateFetching } from "../types/booking-provider";

// ---------------------------------------------------------------------------
// Output shape
// ---------------------------------------------------------------------------

/** Available slots grouped by court and date, ready for notification */
export interface CourtAvailability {
  court: CourtConfig;
  date: string;            // "YYYY-MM-DD"
  datePretty: string;      // "Thu 12 Nov"
  dayOfWeek: string;       // "thursday"
  slots: NormalizedSlot[];
  bookingUrl: string;
}

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/**
 * Generates a list of dates to check (next 6 days from today).
 * Used when provider doesn't support date fetching.
 */
function getDefaultDatesToCheck(): string[] {
  const dates: string[] = [];
  const today = new Date();

  for (let i = 0; i < 6; i++) {
    const date = new Date(today);
    date.setDate(date.getDate() + i);
    dates.push(date.toISOString().split("T")[0]);
  }

  return dates;
}

/**
 * Formats a date string into pretty format.
 * 
 * @param dateStr - Date in YYYY-MM-DD format
 * @returns Pretty date like "Thu 12 Nov"
 */
function formatDatePretty(dateStr: string): string {
  const date = new Date(dateStr + "T12:00:00Z");
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Europe/London",
  });
}

/**
 * Extracts day of week from a date string.
 * 
 * @param dateStr - Date in YYYY-MM-DD format
 * @returns Day of week in lowercase (e.g., "thursday")
 */
function getDayOfWeek(dateStr: string): string {
  const date = new Date(dateStr + "T12:00:00Z");
  return date
    .toLocaleDateString("en-GB", { weekday: "long", timeZone: "Europe/London" })
    .toLowerCase();
}

// ---------------------------------------------------------------------------
// Main check function
// ---------------------------------------------------------------------------

/**
 * Checks all configured courts across all available dates.
 * Returns ALL available slots — filtering by user preferences happens in notifier.
 */
export async function checkAllCourts(): Promise<CourtAvailability[]> {
  const results: CourtAvailability[] = [];

  for (const court of COURT_CONFIGS) {
    console.log(`\nChecking: ${court.displayName} (${court.provider.name})`);

    // Determine which dates to check
    let datesToCheck: string[];

    if (supportsDateFetching(court.provider)) {
      try {
        datesToCheck = await court.provider.fetchAvailableDates(court);
        console.log(`  Provider returned ${datesToCheck.length} available dates`);
      } catch (err) {
        console.error(`  Failed to fetch dates for ${court.displayName}:`, err);
        continue;
      }
    } else {
      // Default to next 6 days
      datesToCheck = getDefaultDatesToCheck();
      console.log(`  Using default date range (next 6 days)`);
    }

    // Check each date
    for (const dateStr of datesToCheck) {
      try {
        const availableSlots = await court.provider.fetchAvailability(court, dateStr);

        console.log(
          `  ${formatDatePretty(dateStr)}: ${availableSlots.length} available slot(s)`
        );

        if (availableSlots.length > 0) {
          results.push({
            court,
            date: dateStr,
            datePretty: formatDatePretty(dateStr),
            dayOfWeek: getDayOfWeek(dateStr),
            slots: availableSlots,
            bookingUrl: availableSlots[0].bookingUrl, // All slots have same booking URL
          });
        }
      } catch (err) {
        console.error(
          `  Failed to fetch slots for ${court.displayName} on ${dateStr}:`,
          err
        );
      }
    }
  }

  return results;
}

/**
 * Formats a CourtAvailability entry into a human-readable summary string
 * suitable for use in a notification message.
 */
export function formatAvailabilitySummary(item: CourtAvailability): string {
  const slotLines = item.slots.map((slot) => {
    const spaces = slot.spaces === 1 ? "1 space" : `${slot.spaces} spaces`;
    const cost = slot.costPence === 0
      ? "Free"
      : `£${(slot.costPence / 100).toFixed(2)}`;
    return `  • ${slot.startTime}–${slot.endTime}  (${spaces})  ${cost}`;
  });

  return [
    `🎾 ${item.court.displayName}`,
    `📅 ${item.datePretty}`,
    ...slotLines,
    `🔗 ${item.bookingUrl}`,
  ].join("\n");
}
