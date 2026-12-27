import {
  SendMessageBatchCommand,
  SQSClient,
  type BatchResultErrorEntry,
  type SendMessageBatchCommandInput,
  type SendMessageBatchRequestEntry,
  type SendMessageBatchResultEntry,
} from "@aws-sdk/client-sqs";
import { CourtCheckQueueError, SqsCourtCheckQueue } from "../../../../src/adapters/sqs/SqsCourtCheckQueue";
import { CourtCheckMessage } from "../../../../src/application/ports/CourtCheckQueue";
import { CourtId } from "../../../../src/domain/courts/CourtId";

const QUEUE_URL: string = "https://sqs.eu-west-2.amazonaws.com/123456789012/court-check-queue-test";

// SQS's rule for batch entry IDs: 1–80 characters of letters, digits, hyphens and underscores, distinct within one
// request. A batch that breaks it is rejected whole (BatchEntryIdsNotDistinct / InvalidBatchEntryId).
const SQS_ENTRY_ID: RegExp = /^[A-Za-z0-9_-]{1,80}$/;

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

/** Every entry accepted, as SQS reports it. */
const acceptAll: Reply = (input) => ({
  Successful: (input.Entries ?? []).map((entry) => ({
    Id: entry.Id,
    MessageId: `message-${entry.Id ?? ""}`,
    MD5OfMessageBody: "not-checked",
  })),
  Failed: [],
});

