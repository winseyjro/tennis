import * as dotenv from "dotenv";
import type { CourtTarget } from "../types/better-api";
import type { ProviderVenueConfig } from "../types/booking-provider";
import type { BookingProvider } from "../types/booking-provider";
import type { CourtId, BetterCourtId, ClubSparkCourtId } from "../types/court-ids";
import { BetterProvider, ClubSparkProvider } from "./providers";

dotenv.config();

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

// ---------------------------------------------------------------------------
// AWS
// ---------------------------------------------------------------------------

export const AWS_REGION = process.env.AWS_REGION ?? process.env.CDK_DEFAULT_REGION ?? "eu-west-1";

// SES — default sender (will use SES sandbox verified email for now)
// In sandbox mode, both sender and recipient must be verified
export const SES_DEFAULT_SENDER = process.env.SES_DEFAULT_SENDER ?? "noreply@example.com";

// DynamoDB — user preferences table
export const DYNAMODB_TABLE_NAME = process.env.DYNAMODB_TABLE_NAME ?? "tennis-court-users";

// DynamoDB — availability state table (for change detection)
export const DYNAMODB_STATE_TABLE_NAME = process.env.DYNAMODB_STATE_TABLE_NAME ?? "tennis-court-availability-state";

// SQS — court check queue (optional for backward compatibility with tests)
export const COURT_CHECK_QUEUE_URL = process.env.COURT_CHECK_QUEUE_URL ?? "https://sqs.eu-west-1.amazonaws.com/test/court-check-queue";

// SQS — user notification queue (optional for backward compatibility with tests)
export const USER_NOTIFICATION_QUEUE_URL = process.env.USER_NOTIFICATION_QUEUE_URL ?? "https://sqs.eu-west-1.amazonaws.com/test/user-notification-queue";

// ---------------------------------------------------------------------------
// Courts to monitor
// ---------------------------------------------------------------------------

/**
 * Court configuration with provider support.
 * Extends ProviderVenueConfig with a reference to the booking provider instance.
 */
export interface CourtConfig extends ProviderVenueConfig {
  /** The court ID - must be a valid CourtId type */
  id: CourtId;
  /** The booking provider instance for this court */
  provider: BookingProvider;
}

/**
 * Legacy court targets for Better.org.uk (for backward compatibility).
 * 
 * URL pattern: bookings.better.org.uk/location/{venueSlug}/{activitySlug}/{date}/by-time
 */
export const COURTS_TO_MONITOR: CourtTarget[] = [
  {
    name: "Highbury Fields Tennis",
    venueSlug: "islington-tennis-centre",
    activitySlug: "highbury-tennis",
  },
  {
    name: "Islington Outdoor Tennis",
    venueSlug: "islington-tennis-centre",
    activitySlug: "tennis-court-outdoor",
  },
  {
    name: "Tufnell Park Tennis",
    venueSlug: "islington-tennis-centre",
    activitySlug: "tufnell-park-tennis",
  },
];

// ---------------------------------------------------------------------------
// Provider instances
// ---------------------------------------------------------------------------

const betterProvider = new BetterProvider();
const clubsparkProvider = new ClubSparkProvider();

// ---------------------------------------------------------------------------
// Multi-provider court configuration
// ---------------------------------------------------------------------------

/**
 * All courts to monitor across all providers.
 * Add or remove entries here to change what gets monitored.
 * 
 * Court IDs are strictly typed - only valid CourtId values are allowed.
 */
export const COURT_CONFIGS: CourtConfig[] = [
  // Better.org.uk courts (Islington)
  {
    id: "highbury-tennis" satisfies BetterCourtId,
    displayName: "Highbury Fields Tennis",
    venueIdentifier: "islington-tennis-centre",
    activityIdentifier: "highbury-tennis",
    provider: betterProvider,
  },
  {
    id: "tennis-court-outdoor" satisfies BetterCourtId,
    displayName: "Islington Outdoor Tennis",
    venueIdentifier: "islington-tennis-centre",
    activityIdentifier: "tennis-court-outdoor",
    provider: betterProvider,
  },
  {
    id: "tufnell-park-tennis" satisfies BetterCourtId,
    displayName: "Tufnell Park Tennis",
    venueIdentifier: "islington-tennis-centre",
    activityIdentifier: "tufnell-park-tennis",
    provider: betterProvider,
  },

  // ClubSpark LTA courts
  {
    id: "battersea-park-tennis" satisfies ClubSparkCourtId,
    displayName: "Battersea Park Tennis",
    venueIdentifier: "BatterseaParkTennisCourts",
    provider: clubsparkProvider,
  },
  {
    id: "wimbledon-park-tennis" satisfies ClubSparkCourtId,
    displayName: "Wimbledon Park Tennis",
    venueIdentifier: "WimbledonPark",
    provider: clubsparkProvider,
  },
  {
    id: "hyde-park-tennis" satisfies ClubSparkCourtId,
    displayName: "Hyde Park Tennis",
    venueIdentifier: "HydeParkTennis",
    provider: clubsparkProvider,
  },
  {
    id: "finsbury-park-tennis" satisfies ClubSparkCourtId,
    displayName: "Finsbury Park Tennis",
    venueIdentifier: "FinsburyPark",
    provider: clubsparkProvider,
  },
  {
    id: "brockwell-park-tennis" satisfies ClubSparkCourtId,
    displayName: "Brockwell Park Tennis",
    venueIdentifier: "brockwellpark",
    provider: clubsparkProvider,
  },
  {
    id: "clapham-common-tennis" satisfies ClubSparkCourtId,
    displayName: "Clapham Common Tennis",
    venueIdentifier: "ClaphamCommon",
    provider: clubsparkProvider,
  },
  {
    id: "victoria-park-tennis" satisfies ClubSparkCourtId,
    displayName: "Victoria Park Tennis",
    venueIdentifier: "VictoriaParkTennis",
    provider: clubsparkProvider,
  },
];

/**
 * Helper to find a court config by its ID.
 */
export function getCourtConfig(courtId: string): CourtConfig | undefined {
  return COURT_CONFIGS.find((c) => c.id === courtId);
}
