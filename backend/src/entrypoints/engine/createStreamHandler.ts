import { BatchProcessor, EventType, processPartialResponse } from "@aws-lambda-powertools/batch";
import type { Context, DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotChange } from "../../domain/slots/SlotChange";
import type { LogSink } from "../shared/observability";

export interface StreamHandlerDeps {
  /** Turns one CourtAvailability stream record into a slot change, or null for a record to skip (REMOVE). */
  readonly decode: (record: DynamoDBRecord) => SlotChange | null;
  readonly logger: LogSink;
}

export type StreamHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;

/**
 * The stream handler, built from its decoder and logger so tests can run it without composition (D8). It logs
 * `slot opened` for every record whose change opens a slot and nothing for any other record (D9). A record the
 * decoder rejects is reported in `batchItemFailures` by its sequence number while the others still run (R9.5).
 */
export function createStreamHandler(deps: StreamHandlerDeps): StreamHandler {
  // Async because processPartialResponse expects a record handler that returns a promise; decoding itself is sync.
  const handleRecord = async (record: DynamoDBRecord): Promise<void> => {
    const change: SlotChange | null = deps.decode(record);
    if (change === null || !change.opensSlot()) return;
    const slot: CourtSlot = change.after;
    deps.logger.info("slot opened", {
      courtId: slot.id.courtId.value,
      date: slot.id.date.toString(),
      startTime: slot.id.startTime,
      spaces: slot.spaces,
      costPence: slot.costPence,
      eventName: record.eventName,
    });
  };

  return async (event: DynamoDBStreamEvent, context: Context): Promise<DynamoDBBatchResponse> => {
    deps.logger.addContext(context);
    // A new processor per invocation, so one invocation's failures can't appear in the next one's response.
    const processor: BatchProcessor = new BatchProcessor(EventType.DynamoDBStreams);
    return processPartialResponse(event, handleRecord, processor);
  };
}
