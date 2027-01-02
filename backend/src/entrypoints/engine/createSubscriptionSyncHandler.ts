import { BatchProcessor, EventType, processPartialResponse } from "@aws-lambda-powertools/batch";
import type { Context, DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";
import type { Clock } from "../../application/ports/Clock";
import type { NotificationKind } from "../../application/ports/UserNotificationQueue";
import type { QueueSavedEmail } from "../../application/use-cases/QueueSavedEmail";
import type { QueueWelcome } from "../../application/use-cases/QueueWelcome";
import type { SyncSubscriptions, SyncSubscriptionsResult } from "../../application/use-cases/SyncSubscriptions";
import type { Preferences } from "../../domain/preferences/Preferences";
import type { UserId } from "../../domain/shared/UserId";
import type { LogSink } from "../shared/observability";

/** One UserPreferences stream record as the arguments of SyncSubscriptions.execute. */
export interface DecodedPreferencesChange {
  readonly userId: UserId;
  /** The preferences now stored, or null when the item was deleted. */
  readonly current: Preferences | null;
  /** S19: the OldImage of a MODIFY, or null (INSERT, REMOVE, or an OldImage that is missing or unreadable). */
  readonly previous: Preferences | null;
}

export interface SubscriptionSyncDeps {
  /** Structural, so the factory needs no adapter import (R14.2); decodePreferencesChange fits it. */
  readonly decode: (record: DynamoDBRecord) => DecodedPreferencesChange;
  readonly syncSubscriptions: Pick<SyncSubscriptions, "execute">;
  /** S14: queues the welcome email for a fresh first save. */
  readonly queueWelcome: Pick<QueueWelcome, "execute">;
  /** S19: queues the "alerts saved" email for a later save that changed the user's choices. */
  readonly queueSaved: Pick<QueueSavedEmail, "execute">;
  /** S14: the age of a stream record is measured against this clock. */
  readonly clock: Clock;
  readonly logger: LogSink;
}

/**
 * S14 D4: a record this old or older queues no welcome. The sync mapping starts at TRIM_HORIZON with a 24-hour
 * maxRecordAge, so a recreated mapping or a backed-up shard would otherwise welcome saves made hours ago. 15 minutes
 * is one polling cycle.
 */
export const WELCOME_MAX_RECORD_AGE_MS: number = 15 * 60 * 1000;

/**
 * Which email a record earns, or null. Both kinds need alerts on and a record under 15 minutes old (S14 D4); a record
 * without ApproximateCreationDateTime has no known age, so it earns none.
 * - INSERT is a first save (S14 D1): the welcome.
 * - MODIFY whose OldImage decoded and whose choices differ is a later save (S19 D5): the saved email. A pause isn't one
 *   (active is false), an unchanged save isn't one, and a missing OldImage fails closed rather than emailing blind.
 */
function emailKindFor(record: DynamoDBRecord, change: DecodedPreferencesChange, now: Date): NotificationKind | null {
  const current: Preferences | null = change.current;
  if (current === null || !current.active) return null;
  const createdSeconds: number | undefined = record.dynamodb?.ApproximateCreationDateTime;
  if (createdSeconds === undefined || now.getTime() - createdSeconds * 1000 >= WELCOME_MAX_RECORD_AGE_MS) return null;
  if (record.eventName === "INSERT") return "welcome";
  if (record.eventName === "MODIFY" && change.previous !== null && !current.sameChoicesAs(change.previous)) return "saved";
  return null;
}
export type SubscriptionSyncHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;

/**
 * The subscription-sync handler, built from its decoder, use case and logger so tests can run it without
 * composition. Each UserPreferences stream record makes that user's subscription rows match the record's image
 * (AP-12, AP-13). A record that fails to decode or sync is reported in `batchItemFailures` while the others still
 * run (R11.6).
 */
export function createSubscriptionSyncHandler(deps: SubscriptionSyncDeps): SubscriptionSyncHandler {
  const queueWelcome = async (userId: UserId): Promise<void> => {
    try {
      await deps.queueWelcome.execute(userId);
      deps.logger.info("welcome queued", { userId: userId.value });
    } catch (error: unknown) {
      deps.logger.warn("welcome not queued", { userId: userId.value, error: describeError(error) });
    }
  };

  const queueSaved = async (userId: UserId): Promise<void> => {
    try {
      await deps.queueSaved.execute(userId);
    } catch (error: unknown) {
      // Warn only: no success line, because the S19 R11.7 test counts log lines.
      deps.logger.warn("saved email not queued", { userId: userId.value, error: describeError(error) });
    }
  };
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
      const kind: NotificationKind | null = emailKindFor(record, change, deps.clock.now());
      if (kind === "saved") {
        await queueSaved(change.userId);
      } else if (kind === "welcome") {
        // Best effort (D3): the rows are synced, and failing the record would retry an idempotent sync and then
        // send it to SyncFailures, all for one optional email. Only records under 15 minutes old get here (D4).
        // Logged apart from the try below so a failed enqueue isn't reported as "subscription sync failed".
        await queueWelcome(change.userId);
      }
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
