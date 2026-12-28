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

export const SubscriptionSyncEnv = z.object({ COURT_SUBSCRIPTION_TABLE: z.string().min(1) });
export type SubscriptionSyncEnv = z.infer<typeof SubscriptionSyncEnv>;
export const StreamHandlerEnv = z.object({
  COURT_SUBSCRIPTION_TABLE: z.string().min(1),
  USER_NOTIFICATION_QUEUE_URL: z.string().min(1),
});
export type StreamHandlerEnv = z.infer<typeof StreamHandlerEnv>;
// SENDER_ADDRESS is checked as an address here, so a bad deploy fails at cold start rather than at the first send.
export const NotifierEnv = z.object({
  USER_PREFERENCES_TABLE: z.string().min(1),
  COURT_AVAILABILITY_TABLE: z.string().min(1),
  NOTIFICATION_HISTORY_TABLE: z.string().min(1),
  SENDER_ADDRESS: z.email(),
  SES_CONFIGURATION_SET: z.string().min(1),
});
export type NotifierEnv = z.infer<typeof NotifierEnv>;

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
