import { systemClock } from "../adapters/clock/systemClock";
import { DynamoSlotRepository } from "../adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { DynamoNotificationRepository } from "../adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { DynamoPreferencesRepository } from "../adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { PacedEmailSender } from "../adapters/ses/PacedEmailSender";
import { SesEmailSender } from "../adapters/ses/SesEmailSender";
import { EmailComposer } from "../application/services/EmailComposer";
import { NotifyUser } from "../application/use-cases/NotifyUser";
import { loadEnv, NotifierEnv } from "../config/env";
import { CourtCatalogue } from "../domain/courts/CourtCatalogue";
import { COURTS } from "../domain/courts/courts";
import { documentClient, sesClient } from "./clients";

/**
 * The least time between the starts of two sends from one container: the SES sandbox allows 1 email a second (Q7).
 * It lives here because only the notifier's wiring uses it (D21).
 */
export const SEND_INTERVAL_MS: number = 1_000;

/**
 * The From display name of alert emails, matching the auth emails' sender name (S13 D19). A constant rather than a
 * variable, because it is the same in every stage and isn't part of the IAM condition.
 */
export const SENDER_NAME: string = "CourtPing";

/**
 * The notifier's use case with its production adapters. Without an argument it parses process.env, so a function
 * deployed without one of its table names, SENDER_ADDRESS, SES_CONFIGURATION_SET or SITE_URL fails at cold start
 * naming the variable; tests pass an explicit env. The sender address comes only from SENDER_ADDRESS (R8.4).
 */
export function buildNotifyUser(env: NotifierEnv = loadEnv(NotifierEnv)): NotifyUser {
  const client = documentClient();
  return new NotifyUser(
    new DynamoPreferencesRepository(new DynamoTable(client, env.USER_PREFERENCES_TABLE)),
    new DynamoSlotRepository(new DynamoTable(client, env.COURT_AVAILABILITY_TABLE)),
    new DynamoNotificationRepository(new DynamoTable(client, env.NOTIFICATION_HISTORY_TABLE)),
    // One paced sender per cold start, so the spacing also holds across warm invocations of the container (D7).
    new PacedEmailSender(
      new SesEmailSender(sesClient(), {
        senderAddress: env.SENDER_ADDRESS,
        senderName: SENDER_NAME,
        configurationSetName: env.SES_CONFIGURATION_SET,
      }),
      { minIntervalMs: SEND_INTERVAL_MS, nowMs: Date.now, sleep },
    ),
    new EmailComposer(new CourtCatalogue(COURTS), env.SITE_URL),
    systemClock,
    // Unset means no guard, as in prod (S13 D14).
    { allowedRecipients: env.ALLOWED_RECIPIENTS ?? null },
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve: () => void) => setTimeout(resolve, ms));
}
