import { BatchProcessor, EventType, processPartialResponse } from "@aws-lambda-powertools/batch";
import type { Context, DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";
import type {
  FindSubscribersForOpenedSlots,
  FindSubscribersResult,
} from "../../application/use-cases/FindSubscribersForOpenedSlots";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotChange } from "../../domain/slots/SlotChange";
import type { LogSink } from "../shared/observability";
export interface StreamHandlerDeps {
  /** Turns one CourtAvailability stream record into a slot change, or null for a record to skip (REMOVE). */
  readonly decode: (record: DynamoDBRecord) => SlotChange | null;
  /** Structural, so the factory needs no composition or adapter import (S06 R13.1). */
  readonly findSubscribers: Pick<FindSubscribersForOpenedSlots, "execute">;
  readonly logger: LogSink;
}
export type StreamHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;
interface DecodedRecord {
  readonly record: DynamoDBRecord;
  readonly change: SlotChange;
}
/**
 * The stream handler, built from its decoder, AP-04 use case and logger so tests can run it without composition
 * (D8). It logs `slot opened` for every record whose change opens a slot, then runs Find_Subscribers once for the
 * whole batch, because AP-04's deduplication across records is the point of the batch (S06 D13). A batch that opens
 * nothing makes no lookup and writes no line (S06 D14). A record the decoder rejects is reported in
 * `batchItemFailures` by its sequence number while the others still run (R9.5); a failed lookup or enqueue fails
 * every decoded record, so the mapping retries and bisects (S06 D15).
 */
export function createStreamHandler(deps: StreamHandlerDeps): StreamHandler {
  return async (event: DynamoDBStreamEvent, context: Context): Promise<DynamoDBBatchResponse> => {
    deps.logger.addContext(context);
    const failed: Map<DynamoDBRecord, Error> = new Map<DynamoDBRecord, Error>();
    const decoded: DecodedRecord[] = [];
    for (const record of event.Records) {
      try {
        const change: SlotChange | null = deps.decode(record);
        if (change !== null) decoded.push({ record, change });
      } catch (error: unknown) {
        // Logged here because Powertools reports the record by sequence number only; this line says why it failed.
        deps.logger.error("slot change undecodable", {
          eventID: record.eventID,
          sequenceNumber: record.dynamodb?.SequenceNumber,
          error: describeError(error),
        });
        failed.set(record, asError(error));
      }
    }
    const openings: readonly DecodedRecord[] = decoded.filter((d: DecodedRecord) => d.change.opensSlot());
    for (const { record, change } of openings) logOpened(deps.logger, record, change);
    if (openings.length > 0) {
      try {
        // Every decoded change, not only the openings: the use case owns the opensSlot filter.
        const result: FindSubscribersResult = await deps.findSubscribers.execute(
          decoded.map((d: DecodedRecord) => d.change),
        );
        deps.logger.info("subscribers queued", {
          slotsOpened: result.slotsOpened,
          keysQueried: result.keysQueried,
          usersQueued: result.usersQueued,
        });
      } catch (error: unknown) {
        deps.logger.error("subscribers lookup failed", { records: decoded.length, error: describeError(error) });
        for (const { record } of decoded) failed.set(record, asError(error));
      }
    }
    // Powertools only reports the outcomes decided above, so a record with no SequenceNumber is still reported as ""
    // and a batch where everything failed still throws FullBatchFailureError, as in S02 (D13). The map is keyed by
    // the record objects, which Powertools passes through unchanged. A new processor per invocation, so one
    // invocation's failures can't appear in the next one's response.
    const processor: BatchProcessor = new BatchProcessor(EventType.DynamoDBStreams);
    const report = async (record: DynamoDBRecord): Promise<void> => {
      const error: Error | undefined = failed.get(record);
      if (error !== undefined) throw error;
    };
    return processPartialResponse(event, report, processor, { processInParallel: false });
  };
}
function logOpened(logger: LogSink, record: DynamoDBRecord, change: SlotChange): void {
  const slot: CourtSlot = change.after;
  logger.info("slot opened", {
    courtId: slot.id.courtId.value,
    date: slot.id.date.toString(),
    startTime: slot.id.startTime,
    spaces: slot.spaces,
    costPence: slot.costPence,
    eventName: record.eventName,
  });
}
// A plain { name, message }: the Logger copies every own property of an Error, which could carry a ValidationError's
// details or an SDK error's metadata into the line (S06 D17). Anything can be thrown in JavaScript, so a non-Error
// still gets a name and a message.
function describeError(error: unknown): { name: string; message: string } {
  return error instanceof Error ? { name: error.name, message: error.message } : { name: "Error", message: String(error) };
}
// The reporter always throws an Error, so a thrown string or object fails its record the same way an Error does.
function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
