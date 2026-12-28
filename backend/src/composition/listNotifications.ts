import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { DynamoNotificationRepository } from "../adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { ListNotifications } from "../application/use-cases/ListNotifications";
import { loadEnv, NotificationsApiEnv } from "../config/env";
import { documentClient } from "./clients";

/**
 * The list-notifications function's use case with its production adapter. Without an argument it parses
 * process.env, so a function deployed without NOTIFICATION_HISTORY_TABLE fails at cold start naming the variable;
 * tests pass an explicit env.
 */
export function buildListNotifications(env: NotificationsApiEnv = loadEnv(NotificationsApiEnv)): ListNotifications {
  return new ListNotifications(
    new DynamoNotificationRepository(new DynamoTable(documentClient(), env.NOTIFICATION_HISTORY_TABLE)),
  );
}
