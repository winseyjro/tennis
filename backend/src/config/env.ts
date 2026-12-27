import { z } from "zod";
import { ValidationError } from "../domain/shared/errors";

// The only module under backend/src that reads process.env (D10, enforced by ESLint `no-restricted-properties`).
// Each function has its own schema, so a function needs only its own variables. Objects aren't strict, because
// Lambda sets many other variables (AWS_REGION, TZ, …); unknown keys are stripped instead.

export const OrchestratorEnv = z.object({ COURT_CHECK_QUEUE_URL: z.string().min(1) });
export type OrchestratorEnv = z.infer<typeof OrchestratorEnv>;

export const WorkerEnv = z.object({ COURT_AVAILABILITY_TABLE: z.string().min(1) });
export type WorkerEnv = z.infer<typeof WorkerEnv>;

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
