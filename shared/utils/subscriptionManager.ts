/**
 * Subscription Manager
 * 
 * Utilities for creating, saving, and deleting court subscriptions.
 * Core of the subscription-based data model (the innovation!)
 */

import type { CourtId } from '../types/court-ids';

export interface DayTimeWindow {
  day: number;        // 0=Sunday, 1=Monday, ..., 6=Saturday
  hourStart: number;  // 0-23 (inclusive)
  hourEnd: number;    // 0-23 (exclusive)
}

export interface Subscription {
  subscriptionKey: string;  // Format: "courtId#day#hour"
  userId: string;           // Cognito sub
  userEmail: string;
  userName: string;
  hourEnd: number;
}

/**
 * Create subscription records from user preferences.
 * 
 * Example:
 * - Courts: ['highbury-tennis', 'battersea-park-tennis']
 * - Windows: [{ day: 6, hourStart: 10, hourEnd: 14 }]  // Saturday 10am-2pm
 * 
 * Creates 8 subscriptions:
 * - highbury-tennis#6#10, highbury-tennis#6#11, highbury-tennis#6#12, highbury-tennis#6#13
 * - battersea-park-tennis#6#10, battersea-park-tennis#6#11, ...
 */
export function createSubscriptions(
  userId: string,
  email: string,
  name: string,
  courts: CourtId[],
  dayTimeWindows: DayTimeWindow[]
): Subscription[] {
  const subscriptions: Subscription[] = [];
  
  for (const courtId of courts) {
    for (const window of dayTimeWindows) {
      // Create one subscription per hour in the window
      for (let hour = window.hourStart; hour < window.hourEnd; hour++) {
        subscriptions.push({
          subscriptionKey: `${courtId}#${window.day}#${hour}`,
          userId,
          userEmail: email,
          userName: name,
          hourEnd: window.hourEnd,
        });
      }
    }
  }
  
  return subscriptions;
}

/**
 * Save subscriptions to DynamoDB via Amplify client.
 * 
 * Note: This creates individual records. For production, consider batch writes.
 */
export async function saveSubscriptions(
  subscriptions: Subscription[],
  client: any  // Amplify generated client
): Promise<void> {
  for (const sub of subscriptions) {
    await client.models.CourtSubscription.create(sub);
  }
}

/**
 * Delete all subscriptions for a user.
 * Used when updating preferences (delete old, create new).
 */
export async function deleteUserSubscriptions(
  userId: string,
  client: any  // Amplify generated client
): Promise<void> {
  const result = await client.models.CourtSubscription.subscriptionsByUser({ userId });
  
  for (const sub of result.data) {
    await client.models.CourtSubscription.delete({
      subscriptionKey: sub.subscriptionKey,
      userId: sub.userId,
    });
  }
}

/**
 * Parse a subscription key into its components.
 * 
 * Example: "highbury-tennis#6#10" → { courtId: "highbury-tennis", day: 6, hour: 10 }
 */
export function parseSubscriptionKey(key: string): {
  courtId: string;
  day: number;
  hour: number;
} {
  const parts = key.split('#');
  if (parts.length !== 3) {
    throw new Error(`Invalid subscription key format: ${key}`);
  }
  
  const [courtId, dayStr, hourStr] = parts;
  const day = parseInt(dayStr, 10);
  const hour = parseInt(hourStr, 10);
  
  if (isNaN(day) || isNaN(hour)) {
    throw new Error(`Invalid subscription key format: ${key}`);
  }
  
  return { courtId, day, hour };
}
