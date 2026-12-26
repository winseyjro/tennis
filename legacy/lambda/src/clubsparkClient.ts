/**
 * HTTP client for the ClubSpark LTA API.
 *
 * All requests go to: https://clubspark.lta.org.uk/v0
 * No authentication is required for public venue session data.
 */

import axios from "axios";
import type { AxiosInstance } from "axios";
import type {
  ClubSparkVenueSessionsResponse,
  ClubSparkResource,
  ClubSparkSession,
  ClubSparkAvailableSession,
} from "../types/clubspark-api";
import { isClubSparkSessionAvailable, minutesToTime } from "../types/clubspark-api";

const BASE_URL = "https://clubspark.lta.org.uk/v0";

/** Headers that mimic a browser request from the ClubSpark frontend */
const DEFAULT_HEADERS = {
  Accept: "application/json, text/plain, */*",
  Origin: "https://clubspark.lta.org.uk",
  Referer: "https://clubspark.lta.org.uk/",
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
    timeout: 15_000, // ClubSpark responses can be large (~65KB)
  });
}

const http = createHttpClient();

// ---------------------------------------------------------------------------
// API methods
// ---------------------------------------------------------------------------

/**
 * Fetches all venue sessions (court schedules) for a date range.
 *
 * Endpoint: GET /VenueBooking/{venue}/GetVenueSessions?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&resourceID=&roleId=
 *
 * @param venueSlug - e.g. "BatterseaParkTennisCourts"
 * @param startDate - start date string in "YYYY-MM-DD" format
 * @param endDate   - end date string in "YYYY-MM-DD" format
 * @returns Full venue sessions response with all courts and schedules
 */
export async function fetchVenueSessions(
  venueSlug: string,
  startDate: string,
  endDate: string
): Promise<ClubSparkVenueSessionsResponse> {
  const url = `/VenueBooking/${venueSlug}/GetVenueSessions`;
  const response = await http.get<ClubSparkVenueSessionsResponse>(url, {
    params: {
      startDate,
      endDate,
      resourceID: "", // Empty = all resources
      roleId: "",     // Empty = public view
    },
  });
  return response.data;
}

/**
 * Extracts all sessions from all courts for a specific date.
 *
 * @param venueResponse - Full venue sessions response
 * @param date          - date string in "YYYY-MM-DD" format
 * @returns Array of all sessions across all courts for that date
 */
export function getSessionsForDate(
  venueResponse: ClubSparkVenueSessionsResponse,
  date: string
): Array<{ courtName: string; session: ClubSparkSession }> {
  const results: Array<{ courtName: string; session: ClubSparkSession }> = [];

  for (const resource of venueResponse.Resources) {
    const day = resource.Days.find((d) => d.Date.startsWith(date));
    if (day) {
      for (const session of day.Sessions) {
        results.push({
          courtName: resource.Name,
          session,
        });
      }
    }
  }

  return results;
}

/**
 * Filters sessions to only available ones (Category 0, Capacity >= 1).
 *
 * @param sessions - All sessions with court names
 * @returns Only available sessions
 */
export function filterAvailableSessions(
  sessions: Array<{ courtName: string; session: ClubSparkSession }>
): Array<{ courtName: string; session: ClubSparkAvailableSession }> {
  return sessions
    .filter((s) => isClubSparkSessionAvailable(s.session))
    .map((s) => ({
      courtName: s.courtName,
      session: s.session as ClubSparkAvailableSession,
    }));
}

/**
 * Filters sessions to only those within a time range (in minutes from midnight).
 *
 * @param sessions   - All sessions with court names
 * @param startMinutes - Earliest time in minutes from midnight (e.g., 420 = 7:00am)
 * @param endMinutes   - Latest time in minutes from midnight (e.g., 1320 = 10:00pm)
 * @returns Sessions that start within the time range
 */
export function filterByTimeRangeMinutes(
  sessions: Array<{ courtName: string; session: ClubSparkSession }>,
  startMinutes: number,
  endMinutes: number
): Array<{ courtName: string; session: ClubSparkSession }> {
  return sessions.filter((s) => {
    return s.session.StartTime >= startMinutes && s.session.StartTime <= endMinutes;
  });
}

/**
 * Filters sessions to only those within an hour range (converts hours to minutes).
 *
 * @param sessions  - All sessions with court names
 * @param startHour - Earliest hour to include, e.g. 7 for 7am
 * @param endHour   - Latest hour to include, e.g. 22 for 10pm
 * @returns Sessions that start within the hour range
 */
export function filterByTimeRange(
  sessions: Array<{ courtName: string; session: ClubSparkSession }>,
  startHour: number,
  endHour: number
): Array<{ courtName: string; session: ClubSparkSession }> {
  return filterByTimeRangeMinutes(sessions, startHour * 60, endHour * 60);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Formats a ClubSpark session time range as a readable string.
 *
 * @param session - ClubSpark session
 * @returns Human-readable time range (e.g., "12:00 - 13:00")
 */
export function formatSessionTime(session: ClubSparkSession): string {
  const start = minutesToTime(session.StartTime);
  const end = minutesToTime(session.EndTime);
  return `${start} - ${end}`;
}

/**
 * Builds the direct booking URL for a ClubSpark venue.
 *
 * @param venueSlug - e.g. "BatterseaParkTennisCourts"
 * @param date      - date string in "YYYY-MM-DD" format
 * @returns Booking URL that users can click through
 */
export function buildBookingUrl(venueSlug: string, date: string): string {
  return `https://clubspark.lta.org.uk/${venueSlug}/Booking/BookByDate#?date=${date}`;
}

/**
 * Formats the cost of a session.
 *
 * @param session - ClubSpark session
 * @returns Formatted cost string (e.g., "£8.50" or "Free")
 */
export function formatSessionCost(session: ClubSparkSession): string {
  if (session.CourtCost === 0 && session.LightingCost === 0) {
    return "Free";
  }
  const total = session.CourtCost + session.LightingCost;
  return `£${(total / 100).toFixed(2)}`;
}

/**
 * Gets the surface type name from a resource.
 *
 * @param resource - ClubSpark resource
 * @returns Surface type name (e.g., "Hard", "Grass")
 */
export function getSurfaceTypeName(resource: ClubSparkResource): string {
  const surfaceNames = {
    0: "Grass",
    1: "Clay",
    2: "Hard",
    3: "Artificial",
    4: "Carpet",
    5: "Acrylic",
    6: "Concrete",
    7: "Tarmac",
  };
  return surfaceNames[resource.Surface] || "Unknown";
}

/**
 * Gets the category name from a resource.
 *
 * @param resource - ClubSpark resource
 * @returns Category name ("Indoor" or "Outdoor")
 */
export function getCategoryName(resource: ClubSparkResource): string {
  return resource.Category === 0 ? "Indoor" : "Outdoor";
}
