import type { CourtId } from "./court-ids";

/**
 * Types for the Better.org.uk internal API (better-admin.org.uk)
 *
 * Base URL: https://better-admin.org.uk/api
 * All endpoints are unauthenticated GET requests.
 * Required headers: Accept: application/json, Origin: https://bookings.better.org.uk
 *
 * Key endpoint:
 *   GET /activities/venue/{venueSlug}/activity/{activitySlug}/v2/times?date=YYYY-MM-DD
 */

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

/** A time value returned in both 12-hour and 24-hour formats */
export interface BetterTime {
  format_12_hour: string; // e.g. "06:00pm"
  format_24_hour: string; // e.g. "18:00"
}

/** A price object — amount may be estimated for non-members */
export interface BetterPrice {
  is_estimated: boolean;
  formatted_amount: string; // e.g. "£12.85"
}

/**
 * The action the UI should show for a slot.
 * status "BOOK"    → slot is available, can be booked
 * status "FULL"    → slot is fully booked, no spaces left
 * status "REBOOK"  → slot was previously booked by this user
 */
export type SlotActionStatus = "BOOK" | "FULL" | "REBOOK" | "LOGIN";

export interface SlotAction {
  status: SlotActionStatus;
  /** Human-readable reason when status is not BOOK, e.g. "The session being booked is already full" */
  reason: string | null;
}

/** The datetime from which a slot first becomes bookable (the 10pm release window) */
export interface FirstBookableAt {
  utc: string;           // ISO 8601, e.g. "2026-11-06T22:00:00+00:00"
  local: string;         // Local time string
  timezone: string;      // e.g. "Europe/London"
  format_12_hour: string;
  format_24_hour: string;
}

export interface SlotRestrictions {
  pre_waiver: string | null;
  pre_induction: string | null;
  criteria: string | null;
}

// ---------------------------------------------------------------------------
// GET /activities/venue/{venue}/activity/{activity}/v2/times?date=YYYY-MM-DD
// ---------------------------------------------------------------------------

/**
 * A single bookable time slot for a court activity.
 * This is the core data shape we filter and notify on.
 */
export interface BetterSlot {
  /** Start time of the slot */
  starts_at: BetterTime;
  /** End time of the slot */
  ends_at: BetterTime;
  /** Duration string, e.g. "60min" */
  duration: string;
  /** Pricing info (may be estimated for non-members) */
  price: BetterPrice;
  /** Opaque identifier for this specific slot instance */
  composite_key: string;
  /** Unix timestamp of the slot start time */
  timestamp: number;
  /** Null if not currently booked by the authenticated user */
  booking: null | unknown;
  /** Whether to show BOOK or FULL */
  action_to_show: SlotAction;
  /** When this slot first became bookable (the nightly 10pm release) */
  first_bookable_at: FirstBookableAt;
  /** Activity category slug, e.g. "highbury-tennis" */
  category_slug: string;
  /** Date string in YYYY-MM-DD format */
  date: string;
  /** Venue slug, e.g. "islington-tennis-centre" */
  venue_slug: string;
  /** Court location label — "Multiple" when covering several courts */
  location: string;
  /** Number of spaces currently available (0 when FULL) */
  spaces: number;
  /** Human-readable activity name, e.g. "Highbury Fields Tennis" */
  name: string;
  /** Whether booking is possible without signing in */
  allows_anonymous_bookings: boolean;
  restrictions: SlotRestrictions;
  has_pre_purchase_restrictions: boolean;
  requires_induction: boolean;
  restriction_ids: string[];
}

/** Response wrapper for the times endpoint */
export interface BetterTimesResponse {
  data: BetterSlot[];
}

// ---------------------------------------------------------------------------
// GET /activities/venue/{venue}/activity-category/{activity}/dates
// ---------------------------------------------------------------------------

/** One entry in the available booking dates list (typically 6 days) */
export interface BetterAvailableDate {
  raw: string;             // "2026-11-12"
  day_pretty: string;      // "Thursday"
  date_pretty: string;     // "12 Nov"
  today: boolean;
  full_date_pretty: string; // "Thu 12 Nov"
  year: string;            // "2026"
}

