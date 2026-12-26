/**
 * DynamoDB user store.
 *
 * Reads user notification preferences from the tennis-court-users table.
 * Each item maps directly to the UserPreferences type.
 *
 * Table name is configured via DYNAMODB_TABLE_NAME env var.
 * Partition key: userId (String)
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  ScanCommand,
  PutCommand,
  DeleteCommand,
} from "@aws-sdk/lib-dynamodb";
import { AWS_REGION, DYNAMODB_TABLE_NAME } from "./config";
import type { UserPreferences } from "../types/better-api";
import { validateCourtIds, type CourtId } from "../types/court-ids";

// ---------------------------------------------------------------------------
// Client setup
// ---------------------------------------------------------------------------

const dynamoClient = new DynamoDBClient({ region: AWS_REGION });

/**
 * DynamoDBDocumentClient automatically marshals/unmarshals between
 * JavaScript objects and DynamoDB's AttributeValue format.
 * This means we work with plain objects — no { S: "value" } wrappers.
 */
const docClient = DynamoDBDocumentClient.from(dynamoClient, {
  marshallOptions: {
    // Treat empty strings as null rather than throwing
    convertEmptyValues: true,
    // Don't include undefined fields in writes
    removeUndefinedValues: true,
  },
});

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/**
 * Loads all active users from DynamoDB.
 *
 * Uses a Scan because the table will be small (tens of users max).
 * If the table grows significantly, consider a GSI on `active`.
 *
 * @returns Array of active UserPreferences records
 */
export async function getActiveUsers(): Promise<UserPreferences[]> {
  const response = await docClient.send(
    new ScanCommand({
      TableName: DYNAMODB_TABLE_NAME,
      // Only return users where active = true
      FilterExpression: "#active = :true",
      ExpressionAttributeNames: {
        // "active" is a reserved word in DynamoDB, so we alias it
        "#active": "active",
      },
      ExpressionAttributeValues: {
        ":true": true,
      },
    })
  );

  const items = response.Items ?? [];
  return items.map(itemToUserPreferences);
}

// ---------------------------------------------------------------------------
// Write helpers (useful for seeding / admin)
// ---------------------------------------------------------------------------

/**
 * Saves a user preferences record to DynamoDB.
 * Creates if not exists, fully replaces if userId already exists.
 */
export async function putUser(user: UserPreferences): Promise<void> {
  await docClient.send(
    new PutCommand({
      TableName: DYNAMODB_TABLE_NAME,
      Item: user,
    })
  );
}

/**
 * Removes a user record from DynamoDB.
 * Prefer setting active=false over deletion so history is retained.
 */
export async function deleteUser(userId: string): Promise<void> {
  await docClient.send(
    new DeleteCommand({
      TableName: DYNAMODB_TABLE_NAME,
      Key: { userId },
    })
  );
}

// ---------------------------------------------------------------------------
// Preference matching
// ---------------------------------------------------------------------------

/**
 * Returns true if a slot matches any of the user's day/time window preferences.
 * 
 * @param slotDate - "YYYY-MM-DD" date string from the slot
 * @param slotHour24 - "HH:MM" string, e.g. "09:00"
 * @param dayTimeWindows - user's day and time window preferences
 */
export function slotMatchesDayAndTime(
  slotDate: string,
  slotHour24: string,
  dayTimeWindows: Array<{ day: number; hourStart: number; hourEnd: number }>
): boolean {
  if (dayTimeWindows.length === 0) return false; // No windows configured = no notifications

  // Get day of week (0=Sunday, 1=Monday, ..., 6=Saturday)
  const date = new Date(slotDate + "T12:00:00Z"); // noon UTC avoids DST edge cases
  const dayOfWeek = date.getUTCDay();

  // Get hour from slot time
  const hour = parseInt(slotHour24.split(":")[0], 10);

  // Check if any window matches this day and hour
  return dayTimeWindows.some(
    (window) =>
      window.day === dayOfWeek &&
      hour >= window.hourStart &&
      hour < window.hourEnd
  );
}

/**
 * Returns true if a slot's court matches the user's court preferences.
 * An empty courts array means the user wants notifications for all courts.
 *
 * @param courtId    - Court ID (e.g., "highbury-tennis", "battersea-park-tennis")
 * @param userCourts - courts array from UserPreferences (strictly typed CourtId[])
 */
export function slotMatchesCourt(
  courtId: CourtId,
  userCourts: CourtId[]
): boolean {
  if (userCourts.length === 0) return true;
  return userCourts.includes(courtId);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Casts a raw DynamoDB item to a typed UserPreferences object.
 * DynamoDBDocumentClient already unmarshals the AttributeValues,
 * so this is mainly for TypeScript type safety.
 * 
 * Validates court IDs to ensure only valid courts are loaded.
 */
function itemToUserPreferences(item: Record<string, unknown>): UserPreferences {
  const rawCourts = (item["courts"] as string[]) ?? [];
  const validatedCourts = validateCourtIds(rawCourts);

  return {
    userId: item["userId"] as string,
    email: item["email"] as string,
    name: item["name"] as string,
    courts: validatedCourts,
    dayTimeWindows: (item["dayTimeWindows"] as Array<{ day: number; hourStart: number; hourEnd: number }>) ?? [],
    active: (item["active"] as boolean) ?? true,
    createdAt: item["createdAt"] as string,
  };
}
