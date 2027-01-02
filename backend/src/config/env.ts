import { z } from "zod";
import { ValidationError } from "../domain/shared/errors";

// The only module under backend/src that reads process.env (D10, enforced by ESLint `no-restricted-properties`).
// Each function has its own schema, so a function needs only its own variables. Objects aren't strict, because
// Lambda sets many other variables (AWS_REGION, TZ, …); unknown keys are stripped instead.

export const OrchestratorEnv = z.object({ COURT_CHECK_QUEUE_URL: z.string().min(1) });
export type OrchestratorEnv = z.infer<typeof OrchestratorEnv>;

export const WorkerEnv = z.object({ COURT_AVAILABILITY_TABLE: z.string().min(1) });
export type WorkerEnv = z.infer<typeof WorkerEnv>;

// The get and put preferences functions share one schema, because both read and write the same table.
export const PreferencesApiEnv = z.object({ USER_PREFERENCES_TABLE: z.string().min(1) });
export type PreferencesApiEnv = z.infer<typeof PreferencesApiEnv>;

export const NotificationsApiEnv = z.object({ NOTIFICATION_HISTORY_TABLE: z.string().min(1) });
export type NotificationsApiEnv = z.infer<typeof NotificationsApiEnv>;

// The queue URL is for the welcome email (S14 R9.3): the function is a producer on the user-notification queue.
export const SubscriptionSyncEnv = z.object({
  COURT_SUBSCRIPTION_TABLE: z.string().min(1),
  USER_NOTIFICATION_QUEUE_URL: z.string().min(1),
});
export type SubscriptionSyncEnv = z.infer<typeof SubscriptionSyncEnv>;
export const StreamHandlerEnv = z.object({
  COURT_SUBSCRIPTION_TABLE: z.string().min(1),
  USER_NOTIFICATION_QUEUE_URL: z.string().min(1),
});
export type StreamHandlerEnv = z.infer<typeof StreamHandlerEnv>;
// The dev recipient guard (S13 D14). Unset means no guard; set, it must name at least one address, so a deploy that
// meant to restrict recipients can't silently allow everyone. Every entry is checked, so an empty one between commas
// fails too. Lower-cased here, so the use case compares with one toLowerCase on the preferences' side.
const AllowedRecipients = z
  .string()
  .transform((value: string) => value.split(","))
  .pipe(z.array(z.email()).min(1))
  .transform(
    (entries: string[]): ReadonlySet<string> => new Set(entries.map((entry: string) => entry.toLowerCase())),
  );

// The base of the alert email's alerts link (S13 Q8, D15). https only, so an email never links to the site over plain
// http; no trailing slash, because EmailComposer appends "/alerts" and "//alerts" is a different path.
const SiteUrl = z
  .url({ protocol: /^https$/ })
  .refine((value: string) => !value.endsWith("/"), { message: "must not end with a slash" });

// SENDER_ADDRESS is checked as an address here, so a bad deploy fails at cold start rather than at the first send.
export const NotifierEnv = z.object({
  USER_PREFERENCES_TABLE: z.string().min(1),
  COURT_AVAILABILITY_TABLE: z.string().min(1),
  NOTIFICATION_HISTORY_TABLE: z.string().min(1),
  SENDER_ADDRESS: z.email(),
  SES_CONFIGURATION_SET: z.string().min(1),
  ALLOWED_RECIPIENTS: AllowedRecipients.optional(),
  SITE_URL: SiteUrl,
});
export type NotifierEnv = z.infer<typeof NotifierEnv>;

// The support-inbox Forwarder (S16 R6.2). Addresses aren't format-checked here: the CDK stack sets them from config.ts.
export const SupportForwarderEnv = z.object({
  INBOUND_BUCKET: z.string().min(1),
  FORWARD_TO: z.string().min(1),
  FORWARDING_ADDRESS: z.string().min(1),
});
export type SupportForwarderEnv = z.infer<typeof SupportForwarderEnv>;
/**
 * Parses `env` (process.env by default) with `schema`, once at cold start. Throws a ValidationError naming each bad
 * variable. The message holds only variable names and Zod's issue text, never a value, because it reaches the
 * cold-start log and the environment may hold credentials.
 */
export function loadEnv<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv = process.env): z.output<T> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const details: string[] = result.error.issues.map(
    (issue: z.core.$ZodIssue) => `${issue.path.map(String).join(".") || "(environment)"}: ${issue.message}`,
  );
  throw new ValidationError(`Invalid environment: ${details.join("; ")}`, details);
}
