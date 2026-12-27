import {
  SendMessageBatchCommand,
  type BatchResultErrorEntry,
  type SendMessageBatchCommandOutput,
  type SendMessageBatchRequestEntry,
  type SQSClient,
} from "@aws-sdk/client-sqs";
import { CourtCheckMessage, type CourtCheckQueue } from "../../application/ports/CourtCheckQueue";
import type { CourtId } from "../../domain/courts/CourtId";

/** SQS accepts at most 10 entries in one SendMessageBatch request. */
const MAX_BATCH_SIZE: number = 10;

/** One entry SQS reported in a SendMessageBatch response's `Failed` list, mapped back to its court. */
export interface FailedCourtCheck {
  readonly courtId: string;
  readonly code: string;
  readonly message: string;
}

export class CourtCheckQueueError extends Error {
  // The orchestrator's error log shows the name; without this it would read "Error".
  override readonly name: string = "CourtCheckQueueError";

  constructor(readonly failures: readonly FailedCourtCheck[]) {
    super(
      `SQS rejected ${failures.length} court-check message(s): ` +
      failures.map((f) => `${f.courtId} (${f.code}: ${f.message})`).join("; "),
    );
  }
}

/**
 * The CourtCheckQueue port on SQS. `client` is anything with SQSClient's `send`, so tests pass a recording client
 * instead of an SDK mock (D16).
 */
export class SqsCourtCheckQueue implements CourtCheckQueue {
  constructor(
    private readonly client: Pick<SQSClient, "send">,
    private readonly queueUrl: string,
  ) { }

  /**
   * Sends one message per court in SendMessageBatch calls of at most 10, in court order (R2.2).
   *
   * Entries SQS rejects don't stop later batches: every batch is sent and the rejected entries are then thrown
   * together as one CourtCheckQueueError (R2.5). The orchestrator has no async retry and the next run is 15 minutes
   * later, so stopping early would also skip courts SQS would have accepted. A `send` that rejects outright
   * (credentials, network, throttling after SDK retries) is rethrown unchanged at once, because later calls would
   * most likely fail the same way.
   */
  async enqueue(courtIds: readonly CourtId[]): Promise<void> {
    const failures: FailedCourtCheck[] = [];
    for (let start: number = 0; start < courtIds.length; start += MAX_BATCH_SIZE) {
      failures.push(...(await this.sendBatch(courtIds.slice(start, start + MAX_BATCH_SIZE))));
    }
    if (failures.length > 0) throw new CourtCheckQueueError(failures);
  }

  private async sendBatch(batch: readonly CourtId[]): Promise<FailedCourtCheck[]> {
    // Entry IDs only need to be distinct within one request and match [A-Za-z0-9_-]{1,80}; the position in the
    // batch is both, and maps a failed entry straight back to its court.
    const entries: SendMessageBatchRequestEntry[] = batch.map((courtId, index) => ({
      Id: String(index),
      MessageBody: encode(courtId),
    }));
    const response: SendMessageBatchCommandOutput = await this.client.send(new SendMessageBatchCommand({ QueueUrl: this.queueUrl, Entries: entries }));
    // SQS may omit `Failed` when every entry was accepted.
    return (response.Failed ?? []).map((failed) => toFailure(failed, batch));
  }
}

/** The body is built through the shared schema, so the producer can't send a body the worker would reject (D7). */
function encode(courtId: CourtId): string {
  return JSON.stringify(CourtCheckMessage.parse({ courtId: courtId.value }));
}

function toFailure(failed: BatchResultErrorEntry, batch: readonly CourtId[]): FailedCourtCheck {
  const courtId: CourtId | undefined = failed.Id === undefined ? undefined : batch[Number(failed.Id)];
  return {
    // An ID that isn't one of ours shouldn't happen; keep it in the message rather than drop the failure.
    courtId: courtId?.value ?? `(unknown entry ${failed.Id ?? "without Id"})`,
    code: failed.Code ?? "(no code)",
    message: failed.Message ?? "(no message)",
  };
}