/** Response wrapper for the dates endpoint */
export interface BetterDatesResponse {
  data: BetterAvailableDate[];
}

// ---------------------------------------------------------------------------
// GET /activities/venue/{venue}/categories/{activity}
// ---------------------------------------------------------------------------

/** An individual court resource (e.g. "Highbury Fields Court 1") */
export interface BetterCourtLocation {
  id: string;
  name: string;           // e.g. "Highbury Fields Court 1"
  type: string;           // e.g. "resource"
  slug: string;           // e.g. "highbury-fields-court-1"
  venue_id: number;
  venue_slug: string;
}

/** Response wrapper for the categories endpoint */
export interface BetterCategoryResponse {
  data: {
    v2: boolean;
    id: string;
    name: string;         // e.g. "Highbury Fields Tennis"
    slug: string;
    v2_type: string;      // e.g. "resources"
    locations: BetterCourtLocation[];
  };
}

// ---------------------------------------------------------------------------
// Derived types used internally by the notifier
// ---------------------------------------------------------------------------

/** A slot confirmed as available (spaces > 0 and status is BOOK) */
export type AvailableSlot = BetterSlot & {
  action_to_show: SlotAction & { status: "BOOK" };
};

/** Identifies a court location we want to monitor */
export interface CourtTarget {
  /** Display name used in notifications */
  name: string;
  /** Matches venue slug in the API path */
  venueSlug: string;
  /** Matches activity slug in the API path */
  activitySlug: string;
}

// ---------------------------------------------------------------------------
// User preferences model (stored in DynamoDB)
// ---------------------------------------------------------------------------

/**
 * Time window for a specific day of the week.
 * Day is represented as a number: 0=Sunday, 1=Monday, ..., 6=Saturday
 */
export interface DayTimeWindow {
  /** Day of week: 0=Sunday, 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday */
  day: number;
  /** Earliest slot start hour to include (0–23, inclusive) */
  hourStart: number;
  /** Latest slot start hour to include (0–23, inclusive) */
  hourEnd: number;
}

/**
 * A user's notification preferences, as stored in DynamoDB.
 *
 * DynamoDB table: tennis-court-users
 * Partition key:  userId (String)
 */
export interface UserPreferences {
  /** UUID — DynamoDB partition key */
  userId: string;
  /** Email address to send notifications to */
  email: string;
  /** Optional WhatsApp number in E.164 format (e.g., +447123456789) */
  whatsapp?: string;
  /** Display name used in the email greeting */
  name: string;
  /**
   * Court IDs this user wants to monitor.
   * Empty array means "all courts".
   * Must be valid CourtId values (e.g., "highbury-tennis", "battersea-park-tennis")
   */
  courts: CourtId[];
  /**
   * Day and time window preferences.
   * Each entry specifies which day and what time range to monitor.
   * Empty array means "no notifications" (user is effectively inactive).
   * 
   * Example: Friday 12pm-3pm, Saturday/Sunday 11am-3pm:
   * [
   *   { day: 5, hourStart: 12, hourEnd: 14 },
   *   { day: 6, hourStart: 11, hourEnd: 14 },
   *   { day: 0, hourStart: 11, hourEnd: 14 }
   * ]
   */
  dayTimeWindows: DayTimeWindow[];
  /** Set to false to pause notifications without deleting the record */
  active: boolean;
  /** ISO 8601 creation timestamp */
  createdAt: string;
  /**
   * Sorted array of slot IDs from the last notification sent to this user.
   * Used for idempotent notification logic (only notify if slots changed).
   * Format: ["courtId#YYYY-MM-DD#HH:mm", ...]
   */
  lastNotifiedSlots?: string[];
  /**
   * ISO 8601 timestamp of when the last notification was sent.
   * Used with GSI to query recently notified users for monitoring.
   */
  lastNotifiedAt?: string;
}