/** Rejects the entries whose body names one of `courtIds` and accepts the rest. */
function failCourts(courtIds: readonly string[], code: string, message: string): Reply {
  return (input) => {
    const entries: SendMessageBatchRequestEntry[] = input.Entries ?? [];
    const failing = (entry: SendMessageBatchRequestEntry): boolean =>
      courtIds.includes(courtIdOf(entry));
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
 * A real SQSClient whose `send` is replaced by a recorder (D16: no aws-sdk-client-mock). A real instance means the
 * adapter's `Pick<SQSClient, "send">` parameter needs no cast; only `send` is swapped, so no request is built or
 * sent. The endpoint and credentials are fake in case anything bypassed the recorder (R15.1). `replies` answer the
 * SendMessageBatch calls in order; when they run out, every later call accepts everything.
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

function courtIds(count: number): CourtId[] {
  return Array.from({ length: count }, (_, i) => CourtId.of(`court-${String(i + 1).padStart(2, "0")}`));
}

// The court ID a body carries, read through the shared schema so a body the worker couldn't read fails here.
function courtIdOf(entry: SendMessageBatchRequestEntry): string {
  return CourtCheckMessage.parse(JSON.parse(entry.MessageBody ?? "")).courtId;
}

function allEntries(batches: readonly SendMessageBatchCommandInput[]): SendMessageBatchRequestEntry[] {
  return batches.flatMap((batch) => batch.Entries ?? []);
}

describe("R2.2 SqsCourtCheckQueue sends SendMessageBatch calls of at most 10 entries", () => {
  it("splits 23 court IDs into batches of 10, 10 and 3, in court order, all to the queue URL", async () => {
    const { client, batches, commands } = recordingSqs();
    const ids: CourtId[] = courtIds(23);

    await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(ids);

    expect(commands).toEqual(["SendMessageBatchCommand", "SendMessageBatchCommand", "SendMessageBatchCommand"]);
    expect(batches.map((batch) => batch.Entries?.length)).toEqual([10, 10, 3]);
    expect(batches.map((batch) => batch.QueueUrl)).toEqual([QUEUE_URL, QUEUE_URL, QUEUE_URL]);
    expect(allEntries(batches).map(courtIdOf)).toEqual(ids.map((id) => id.value));
  });

  it.each([
    [1, [1]],
    [10, [10]],
    [11, [10, 1]],
    [20, [10, 10]],
  ])("sends %i court IDs as batches of %j", async (count, sizes) => {
    const { client, batches } = recordingSqs();

    await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(count));

    expect(batches.map((batch) => batch.Entries?.length)).toEqual(sizes);
  });

  it("sends nothing for no court IDs, because SQS rejects an empty batch", async () => {
    const { client, commands } = recordingSqs();

    await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue([]);

    expect(commands).toEqual([]);
  });
});

describe("R2.2 / D7 each entry is one Court_Check_Message body and nothing else", () => {
  it("gives each entry a body that parses with CourtCheckMessage to its court ID, serialised exactly", async () => {
    const { client, batches } = recordingSqs();
    const ids: CourtId[] = courtIds(3);

    await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(ids);

    const bodies: (string | undefined)[] = allEntries(batches).map((entry) => entry.MessageBody);
    expect(bodies).toEqual(ids.map((id) => JSON.stringify({ courtId: id.value })));
    for (const body of bodies) {
      expect(CourtCheckMessage.safeParse(JSON.parse(body ?? "")).success).toBe(true);
    }
  });

  it("sends the catalogue court highbury-tennis as {\"courtId\":\"highbury-tennis\"}", async () => {
    const { client, batches } = recordingSqs();

    await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue([CourtId.of("highbury-tennis")]);

    expect(allEntries(batches).map((entry) => entry.MessageBody)).toEqual(['{"courtId":"highbury-tennis"}']);
  });

  it("sets only Id and MessageBody on each entry: no message attributes, delay, or FIFO fields", async () => {
    const { client, batches } = recordingSqs();

    await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(12));

    for (const entry of allEntries(batches)) {
      expect(Object.keys(entry).sort()).toEqual(["Id", "MessageBody"]);
    }
    for (const batch of batches) {
      expect(Object.keys(batch).sort()).toEqual(["Entries", "QueueUrl"]);
    }
  });

  it("gives every entry an SQS-valid ID that is distinct within its batch", async () => {
    const { client, batches } = recordingSqs();

    await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(23));

    for (const batch of batches) {
      const ids: string[] = (batch.Entries ?? []).map((entry) => entry.Id ?? "");
      for (const id of ids) expect(id).toMatch(SQS_ENTRY_ID);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe("R2.5 SqsCourtCheckQueue throws CourtCheckQueueError when SQS rejects any entry", () => {
  it("resolves when every entry is accepted, with or without a Failed list", async () => {
    // SQS may omit Failed when nothing failed; the adapter must not treat a missing list as a failure.
    const withoutFailed: Reply = (input) => {
      const { Successful } = acceptAll(input) as SendMessageBatchOutputShape;
      return Successful === undefined ? {} : { Successful };
    };
    const { client } = recordingSqs([acceptAll, withoutFailed]);

    await expect(new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(20))).resolves.toBeUndefined();
  });

  it("throws a CourtCheckQueueError (an Error named CourtCheckQueueError) for one failed entry", async () => {
    const { client } = recordingSqs([failCourts(["court-02"], "InternalError", "We encountered an internal error")]);

    const error: unknown = await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(3)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CourtCheckQueueError);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("CourtCheckQueueError");
  });

  it("lists every failed entry with its court ID, code and message", async () => {
    const { client } = recordingSqs([
      failCourts(["court-01", "court-04", "court-07"], "KMS.ThrottlingException", "Rate exceeded"),
    ]);

    const error: unknown = await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(8)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CourtCheckQueueError);
    const message: string = (error as Error).message;
    for (const courtId of ["court-01", "court-04", "court-07"]) expect(message).toContain(courtId);
    expect(message).toContain("KMS.ThrottlingException");
    expect(message).toContain("Rate exceeded");
    // Accepted courts aren't reported as failed.
    for (const courtId of ["court-02", "court-03", "court-05", "court-06", "court-08"]) {
      expect(message).not.toContain(courtId);
    }
  });

  it("throws when the failed entry is in a later batch", async () => {
    const { client } = recordingSqs([acceptAll, failCourts(["court-15"], "InternalError", "Try again")]);

    const error: unknown = await new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(23)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CourtCheckQueueError);
    expect((error as Error).message).toContain("court-15");
  });

  it("lets a client error (the whole call failing) propagate as the same object", async () => {
    const failure: Error = Object.assign(new Error("Access to the resource is denied"), { name: "AccessDenied" });
    const { client } = recordingSqs([() => failure]);

    await expect(new SqsCourtCheckQueue(client, QUEUE_URL).enqueue(courtIds(2))).rejects.toBe(failure);
  });
});
