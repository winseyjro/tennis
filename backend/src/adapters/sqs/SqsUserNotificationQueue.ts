import {
  SendMessageBatchCommand,
  type BatchResultErrorEntry,
  type SendMessageBatchCommandOutput,
  type SendMessageBatchRequestEntry,
  type SQSClient,
} from "@aws-sdk/client-sqs";
import {
  UserNotificationMessage,
  type NotificationKind,
  type UserNotificationQueue,
} from "../../application/ports/UserNotificationQueue";
import type { UserId } from "../../domain/shared/UserId";

/** SQS accepts at most 10 entries in one SendMessageBatch request. */
const MAX_BATCH_SIZE: number = 10;

/** One entry SQS reported in a SendMessageBatch response's `Failed` list, mapped back to its user. */
export interface FailedUserNotification {
  readonly userId: string;
  readonly code: string;
  readonly message: string;
}

export class UserNotificationQueueError extends Error {
  // The stream handler's error log shows the name; without this it would read "Error".
  override readonly name: string = "UserNotificationQueueError";

  // User IDs are Cognito `sub`s, not personal data on their own, so the message may name them (R5.2).
  constructor(readonly failures: readonly FailedUserNotification[]) {
    super(
      `SQS rejected ${failures.length} message(s): ` +
      failures.map((f) => `${f.userId} (${f.code}: ${f.message})`).join("; "),
    );
  }
}

/**
 * The UserNotificationQueue port on SQS. It mirrors SqsCourtCheckQueue rather than sharing a generic with it, so S02
 * code stays unchanged (D20). `client` is anything with SQSClient's `send`, so tests pass a recording client instead
 * of an SDK mock (D16).
 */
export class SqsUserNotificationQueue implements UserNotificationQueue {
  constructor(
    private readonly client: Pick<SQSClient, "send">,
    private readonly queueUrl: string,
  ) { }

  /**
   * Sends one message per user in SendMessageBatch calls of at most 10, in list order (R5.1).
   *
   * Entries SQS rejects don't stop later batches: every batch is sent and the rejected entries are then thrown
   * together as one UserNotificationQueueError (R5.2), so users SQS would have accepted still get their message. A
   * `send` that rejects outright (credentials, network, throttling after SDK retries) is rethrown unchanged at once,
   * because later calls would most likely fail the same way.
   */
  async enqueue(userIds: readonly UserId[]): Promise<void> {
    const failures: FailedUserNotification[] = [];
    for (let start: number = 0; start < userIds.length; start += MAX_BATCH_SIZE) {
      failures.push(...(await this.sendBatch(userIds.slice(start, start + MAX_BATCH_SIZE))));
    }
    if (failures.length > 0) throw new UserNotificationQueueError(failures);
  }

  /**
   * Sends one message with `kind` (S14 D5 welcome, S19 saved) as a one-entry SendMessageBatch, so a rejected entry
   * goes through the same failure handling as `enqueue` and the grant stays `sqs:SendMessage`.
   */
  async enqueueKind(userId: UserId, kind: NotificationKind): Promise<void> {
    const failures: FailedUserNotification[] = await this.sendBatch([userId], kind);
    if (failures.length > 0) throw new UserNotificationQueueError(failures);
  }

  private async sendBatch(batch: readonly UserId[], kind?: NotificationKind): Promise<FailedUserNotification[]> {
    // Entry IDs only need to be distinct within one request and match [A-Za-z0-9_-]{1,80}; the position in the
    // batch is both, and maps a failed entry straight back to its user.
    const entries: SendMessageBatchRequestEntry[] = batch.map((userId, index) => ({
      Id: String(index),
      MessageBody: encode(userId, kind),
    }));
    const response: SendMessageBatchCommandOutput = await this.client.send(new SendMessageBatchCommand({ QueueUrl: this.queueUrl, Entries: entries }));
    // SQS may omit `Failed` when every entry was accepted.
    return (response.Failed ?? []).map((failed) => toFailure(failed, batch));
  }
}

/** The body is built through the shared schema, so the producer can't send a body the notifier would reject (R5.1). */
function encode(userId: UserId, kind?: NotificationKind): string {
  // `kind` is left out entirely for alerts, so their bodies stay `{"userId":"…"}`.
  return JSON.stringify(UserNotificationMessage.parse(kind === undefined ? { userId: userId.value } : { userId: userId.value, kind }));
}

function toFailure(failed: BatchResultErrorEntry, batch: readonly UserId[]): FailedUserNotification {
  const userId: UserId | undefined = failed.Id === undefined ? undefined : batch[Number(failed.Id)];
  return {
    // An ID that isn't one of ours shouldn't happen; keep it in the message rather than drop the failure.
    userId: userId?.value ?? `(unknown entry ${failed.Id ?? "without Id"})`,
    code: failed.Code ?? "(no code)",
    message: failed.Message ?? "(no message)",
  };
}
