import { BatchProcessor, EventType, processPartialResponse } from "@aws-lambda-powertools/batch";
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import type { z } from "zod";
import type { Clock } from "../../application/ports/Clock";
import { CourtCheckMessage } from "../../application/ports/CourtCheckQueue";
import {
  type CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
  CourtCheckError,
  type FailedDate,
} from "../../application/use-cases/CheckCourtAvailability";
import { CourtId } from "../../domain/courts/CourtId";
import { ValidationError } from "../../domain/shared/errors";
import type { LogSink } from "../shared/observability";

/** A court check older than one polling cycle is stale: the next run has already queued a fresh one (S05 R8). */
export const STALE_AGE_MS = 900_000;

// SQS writes SentTimestamp as epoch milliseconds in decimal digits; anything else can't give a message age.
const SENT_TIMESTAMP_PATTERN: RegExp = /^\d+$/;

export interface WorkerHandlerDeps {
  readonly checkCourt: Pick<CheckCourtAvailability, "execute">;
  // Message ages are read from the port, so tests set them with FixedClock (S05 R8.4).
  readonly clock: Clock;
  readonly logger: LogSink;
}

export type WorkerHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

/**
 * The worker's handler, built from its use case and logger so tests can run it without composition (D8). Each SQS
 * record is one court check; a record that fails is reported in `batchItemFailures` so SQS retries only that court
 * (R8.3). When every record fails, Powertools throws `FullBatchFailureError` instead, which is the expected Lambda
 * error for the batch-size-1 event source (R12.4). A record older than STALE_AGE_MS is skipped and succeeds, so SQS
 * deletes a check the next run has already queued again (S05 R8, D6).
 */
export function createWorkerHandler(deps: WorkerHandlerDeps): WorkerHandler {
  const handleRecord = async (record: SQSRecord): Promise<void> => {
    try {
      // Age before body (S05 D17): an old malformed message is worthless, so it is dropped instead of cycling to
      // the DLQ.
      const sentTimestamp: string = readSentTimestamp(record);
      const ageMs: number = deps.clock.now().getTime() - Number(sentTimestamp);
      // Equal to the Stale_Age, or negative when the worker's clock is behind SQS's, is still fresh (S05 R8.2).
      if (ageMs > STALE_AGE_MS) {
        deps.logger.warn("court check skipped", {
          messageId: record.messageId,
          sentTimestamp,
          messageAgeSeconds: Math.floor(ageMs / 1_000),
        });
        return;
      }
      const courtId: CourtId = parseBody(record.body);
      const result: CheckCourtAvailabilityResult = await deps.checkCourt.execute(courtId);
      deps.logger.info("court checked", {
        courtId: result.courtId,
        dates: result.dates,
        slotsFetched: result.slotsFetched,
        slotsWritten: result.slotsWritten,
        slotsClosed: result.slotsClosed,
      });
    } catch (error: unknown) {
      // Logged here, before Powertools takes the error, because this line is what names the failed court and date
      // (D31). Powertools Logger serialises an Error attribute to its name, message and stack.
      deps.logger.error("court check failed", {
        messageId: record.messageId,
        error: asError(error),
        ...(error instanceof CourtCheckError ? { failedDates: error.failedDates.map(describeFailedDate) } : {}),
      });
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

/** The record's SentTimestamp attribute. A record without a usable one can't be judged, so it fails (S05 R8.3, D6). */
function readSentTimestamp(record: SQSRecord): string {
  // The SQS type says SentTimestamp is always a string; the event is external input, so it is checked anyway.
  const raw: unknown = record.attributes.SentTimestamp;
  if (typeof raw !== "string" || !SENT_TIMESTAMP_PATTERN.test(raw)) {
    const shown: string = raw === undefined ? "missing" : JSON.stringify(raw);
    throw new ValidationError(`SQS record has no valid SentTimestamp attribute: ${shown}`);
  }
  return raw;
}

/**
 * Plain { name, message } objects rather than Errors, so the line's shape doesn't depend on how Powertools serialises
 * Errors nested in arrays, and no stack is logged per date (S05 D18).
 */
function describeFailedDate(failed: FailedDate): { date: string; error: { name: string; message: string } } {
  return { date: failed.date, error: { name: failed.error.name, message: failed.error.message } };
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
