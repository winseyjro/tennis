/**
 * Unified interface for different tennis court booking providers.
 * 
 * Allows the checker to work with multiple booking systems (Better, ClubSpark, etc.)
 * without knowing the implementation details of each provider's API.
 */

/**
 * Normalized available slot that's consistent across all providers.
 */
export interface NormalizedSlot {
  /** Court or resource name (e.g., "Court 1", "Highbury Fields Tennis") */
  courtName: string;
  
  /** Date in YYYY-MM-DD format */
  date: string;
  
  /** Start time in HH:MM format (24-hour) */
  startTime: string;
  
  /** End time in HH:MM format (24-hour) */
  endTime: string;
  
  /** Cost in pence (e.g., 850 = £8.50), or 0 for free */
  costPence: number;
  
  /** Number of available spaces/capacity */
  spaces: number;
  
  /** Direct booking URL for this slot */
  bookingUrl: string;
  
  /** Provider-specific additional info (optional) */
  metadata?: Record<string, unknown>;
}

/**
 * Configuration for a specific venue/court from a provider.
 */
export interface ProviderVenueConfig {
  /** Unique identifier for this venue configuration */
  id: string;
  
  /** Display name for notifications */
  displayName: string;
  
  /** Provider-specific venue identifier */
  venueIdentifier: string;
  
  /** Provider-specific activity/resource identifier (optional, used by Better) */
  activityIdentifier?: string;
}

/**
 * Common interface that all booking providers must implement.
 */
export interface BookingProvider {
  /**
   * Provider name for logging and identification.
   */
  readonly name: string;
  
  /**
   * Fetches all available slots for a venue on a specific date.
   * 
   * @param venue - Venue configuration
   * @param date - Date in YYYY-MM-DD format
   * @returns Array of normalized available slots
   */
  fetchAvailability(
    venue: ProviderVenueConfig,
    date: string
  ): Promise<NormalizedSlot[]>;
  
  /**
   * Optional: Fetches available booking dates for a venue.
   * Some providers expose this, others don't.
   * 
   * @param venue - Venue configuration
   * @returns Array of available dates in YYYY-MM-DD format
   */
  fetchAvailableDates?(venue: ProviderVenueConfig): Promise<string[]>;
}

/**
 * Type guard to check if a provider supports date fetching.
 */
export function supportsDateFetching(
  provider: BookingProvider
): provider is BookingProvider & Required<Pick<BookingProvider, 'fetchAvailableDates'>> {
  return typeof provider.fetchAvailableDates === 'function';
}
