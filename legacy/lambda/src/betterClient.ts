/**
 * HTTP client for the Better.org.uk internal API.
 *
 * All requests go to: https://better-admin.org.uk/api
 * No authentication is required for public timetable data.
 */

import axios from "axios";
import type { AxiosInstance } from "axios";
import type {
  BetterTimesResponse,
  BetterDatesResponse,
  BetterSlot,
  BetterAvailableDate,
  AvailableSlot,
} from "../types/better-api";

const BASE_URL = "https://better-admin.org.uk/api";

/** Headers that mimic a browser request from the bookings frontend */
const DEFAULT_HEADERS = {
  Accept: "application/json",
  Origin: "https://bookings.better.org.uk",
  Referer: "https://bookings.better.org.uk/",
  "User-Agent":
    "Mozilla/5.0 (compatible; TennisCourtNotifier/1.0)",
};

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

function createHttpClient(): AxiosInstance {
  return axios.create({
    baseURL: BASE_URL,
    headers: DEFAULT_HEADERS,
    timeout: 10_000,
  });
}

const http = createHttpClient();

// ---------------------------------------------------------------------------
// API methods
// ---------------------------------------------------------------------------

/**
 * Fetches all time slots for a given court activity on a specific date.
 *
 * Endpoint: GET /activities/venue/{venue}/activity/{activity}/v2/times?date=YYYY-MM-DD
 *
 * @param venueSlug    - e.g. "islington-tennis-centre"
 * @param activitySlug - e.g. "highbury-tennis"
 * @param date         - date string in "YYYY-MM-DD" format
 * @returns Array of all slots (both available and full)
 */
export async function fetchSlots(
  venueSlug: string,
  activitySlug: string,
  date: string
): Promise<BetterSlot[]> {
  const url = `/activities/venue/${venueSlug}/activity/${activitySlug}/v2/times`;
  const response = await http.get<BetterTimesResponse>(url, {
    params: { date },
  });
  return response.data.data;
}

/**
 * Fetches the list of available booking dates for an activity (typically 6 days).
 *
 * Endpoint: GET /activities/venue/{venue}/activity-category/{activity}/dates
 *
 * @param venueSlug    - e.g. "islington-tennis-centre"
 * @param activitySlug - e.g. "highbury-tennis"
 * @returns Array of available date objects
 */
export async function fetchAvailableDates(
  venueSlug: string,
  activitySlug: string
): Promise<BetterAvailableDate[]> {
  const url = `/activities/venue/${venueSlug}/activity-category/${activitySlug}/dates`;
  const response = await http.get<BetterDatesResponse>(url);
  return response.data.data;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Type guard: returns true if a slot is available to book.
 * A slot is available when status is BOOK and spaces > 0.
 */
export function isAvailable(slot: BetterSlot): slot is AvailableSlot {
  return slot.action_to_show.status === "BOOK" && slot.spaces > 0;
}

/**
 * Filters a list of slots to only those within the given hour range (inclusive).
 *
 * @param slots     - All slots for a date
 * @param startHour - Earliest hour to include, e.g. 7 for 7am
 * @param endHour   - Latest hour to include, e.g. 22 for 10pm
 */
export function filterByTimeRange(
  slots: BetterSlot[],
  startHour: number,
  endHour: number
): BetterSlot[] {
  return slots.filter((slot) => {
    const hour = parseInt(slot.starts_at.format_24_hour.split(":")[0], 10);
    return hour >= startHour && hour <= endHour;
  });
}

/**
 * Builds the direct booking URL for a slot — handy to include in notifications
 * so recipients can click straight through to book.
 */
export function buildBookingUrl(
  venueSlug: string,
  activitySlug: string,
  date: string
): string {
  return `https://bookings.better.org.uk/location/${venueSlug}/${activitySlug}/${date}/by-time`;
}
