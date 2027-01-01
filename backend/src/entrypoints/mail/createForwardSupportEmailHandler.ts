import type { Context } from "aws-lambda";
import { z } from "zod";
import type { ForwardSupportEmail } from "../../application/use-cases/ForwardSupportEmail";
import { ValidationError } from "../../domain/shared/errors";
import type { LogSink } from "../shared/observability";
export interface ForwardSupportEmailHandlerDeps {
  /** Structural, so the factory needs no composition or adapter import (S06 R13.1). */
  readonly forwardSupportEmail: Pick<ForwardSupportEmail, "execute">;
  readonly logger: LogSink;
}
export type ForwardSupportEmailHandler = (event: unknown, context: Context) => Promise<void>;
// Only the fields the use case needs. Unknown keys are stripped, so the addresses and headers in the event are never
// read (R4.6). SES's Lambda action delivers exactly one record.
const Verdict = z.object({ status: z.enum(["PASS", "FAIL", "GRAY", "PROCESSING_FAILED", "DISABLED"]) });
const SesEvent = z.object({
  Records: z
    .array(
      z.object({
        ses: z.object({
          mail: z.object({ messageId: z.string().min(1) }),
          receipt: z.object({ spamVerdict: Verdict, virusVerdict: Verdict }),
        }),
      }),
    )
    .min(1),
});
/**
 * The Forwarder's handler, built from its use case and logger so tests can run it without composition (D8). An event
 * that doesn't match the schema throws a ValidationError before S3 or SES is touched (R4.7); a failure in the use
 * case propagates, so Lambda retries the asynchronous invocation (R4.5).
 */
export function createForwardSupportEmailHandler(deps: ForwardSupportEmailHandlerDeps): ForwardSupportEmailHandler {
  return async (event: unknown, context: Context): Promise<void> => {
    deps.logger.addContext(context);
    const result = SesEvent.safeParse(event);
    if (!result.success) {
      // Issue paths and text only: the event holds addresses, and Zod doesn't quote values here, but nothing is
      // passed on beyond names.
      const details: string[] = result.error.issues.map(
        (issue: z.core.$ZodIssue) => `${issue.path.map(String).join(".") || "(event)"}: ${issue.message}`,
      );
      throw new ValidationError(`Invalid SES event: ${details.join("; ")}`, details);
    }
    const { mail, receipt } = result.data.Records[0]!.ses;
    await deps.forwardSupportEmail.execute({
      messageId: mail.messageId,
      spamVerdict: receipt.spamVerdict.status,
      virusVerdict: receipt.virusVerdict.status,
    });
  };
}
