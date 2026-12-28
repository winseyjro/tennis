import { DynamoSubscriptionRepository } from "../adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { SyncSubscriptions } from "../application/use-cases/SyncSubscriptions";
import { loadEnv, SubscriptionSyncEnv } from "../config/env";
import { documentClient } from "./clients";

/**
 * The subscription-sync function's use case with its production adapter. Without an argument it parses process.env,
 * so a function deployed without COURT_SUBSCRIPTION_TABLE fails at cold start naming the variable; tests pass an
 * explicit env. The function gets no UserPreferences table name, so it can't write back to the stream it reads
 * (R13.5).
 */
export function buildSyncSubscriptions(env: SubscriptionSyncEnv = loadEnv(SubscriptionSyncEnv)): SyncSubscriptions {
  return new SyncSubscriptions(
    new DynamoSubscriptionRepository(new DynamoTable(documentClient(), env.COURT_SUBSCRIPTION_TABLE)),
  );
}
