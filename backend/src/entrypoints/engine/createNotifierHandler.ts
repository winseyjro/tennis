import { BatchProcessor, EventType, processPartialResponse } from "@aws-lambda-powertools/batch";
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import type { z } from "zod";
import { type NotificationKind, UserNotificationMessage } from "../../application/ports/UserNotificationQueue";
import type { NotifyUser, NotifyUserResult } from "../../application/use-cases/NotifyUser";
import type { SendSavedEmail, SendSavedResult } from "../../application/use-cases/SendSavedEmail";
import type { SendWelcomeEmail, SendWelcomeResult } from "../../application/use-cases/SendWelcomeEmail";
import { ValidationError } from "../../domain/shared/errors";
import { UserId } from "../../domain/shared/UserId";
import type { LogSink } from "../shared/observability";

export interface NotifierHandlerDeps {
  /** Structural, so the factory needs no composition or adapter import (S06 R13.1). */
  readonly notifyUser: Pick<NotifyUser, "execute">;
  /** The first-save welcome (S14), structural for the same reason. */
  readonly sendWelcomeEmail: Pick<SendWelcomeEmail, "execute">;
  /** The "alerts saved" email (S19), structural for the same reason. */
  readonly sendSavedEmail: Pick<SendSavedEmail, "execute">;
  readonly logger: LogSink;
}

export type NotifierHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

/**
 * The notifier's handler, built from its use case and logger so tests can run it without composition (D8). Each SQS
 * record names one user to email (AP-05 to AP-08). A record that fails, from a bad body or a failed send or read, is
 * reported in `batchItemFailures` so SQS retries only that user (R6.8); when every record fails, Powertools throws
 * `FullBatchFailureError` instead. A notification that AP-08 doesn't store still succeeds: the email has gone, and
 * a retry would send it again (R6.9). A permanent rejection also succeeds, because retrying it can't (S13 R4.4).
 */
export function createNotifierHandler(deps: NotifierHandlerDeps): NotifierHandler {
  const handleRecord = async (record: SQSRecord): Promise<void> => {
    let userId: UserId | undefined;
    try {
      const message: ParsedBody = parseBody(record.body);
      userId = message.userId;
      // S14 D5: a message with no kind is a slot-opened alert, so bodies already in the queue keep their meaning.
      if (message.kind === "welcome") {
        logWelcomeResult(deps.logger, await deps.sendWelcomeEmail.execute(userId));
      } else if (message.kind === "saved") {
        logSavedResult(deps.logger, await deps.sendSavedEmail.execute(userId));
      } else {
        logResult(deps.logger, await deps.notifyUser.execute(userId));
      }
    } catch (error: unknown) {
      // Logged here, before Powertools takes the error, because Powertools reports the record by message ID only.
      deps.logger.error("notification failed", {
        messageId: record.messageId,
        ...(userId === undefined ? {} : { userId: userId.value }),
        error: describeError(error),
      });
      throw error;
    }
  };

  return async (event: SQSEvent, context: Context): Promise<SQSBatchResponse> => {
    deps.logger.addContext(context);
    // A new processor per invocation, so one invocation's outcomes can't leak into the next one's response. Records
    // run one after another, so a second message for the same user sees the first one's AP-08 write (D16, R7.1).
    const processor: BatchProcessor = new BatchProcessor(EventType.SQS);
    return processPartialResponse(event, handleRecord, processor, { processInParallel: false });
  };
}

function logWelcomeResult(logger: LogSink, result: SendWelcomeResult): void {
  if (result.outcome === "skipped") {
    logger.info("welcome skipped", { userId: result.userId, reason: result.reason });
    return;
  }
  if (result.outcome === "failed") {
    // warn and a successful record, as for alerts: a retry can't change the provider's answer (S13 D12).
    logger.warn("welcome rejected", { userId: result.userId, slotCount: result.slotCount, error: result.error });
    return;
  }
  logger.info("welcome sent", { userId: result.userId, slotCount: result.slotCount, sesMessageId: result.messageId });
  // A welcome with no slots records nothing by design (S14 D8), so only a welcome with slots can be unrecorded.
  if (result.slotCount > 0 && !result.recorded) {
    logger.warn("notification not recorded", { userId: result.userId, sesMessageId: result.messageId });
  }
}
function logSavedResult(logger: LogSink, result: SendSavedResult): void {
  if (result.outcome === "skipped") {
    logger.info("saved email skipped", { userId: result.userId, reason: result.reason });
    return;
  }
  if (result.outcome === "failed") {
    // warn and a successful record: a retry can't change the provider's answer (S13 D12).
    logger.warn("saved email rejected", { userId: result.userId, slotCount: result.slotCount, error: result.error });
    return;
  }
  logger.info("saved email sent", { userId: result.userId, slotCount: result.slotCount, sesMessageId: result.messageId });
  // Like the welcome, a saved email with no slots records nothing by design, so only one with slots can be unrecorded.
  if (result.slotCount > 0 && !result.recorded) {
    logger.warn("notification not recorded", { userId: result.userId, sesMessageId: result.messageId });
  }
}
function logResult(logger: LogSink, result: NotifyUserResult): void {
  if (result.outcome === "skipped") {
    logger.info("notification skipped", {
      userId: result.userId,
      reason: result.reason,
      slotCount: result.slotCount,
    });
    return;
  }
  if (result.outcome === "failed") {
    // warn, not error, and the record succeeds: the provider refused this email for good, so a retry can't help
    // (S13 D12). `error` is the adapter's redacted message, never the error object, whose own properties could
    // carry the recipient (S06 D17, D18).
    logger.warn("notification rejected", {
      userId: result.userId,
      slotCount: result.slotCount,
      error: result.error,
    });
    if (!result.recorded) {
      // A failed notification has no SES message ID to name.
      logger.warn("notification not recorded", { userId: result.userId });
    }
    return;
  }
  logger.info("user notified", {
    userId: result.userId,
    slotCount: result.slotCount,
    sesMessageId: result.messageId,
  });
  if (!result.recorded) {
    logger.warn("notification not recorded", { userId: result.userId, sesMessageId: result.messageId });
  }
}

interface ParsedBody {
  readonly userId: UserId;
  readonly kind: NotificationKind | undefined;
}
/**
 * The user ID and kind in a user-notification message body. Every way the body can be wrong becomes a ValidationError that
 * names the problem but never quotes the body, which the error line would otherwise carry into the logs.
 */
function parseBody(body: string): ParsedBody {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    // JSON.parse's own message quotes the start of the body, so it isn't passed on.
    throw new ValidationError("User-notification message body is not JSON");
  }
  const result = UserNotificationMessage.safeParse(json);
  if (!result.success) {
    const details: string[] = result.error.issues.map(
      (issue: z.core.$ZodIssue) => `${issue.path.map(String).join(".") || "(body)"}: ${issue.message}`,
    );
    throw new ValidationError(`Invalid user-notification message: ${details.join("; ")}`, details);
  }
  // UserId.of throws ValidationError for anything but a lowercase UUID.
  return { userId: UserId.of(result.data.userId), kind: result.data.kind };
}

// A plain { name, message }: the Logger copies every own property of an Error, which could carry a ValidationError's
// details or an SDK error's metadata into the line (S06 D17). Anything can be thrown in JavaScript, so a non-Error
// still gets a name and a message.
function describeError(error: unknown): { name: string; message: string } {
  return error instanceof Error ? { name: error.name, message: error.message } : { name: "Error", message: String(error) };
}
