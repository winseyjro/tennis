import {
  SendMessageBatchCommand,
  SQSClient,
  type BatchResultErrorEntry,
  type SendMessageBatchCommandInput,
  type SendMessageBatchRequestEntry,
  type SendMessageBatchResultEntry,
} from "@aws-sdk/client-sqs";
import {
  SqsUserNotificationQueue,
  UserNotificationQueueError,
} from "../../../../src/adapters/sqs/SqsUserNotificationQueue";
import { UserNotificationMessage } from "../../../../src/application/ports/UserNotificationQueue";
import { UserId } from "../../../../src/domain/shared/UserId";

const QUEUE_URL: string = "https://sqs.eu-west-2.amazonaws.com/123456789012/user-notification-queue-test";

interface SendMessageBatchOutputShape {
  readonly Successful?: SendMessageBatchResultEntry[];
  readonly Failed?: BatchResultErrorEntry[];
}

/** Answers one SendMessageBatch call, given the input the adapter sent, or rejects by returning an Error. */
type Reply = (input: SendMessageBatchCommandInput) => SendMessageBatchOutputShape | Error;

interface RecordingSqs {
  readonly client: SQSClient;
  /** The input of each SendMessageBatch call, in order. */
  readonly batches: SendMessageBatchCommandInput[];
  /** The class name of every command sent, so a stray SendMessage or other command shows up. */
  readonly commands: string[];
}

const acceptAll: Reply = (input) => ({
  Successful: (input.Entries ?? []).map((entry) => ({
    Id: entry.Id,
    MessageId: `message-${entry.Id ?? ""}`,
    MD5OfMessageBody: "not-checked",
  })),
  Failed: [],
});

/** Rejects the entries whose body names one of `userIds` and accepts the rest. */
function failUsers(userIds: readonly string[], code: string, message: string): Reply {
  return (input) => {
    const entries: SendMessageBatchRequestEntry[] = input.Entries ?? [];
    const failing = (entry: SendMessageBatchRequestEntry): boolean => userIds.includes(userIdOf(entry));
    return {
      Successful: entries
        .filter((entry) => !failing(entry))
        .map((entry) => ({ Id: entry.Id, MessageId: `message-${entry.Id ?? ""}`, MD5OfMessageBody: "not-checked" })),
      Failed: entries
        .filter(failing)
        .map((entry) => ({ Id: entry.Id, Code: code, Message: message, SenderFault: true })),
    };
  };
}

/**
 * A real SQSClient whose `send` is replaced by a recorder (D16: no aws-sdk-client-mock), as in
 * SqsCourtCheckQueue.test.ts. The endpoint and credentials are fake in case anything bypassed the recorder.
 * `replies` answer the SendMessageBatch calls in order; when they run out, every later call accepts everything.
 */
function recordingSqs(replies: readonly Reply[] = []): RecordingSqs {
  const client: SQSClient = new SQSClient({
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:9",
    credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
  });
  const batches: SendMessageBatchCommandInput[] = [];
  const commands: string[] = [];
  const pending: Reply[] = [...replies];
  const send = async (command: object): Promise<Record<string, unknown>> => {
    commands.push(command.constructor.name);
    if (!(command instanceof SendMessageBatchCommand)) throw new Error(`Unexpected ${command.constructor.name}`);
    // A copy, so the assertions see what was sent even if the adapter reuses its input objects.
    const input: SendMessageBatchCommandInput = structuredClone(command.input);
    batches.push(input);
    const reply: Reply = pending.shift() ?? acceptAll;
    const result: SendMessageBatchOutputShape | Error = reply(input);
    if (result instanceof Error) throw result;
    return { $metadata: {}, ...result };
  };
  Object.assign(client, { send });
  return { client, batches, commands };
}

// Lowercase UUIDs, as UserId.of requires; the last group numbers them so list order is easy to read.
function userIds(count: number): UserId[] {
  return Array.from({ length: count }, (_, i) =>
    UserId.of(`8c1f2e9a-3b4d-4a6e-9f10-${String(i + 1).padStart(12, "0")}`),
  );
}

