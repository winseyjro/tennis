import type { Context } from "aws-lambda";
import { z } from "zod";
import type { QueueCourtChecks } from "../../application/use-cases/QueueCourtChecks";
import { ValidationError } from "../../domain/shared/errors";
import type { LogSink } from "../shared/observability";

/**
 * The schedule's custom input (D2): Scheduler replaces `<aws.scheduler.scheduled-time>` with an ISO 8601 UTC
 * timestamp. It is not an EventBridge envelope, so the handler takes `unknown` and validates it here.
 */
export const OrchestratorEvent: z.ZodType<{ scheduledTime: string }> = z.object({ scheduledTime: z.iso.datetime() });
export type OrchestratorEvent = z.infer<typeof OrchestratorEvent>;

export interface OrchestratorResult {
  readonly courtsQueued: number;
}

export interface OrchestratorHandlerDeps {
  readonly queueCourtChecks: Pick<QueueCourtChecks, "execute">;
  readonly logger: LogSink;
}

export type OrchestratorHandler = (event: unknown, context: Context) => Promise<OrchestratorResult>;

/** The orchestrator's handler, built from its use case and logger so tests can run it without composition (D8). */
export function createOrchestratorHandler(deps: OrchestratorHandlerDeps): OrchestratorHandler {
  return async (event: unknown, context: Context): Promise<OrchestratorResult> => {
    deps.logger.addContext(context);
    const { scheduledTime } = parseEvent(event);
    // Errors propagate unchanged: the function has no async retry (R1.4), so the failed invocation is the record.
    const { courtsQueued } = await deps.queueCourtChecks.execute();
    // scheduledTime matches each run's log line to its schedule slot.
    deps.logger.info("court checks queued", { scheduledTime, courtsQueued });
    return { courtsQueued };
  };
}

function parseEvent(event: unknown): OrchestratorEvent {
  const result = OrchestratorEvent.safeParse(event);
  if (result.success) return result.data;
  const details: string[] = result.error.issues.map(
    (issue: z.core.$ZodIssue) => `${issue.path.map(String).join(".") || "(event)"}: ${issue.message}`,
  );
  throw new ValidationError(`Invalid orchestrator event: ${details.join("; ")}`, details);
}
