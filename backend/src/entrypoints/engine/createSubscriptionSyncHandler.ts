import { BatchProcessor, EventType, processPartialResponse } from "@aws-lambda-powertools/batch";
import type { Context, DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";
import type { SyncSubscriptions, SyncSubscriptionsResult } from "../../application/use-cases/SyncSubscriptions";
import type { Preferences } from "../../domain/preferences/Preferences";
import type { UserId } from "../../domain/shared/UserId";
import type { LogSink } from "../shared/observability";

/** One UserPreferences stream record as the arguments of SyncSubscriptions.execute. */
export interface DecodedPreferencesChange {
  readonly userId: UserId;
  /** The preferences now stored, or null when the item was deleted. */
  readonly current: Preferences | null;
}

export interface SubscriptionSyncDeps {
  /** Structural, so the factory needs no adapter import (R14.2); decodePreferencesChange fits it. */
  readonly decode: (record: DynamoDBRecord) => DecodedPreferencesChange;
  readonly syncSubscriptions: Pick<SyncSubscriptions, "execute">;
  readonly logger: LogSink;
}

export type SubscriptionSyncHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;

/**
 * The subscription-sync handler, built from its decoder, use case and logger so tests can run it without
 * composition. Each UserPreferences stream record makes that user's subscription rows match the record's image
 * (AP-12, AP-13). A record that fails to decode or sync is reported in `batchItemFailures` while the others still
 * run (R11.6).
 */
export function createSubscriptionSyncHandler(deps: SubscriptionSyncDeps): SubscriptionSyncHandler {
  const handleRecord = async (record: DynamoDBRecord): Promise<void> => {
    try {
      const change: DecodedPreferencesChange = deps.decode(record);
      const result: SyncSubscriptionsResult = await deps.syncSubscriptions.execute(change.userId, change.current);
      // Counts only: the images hold the user's email and name, which no log line may carry (R9.4).
      deps.logger.info("subscriptions synced", {
        userId: result.userId,
        eventName: record.eventName,
        added: result.added,
        removed: result.removed,
      });
    } catch (error: unknown) {
      // Logged here because Powertools reports the record by sequence number only; this line says why it failed.
      // A plain { name, message } keeps the stack out and the shape independent of how Powertools serialises Errors.
      deps.logger.error("subscription sync failed", {
        eventID: record.eventID,
        sequenceNumber: record.dynamodb?.SequenceNumber,
        error: describeError(error),
      });
      throw error;
    }
  };

  return async (event: DynamoDBStreamEvent, context: Context): Promise<DynamoDBBatchResponse> => {
    deps.logger.addContext(context);
    // A new processor per invocation, so a warm container can't carry one batch's failures into the next response.
    // Records run one after another: two records for one user must apply in stream order, or the older image's
    // rows could be written last (D16).
    const processor: BatchProcessor = new BatchProcessor(EventType.DynamoDBStreams);
    return processPartialResponse(event, handleRecord, processor, { processInParallel: false });
  };
}

// Anything can be thrown in JavaScript; the log line needs a name and a message either way.
function describeError(error: unknown): { name: string; message: string } {
  return error instanceof Error ? { name: error.name, message: error.message } : { name: "Error", message: String(error) };
}
