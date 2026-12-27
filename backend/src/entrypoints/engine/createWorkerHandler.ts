import { BatchProcessor, EventType, processPartialResponse } from "@aws-lambda-powertools/batch";
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import type { z } from "zod";
import { CourtCheckMessage } from "../../application/ports/CourtCheckQueue";
import type { CheckCourtAvailability, CheckCourtAvailabilityResult } from "../../application/use-cases/CheckCourtAvailability";
import { CourtId } from "../../domain/courts/CourtId";
import { ValidationError } from "../../domain/shared/errors";
import type { LogSink } from "../shared/observability";

export interface WorkerHandlerDeps {
  readonly checkCourt: Pick<CheckCourtAvailability, "execute">;
  readonly logger: LogSink;
}

export type WorkerHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

/**
 * The worker's handler, built from its use case and logger so tests can run it without composition (D8). Each SQS
 * record is one court check; a record that fails is reported in `batchItemFailures` so SQS retries only that court
 * (R8.3). When every record fails, Powertools throws `FullBatchFailureError` instead, which is the expected Lambda
 * error for the batch-size-1 event source (R12.4).
 */
export function createWorkerHandler(deps: WorkerHandlerDeps): WorkerHandler {
  const handleRecord = async (record: SQSRecord): Promise<void> => {
    try {
      const courtId: CourtId = parseBody(record.body);
      const result: CheckCourtAvailabilityResult = await deps.checkCourt.execute(courtId);
      deps.logger.info("court checked", {
        courtId: result.courtId,
        dates: result.dates,
        slotsFetched: result.slotsFetched,
        slotsWritten: result.slotsWritten,
      });
    } catch (error: unknown) {
      // Logged here, before Powertools takes the error, because this line is what names the failed court and date
      // (D31). Powertools Logger serialises an Error attribute to its name, message and stack.
      deps.logger.error("court check failed", { messageId: record.messageId, error: asError(error) });
      throw error;
    }
  };

  return async (event: SQSEvent, context: Context): Promise<SQSBatchResponse> => {
    deps.logger.addContext(context);
    // A new processor per invocation: it holds each batch's successes and failures, so nothing from one invocation
    // can leak into the next one's response. Records run one after another so a larger batch never multiplies the
    // load on Better beyond the event source's concurrency.
    const processor: BatchProcessor = new BatchProcessor(EventType.SQS);
    return processPartialResponse(event, handleRecord, processor, { processInParallel: false });
  };
}

/** The court ID in a court-check message body. Every way the body can be wrong becomes a ValidationError. */
function parseBody(body: string): CourtId {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch (error: unknown) {
    throw new ValidationError(`Court-check message body is not JSON: ${asError(error).message}`);
  }
  const result = CourtCheckMessage.safeParse(json);
  if (!result.success) {
    const details: string[] = result.error.issues.map(
      (issue: z.core.$ZodIssue) => `${issue.path.map(String).join(".") || "(body)"}: ${issue.message}`,
    );
    throw new ValidationError(`Invalid court-check message: ${details.join("; ")}`, details);
  }
  // CourtId.of throws ValidationError for an ID with characters a court ID can't have.
  return CourtId.of(result.data.courtId);
}

// Anything can be thrown in JavaScript; the log line and the record failure both need an Error.
function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
