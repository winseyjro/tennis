import { systemClock } from "../adapters/clock/systemClock";
import { DynamoSlotRepository } from "../adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { DynamoNotificationRepository } from "../adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { DynamoPreferencesRepository } from "../adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { PacedEmailSender } from "../adapters/ses/PacedEmailSender";
import { SesEmailSender } from "../adapters/ses/SesEmailSender";
import { EmailComposer } from "../application/services/EmailComposer";
import { NotifyUser } from "../application/use-cases/NotifyUser";
import { SendSavedEmail } from "../application/use-cases/SendSavedEmail";
import { SendWelcomeEmail } from "../application/use-cases/SendWelcomeEmail";
import { loadEnv, NotifierEnv } from "../config/env";
import { CourtCatalogue } from "../domain/courts/CourtCatalogue";
import { COURTS } from "../domain/courts/courts";
import { documentClient, sesClient } from "./clients";

/**
 * The least time between the starts of two sends from one container. The production SES quota is 14 emails a second
 * (S13 task 13), and the Notifier runs at most 2 containers (maxConcurrency in NotificationEngine.ts), so the worst
 * case is 2 × 1,000 / 150 ≈ 13.3 a second, under the quota (S14 Q8). Raising maxConcurrency means working this
 * number out again. It lives here because only the notifier's wiring uses it (D21).
 */
export const SEND_INTERVAL_MS: number = 150;

/**
 * The From display name of alert emails, matching the auth emails' sender name (S13 D19). A constant rather than a
 * variable, because it is the same in every stage and isn't part of the IAM condition.
 */
export const SENDER_NAME: string = "CourtPing";

export interface Notifier {
  readonly notifyUser: NotifyUser;
  readonly sendWelcomeEmail: SendWelcomeEmail;
  readonly sendSavedEmail: SendSavedEmail;
}
/**
 * The notifier's three use cases with their production adapters. Without an argument it parses process.env, so a
 * function deployed without one of its table names, SENDER_ADDRESS, SES_CONFIGURATION_SET or SITE_URL fails at cold
 * start naming the variable; tests pass an explicit env. The sender address comes only from SENDER_ADDRESS (R8.4).
 */
export function buildNotifier(env: NotifierEnv = loadEnv(NotifierEnv)): Notifier {
  const client = documentClient();
  const preferences = new DynamoPreferencesRepository(new DynamoTable(client, env.USER_PREFERENCES_TABLE));
  const slots = new DynamoSlotRepository(new DynamoTable(client, env.COURT_AVAILABILITY_TABLE));
  const notifications = new DynamoNotificationRepository(new DynamoTable(client, env.NOTIFICATION_HISTORY_TABLE));
  // One paced sender per cold start, shared by all three use cases, so the spacing holds across alerts, welcomes and saved emails and
  // across warm invocations of the container (D7, S14 D12).
  const sender = new PacedEmailSender(
    new SesEmailSender(sesClient(), {
      senderAddress: env.SENDER_ADDRESS,
      senderName: SENDER_NAME,
      configurationSetName: env.SES_CONFIGURATION_SET,
    }),
    { minIntervalMs: SEND_INTERVAL_MS, nowMs: Date.now, sleep },
  );
  const composer = new EmailComposer(new CourtCatalogue(COURTS), env.SITE_URL);
  // Unset means no guard, as in prod (S13 D14).
  const limits = { allowedRecipients: env.ALLOWED_RECIPIENTS ?? null };
  return {
    notifyUser: new NotifyUser(preferences, slots, notifications, sender, composer, systemClock, limits),
    sendWelcomeEmail: new SendWelcomeEmail(preferences, slots, notifications, sender, composer, systemClock, limits),
    // Only AP-08: the saved email records a notification when it lists slots, and never reads History (S19 task 14).
    sendSavedEmail: new SendSavedEmail(preferences, slots, notifications, sender, composer, systemClock, limits),
  };
}
/** The alert use case alone, for callers that don't send welcomes. */
export function buildNotifyUser(env: NotifierEnv = loadEnv(NotifierEnv)): NotifyUser {
  return buildNotifier(env).notifyUser;
}
function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve: () => void) => setTimeout(resolve, ms));
}
