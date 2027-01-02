import { systemClock } from "../adapters/clock/systemClock";
import type { Clock } from "../application/ports/Clock";
import { DynamoSubscriptionRepository } from "../adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { SqsUserNotificationQueue } from "../adapters/sqs/SqsUserNotificationQueue";
import { QueueSavedEmail } from "../application/use-cases/QueueSavedEmail";
import { QueueWelcome } from "../application/use-cases/QueueWelcome";
import { SyncSubscriptions } from "../application/use-cases/SyncSubscriptions";
import { loadEnv, SubscriptionSyncEnv } from "../config/env";
import { documentClient, sqsClient } from "./clients";

/**
 * The subscription-sync function's use case with its production adapter. Without an argument it parses process.env,
 * so a function deployed without COURT_SUBSCRIPTION_TABLE fails at cold start naming the variable; tests pass an
 * explicit env. The function gets no UserPreferences table name, so it can't write back to the stream it reads
 * (R13.5).
 */
export function buildSyncSubscriptions(
  env: Pick<SubscriptionSyncEnv, "COURT_SUBSCRIPTION_TABLE"> = loadEnv(SubscriptionSyncEnv),
): SyncSubscriptions {
  return new SyncSubscriptions(
    new DynamoSubscriptionRepository(new DynamoTable(documentClient(), env.COURT_SUBSCRIPTION_TABLE)),
  );
}

/**
 * S14: the welcome email's use case on the user-notification queue. Without an argument it parses process.env, so a
 * function deployed without USER_NOTIFICATION_QUEUE_URL fails at cold start naming the variable (R9.3).
 */
export function buildQueueWelcome(
  env: Pick<SubscriptionSyncEnv, "USER_NOTIFICATION_QUEUE_URL"> = loadEnv(SubscriptionSyncEnv),
): QueueWelcome {
  return new QueueWelcome(new SqsUserNotificationQueue(sqsClient(), env.USER_NOTIFICATION_QUEUE_URL));
}

/** S19: the "alerts saved" email's use case, on the same queue and with the same environment as the welcome. */
export function buildQueueSavedEmail(
  env: Pick<SubscriptionSyncEnv, "USER_NOTIFICATION_QUEUE_URL"> = loadEnv(SubscriptionSyncEnv),
): QueueSavedEmail {
  return new QueueSavedEmail(new SqsUserNotificationQueue(sqsClient(), env.USER_NOTIFICATION_QUEUE_URL));
}
/**
 * S14: the clock the handler measures a stream record's age against. Exported from composition because entrypoints
 * may import only a stream decoder from the adapters (R10.6).
 */
export const subscriptionSyncClock: Clock = systemClock;