// The user ID a body carries, read the way the notifier reads it, so a body the notifier couldn't read fails here.
function userIdOf(entry: SendMessageBatchRequestEntry): string {
  return UserId.of(UserNotificationMessage.parse(JSON.parse(entry.MessageBody ?? "")).userId).value;
}

function allEntries(batches: readonly SendMessageBatchCommandInput[]): SendMessageBatchRequestEntry[] {
  return batches.flatMap((batch) => batch.Entries ?? []);
}

describe("R5.1 SqsUserNotificationQueue sends SendMessageBatch calls of at most 10 entries", () => {
  it.each([
    [1, [1]],
    [10, [10]],
    [11, [10, 1]],
    [25, [10, 10, 5]],
  ])("sends %i users as batches of %j, in list order, all to the queue URL", async (count, sizes) => {
    const { client, batches, commands } = recordingSqs();
    const ids: UserId[] = userIds(count);

    await new SqsUserNotificationQueue(client, QUEUE_URL).enqueue(ids);

    expect(commands).toEqual(sizes.map(() => "SendMessageBatchCommand"));
    expect(batches.map((batch) => batch.Entries?.length)).toEqual(sizes);
    expect(batches.map((batch) => batch.QueueUrl)).toEqual(sizes.map(() => QUEUE_URL));
    expect(allEntries(batches).map(userIdOf)).toEqual(ids.map((id) => id.value));
  });

  it("sends nothing for no users, because SQS rejects an empty batch", async () => {
    const { client, commands } = recordingSqs();

    await new SqsUserNotificationQueue(client, QUEUE_URL).enqueue([]);

    expect(commands).toEqual([]);
  });
});

describe("R5.1 each entry's body is exactly one User_Notification_Message", () => {
  it("serialises each body as {\"userId\":\"<id>\"} and nothing else", async () => {
    const { client, batches } = recordingSqs();
    const ids: UserId[] = userIds(3);

    await new SqsUserNotificationQueue(client, QUEUE_URL).enqueue(ids);

    expect(allEntries(batches).map((entry) => entry.MessageBody)).toEqual(
      ids.map((id) => `{"userId":"${id.value}"}`),
    );
  });
});

describe("R5.2 SqsUserNotificationQueue sends every batch, then throws UserNotificationQueueError", () => {
  it("still sends the other two batches when an entry of the first fails, then names that user, code and message", async () => {
    const ids: UserId[] = userIds(25);
    const failedId: string = ids[3]?.value ?? "";
    const { client, batches } = recordingSqs([failUsers([failedId], "InternalError", "We encountered an internal error")]);

    const error: unknown = await new SqsUserNotificationQueue(client, QUEUE_URL).enqueue(ids).catch((e: unknown) => e);

    expect(batches.map((batch) => batch.Entries?.length)).toEqual([10, 10, 5]);
    expect(error).toBeInstanceOf(UserNotificationQueueError);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("UserNotificationQueueError");
    expect((error as UserNotificationQueueError).failures).toEqual([
      { userId: failedId, code: "InternalError", message: "We encountered an internal error" },
    ]);
    const message: string = (error as Error).message;
    expect(message).toContain(failedId);
    expect(message).toContain("InternalError");
    expect(message).toContain("We encountered an internal error");
    // Accepted users aren't reported as failed.
    for (const id of ids.filter((id) => id.value !== failedId)) expect(message).not.toContain(id.value);
  });

  it("rethrows a rejected send (the whole call failing) as the same object", async () => {
    const failure: Error = Object.assign(new Error("Access to the resource is denied"), { name: "AccessDenied" });
    const { client } = recordingSqs([() => failure]);

    await expect(new SqsUserNotificationQueue(client, QUEUE_URL).enqueue(userIds(2))).rejects.toBe(failure);
  });
});
