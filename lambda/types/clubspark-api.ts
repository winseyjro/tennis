/**
 * Types for the ClubSpark LTA API
 *
 * Base URL: https://clubspark.lta.org.uk/v0
 * Unauthenticated GET requests
 *
 * Key endpoint:
 *   GET /VenueBooking/{venueName}/GetVenueSessions?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&resourceID=&roleId=
 */

// ---------------------------------------------------------------------------
// GET /VenueBooking/{venue}/GetSettings
// ---------------------------------------------------------------------------

/**
 * Venue configuration and settings
 */
export interface ClubSparkSettings {
  /** Venue display name */
  Name: string;
  /** Timezone for the venue */
  TimeZone: string;
  /** Opening time in minutes from midnight */
  EarliestStartTime: number;
  /** Closing time in minutes from midnight */
  LatestEndTime: number;
  /** Minimum booking interval in minutes */
  MinimumInterval: number;
  /** Whether to show resource properties */
  HideResourceProperties: boolean;
}

// ---------------------------------------------------------------------------
// GET /VenueBooking/{venue}/GetVenueSessions
// ---------------------------------------------------------------------------

/**
 * Category indicates booking status:
 * 0 = Available (can be booked)
 * 1000 = Booked/Unavailable
 */
export type ClubSparkSessionCategory = 0 | 1000;

/**
 * A single bookable time slot for a court
 */
export interface ClubSparkSession {
  /** Unique session ID */
  ID: string;
  
  /** Session category - 0 = available, 1000 = booked */
  Category: ClubSparkSessionCategory;
  
  /** Sub-category code */
  SubCategory: number;
  
  /** Session name (e.g., "Default", "Booking", "FHS - Tennis") */
  Name: string;
  
  /** UI color code for calendar display */
  Colour?: string;
  
  /** Start time in minutes from midnight (e.g., 720 = 12:00pm) */
  StartTime: number;
  
  /** End time in minutes from midnight */
  EndTime: number;
  
  /** Session duration interval in minutes */
  Interval: number;
  
  /** Whether session was completed early */
  IsCompletedEarly: boolean;
  
  /** Maximum singles slots */
  MaxSinglesSlots: number;
  
  /** Maximum doubles slots */
  MaxDoublesSlots: number;
  
  /** Capacity - 1 = available, 0 = fully booked */
  Capacity: number;
  
  /** Whether this is a recurring session */
  Recurrence: boolean;
  
  /** Session cost */
  Cost?: number;
  
  /** Cost range start */
  CostFrom: number;
  
  /** Court booking cost */
  CourtCost: number;
  
  /** Additional lighting cost */
  LightingCost: number;
  
  /** Member price (if applicable) */
  MemberPrice: number;
  
  /** Guest price (if applicable) */
  GuestPrice: number;
}

/**
 * A single day's schedule for a court
 */
export interface ClubSparkDay {
  /** Date string in ISO format */
  Date: string;
  
  /** All sessions for this day */
  Sessions: ClubSparkSession[];
}

/**
 * Court surface type codes
 */
export enum ClubSparkSurfaceType {
  Grass = 0,
  Clay = 1,
  Hard = 2,
  Artificial = 3,
  Carpet = 4,
  Acrylic = 5,
  Concrete = 6,
  Tarmac = 7,
}

/**
 * Lighting availability codes
 */
export enum ClubSparkLighting {
  None = 0,
  Floodlit = 1,
}

/**
 * Court category codes
 */
export enum ClubSparkCategory {
  Indoor = 0,
  Outdoor = 1,
}

/**
 * A single court/resource with its schedule
 */
export interface ClubSparkResource {
  /** Unique resource ID */
  ID: string;
  
  /** Resource group ID */
  ResourceGroupID: string;
  
  /** Court name (e.g., "Court 1") */
  Name: string;
  
  /** Court number (0-indexed) */
  Number: number;
  
  /** Location code */
  Location: number;
  
  /** Lighting availability */
  Lighting: ClubSparkLighting;
  
  /** Surface type */
  Surface: ClubSparkSurfaceType;
  
  /** Court size code */
  Size: number;
  
  /** Category (indoor/outdoor) */
  Category: ClubSparkCategory;
  
  /** Days with session data */
  Days: ClubSparkDay[];
}

/**
 * Resource group for organizing courts
 */
export interface ClubSparkResourceGroup {
  /** Group ID */
  ID: string;
  
  /** Group name */
  Name: string;
  
  /** Display sort order */
  SortOrder: number;
  
  /** Whether to hide resource properties */
  HideResourceProperties: boolean;
}

/**
 * Main response from GetVenueSessions endpoint
 * Contains full schedule for all courts across requested date range
 */
export interface ClubSparkVenueSessionsResponse {
  /** Venue timezone */
  TimeZone: string;
  
  /** Earliest start time in minutes from midnight */
  EarliestStartTime: number;
  
  /** Latest end time in minutes from midnight */
  LatestEndTime: number;
  
  /** Minimum booking interval in minutes */
  MinimumInterval: number;
  
  /** Whether to hide resource properties */
  HideResourceProperties: boolean;
  
  /** Resource groups */
  ResourceGroups: ClubSparkResourceGroup[];
  
  /** All courts with their schedules */
  Resources: ClubSparkResource[];
}

// ---------------------------------------------------------------------------
// Derived types for internal use
// ---------------------------------------------------------------------------

/**
 * A confirmed available slot (Category 0, Capacity >= 1)
 */
export type ClubSparkAvailableSession = ClubSparkSession & {
  Category: 0;
  Capacity: 1;
};

/**
 * Identifies a ClubSpark venue we want to monitor
 */
export interface ClubSparkVenue {
  /** Display name used in notifications */
  name: string;
  
  /** Venue slug used in API URLs (e.g., "BatterseaParkTennisCourts") */
  venueSlug: string;
}

/**
 * Helper function to check if a session is available
 */
export function isClubSparkSessionAvailable(
  session: ClubSparkSession
): session is ClubSparkAvailableSession {
  return session.Category === 0 && session.Capacity >= 1;
}

/**
 * Convert minutes from midnight to HH:MM format
 * 
 * @param minutes - Minutes from midnight (e.g., 720 = 12:00pm)
 * @returns Time string in HH:MM format (e.g., "12:00")
 */
export function minutesToTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
}

/**
 * Convert HH:MM format to minutes from midnight
 * 
 * @param time - Time string in HH:MM format (e.g., "12:00")
 * @returns Minutes from midnight (e.g., 720)
 */
export function timeToMinutes(time: string): number {
  const [hours, mins] = time.split(':').map(Number);
  return hours * 60 + mins;
}
