import { DynamoSubscriptionRepository } from "../adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { SqsUserNotificationQueue } from "../adapters/sqs/SqsUserNotificationQueue";
import { FindSubscribersForOpenedSlots } from "../application/use-cases/FindSubscribersForOpenedSlots";
import { loadEnv, StreamHandlerEnv } from "../config/env";
import { documentClient, sqsClient } from "./clients";
/**
 * The stream handler's AP-04 use case with its production adapters. Without an argument it parses process.env, so a
 * function deployed without COURT_SUBSCRIPTION_TABLE or USER_NOTIFICATION_QUEUE_URL fails at cold start naming the
 * variable; tests pass an explicit env.
 */
export function buildFindSubscribers(env: StreamHandlerEnv = loadEnv(StreamHandlerEnv)): FindSubscribersForOpenedSlots {
  return new FindSubscribersForOpenedSlots(
    new DynamoSubscriptionRepository(new DynamoTable(documentClient(), env.COURT_SUBSCRIPTION_TABLE)),
    new SqsUserNotificationQueue(sqsClient(), env.USER_NOTIFICATION_QUEUE_URL),
  );
}
