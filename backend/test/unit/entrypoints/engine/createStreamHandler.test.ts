import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type { Context, DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";
import { primaryKey } from "../../../../src/adapters/dynamodb/court-availability/courtAvailabilityKeys";
import { toItem } from "../../../../src/adapters/dynamodb/court-availability/courtAvailabilityMapper";
import { decodeSlotChange } from "../../../../src/adapters/dynamodb/streams/decodeSlotChange";
import { FindSubscribersForOpenedSlots } from "../../../../src/application/use-cases/FindSubscribersForOpenedSlots";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { UserId } from "../../../../src/domain/shared/UserId";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import type { SlotChange } from "../../../../src/domain/slots/SlotChange";
import { createStreamHandler } from "../../../../src/entrypoints/engine/createStreamHandler";
import { InMemorySubscriptionRepository } from "../../../fakes/InMemorySubscriptionRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { RecordingUserNotificationQueue } from "../../../fakes/RecordingUserNotificationQueue";
import { EXAMPLE_WRITE_TIME } from "../../adapters/dynamodb/court-availability/exampleItem";
import {
  loadStreamEvent,
  loadStreamRecord,
  type StreamFixture,
  streamRecord,
  toImage,
} from "../../adapters/dynamodb/streams/streamFixtures";
import { buildSlot } from "../../domain/slots/buildSlot";
import { lambdaContext } from "../handlerFixtures";

type StreamHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;
type Decode = (record: DynamoDBRecord) => SlotChange | null;

const CONTEXT_NAME: string = "TennisDev-App-StreamHandler";

/** The real decoder, wrapped so a test can see which records the handler passed to it. */
function recordingDecode(): { decode: Decode; seen: string[] } {
  const seen: string[] = [];
  const decode: Decode = (record: DynamoDBRecord): SlotChange | null => {
    seen.push(String(record.dynamodb?.SequenceNumber));
    return decodeSlotChange(record);
  };
  return { decode, seen };
}

// The S02 cases run with a real use case on empty fakes: nobody is subscribed, so an opening queues nobody.
function handlerWith(logger: RecordingLogSink, decode: Decode = decodeSlotChange): StreamHandler {
  const findSubscribers: FindSubscribersForOpenedSlots = new FindSubscribersForOpenedSlots(
    new InMemorySubscriptionRepository(),
    new RecordingUserNotificationQueue(),
  );
  return createStreamHandler({ decode, findSubscribers, logger });
}

/** One event holding the fixtures' records in order. Each fixture has its own SequenceNumber (…01 to …06). */
function batchOf(...names: StreamFixture[]): DynamoDBStreamEvent {
  return { Records: names.map((name: StreamFixture) => loadStreamRecord(name)) };
}

function sequenceNumber(name: StreamFixture): string {
  return String(loadStreamRecord(name).dynamodb?.SequenceNumber);
}

// The slot behind every fixture: highbury-tennis, 2026-12-27 10:00, open with 2 spaces at £12.85 after the write.
const OPENED_SLOT: Readonly<Record<string, unknown>> = {
  courtId: "highbury-tennis",
  date: "2026-12-27",
  startTime: "10:00",
  spaces: 2,
  costPence: 1285,
};

describe("R9.1/R9.2 createStreamHandler logs `slot opened` for each opening", () => {
  it("an INSERT of an open slot logs one info line with the slot and eventName INSERT", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();

    const response: DynamoDBBatchResponse = await handlerWith(logger)(
      loadStreamEvent("stream-insert-open"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    const lines: LogEntry[] = logger.withMessage("slot opened");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toMatchObject({ ...OPENED_SLOT, eventName: "INSERT" });
    // One `slot opened` per opening keeps the deploy evidence greppable (D9); S06 R4.8 adds one line per batch.
    expect(logger.entries.map((entry: LogEntry) => entry.message)).toEqual(["slot opened", "subscribers queued"]);
  });

  it("a MODIFY from closed to open logs one info line with eventName MODIFY", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();

    const response: DynamoDBBatchResponse = await handlerWith(logger)(
      loadStreamEvent("stream-modify-closed-to-open"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    const lines: LogEntry[] = logger.withMessage("slot opened");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toMatchObject({ ...OPENED_SLOT, eventName: "MODIFY" });
  });

  // costPence, not the stored pounds: the log reads the domain slot, so it never shows a float like 12.850000001.
  it("logs costPence as integer pence from the decoded slot", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();

    await handlerWith(logger)(loadStreamEvent("stream-insert-open"), lambdaContext(CONTEXT_NAME));

    expect(logger.withMessage("slot opened")[0]?.attributes["costPence"]).toBe(1285);
  });

  // D9: the Lambda context (request ID, function name) goes on every log line of the invocation.
  it("adds the Lambda context to the logger", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();
    const context: Context = lambdaContext(CONTEXT_NAME);

    await handlerWith(logger)(loadStreamEvent("stream-insert-open"), context);

    expect(logger.contexts).toHaveLength(1);
    expect(logger.contexts[0]).toBe(context);
  });
});

describe("R9.3 createStreamHandler completes a MODIFY that opens nothing", () => {
  it("an open slot whose spaces changed: no log line and no failure", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();

    const response: DynamoDBBatchResponse = await handlerWith(logger)(
      loadStreamEvent("stream-modify-open-spaces-changed"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(logger.entries).toEqual([]);
  });
});

describe("R9.4 createStreamHandler completes a REMOVE without logging", () => {
  it("a TTL deletion: no log line and no failure", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();

    const response: DynamoDBBatchResponse = await handlerWith(logger)(
      loadStreamEvent("stream-remove-ttl"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(logger.entries).toEqual([]);
  });
});

describe("R9.5 createStreamHandler reports invalid records and still processes the rest", () => {
  // Two invalid records between valid ones; the batch processor runs every record whatever the others do.
  const MIXED: StreamFixture[] = [
    "stream-insert-open",
    "stream-insert-invalid-image",
    "stream-modify-open-spaces-changed",
    "stream-insert-no-new-image",
    "stream-modify-closed-to-open",
    "stream-remove-ttl",
  ];

  it("reports exactly the invalid records, each by its SequenceNumber", async () => {
    const response: DynamoDBBatchResponse = await handlerWith(new RecordingLogSink())(
      batchOf(...MIXED),
      lambdaContext(CONTEXT_NAME),
    );

    // Powertools reports a DynamoDB stream record by dynamodb.SequenceNumber (collectDynamoDBFailures).
    const failed: string[] = response.batchItemFailures.map((f: { itemIdentifier: string }) => f.itemIdentifier);
    expect(failed.sort()).toEqual(
      [sequenceNumber("stream-insert-invalid-image"), sequenceNumber("stream-insert-no-new-image")].sort(),
    );
  });

  it("decodes every record and logs the openings among the valid ones", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();
    const { decode, seen } = recordingDecode();

    await handlerWith(logger, decode)(batchOf(...MIXED), lambdaContext(CONTEXT_NAME));

    expect([...seen].sort()).toEqual(MIXED.map(sequenceNumber).sort());
    const opened: unknown[] = logger.withMessage("slot opened").map((line: LogEntry) => line.attributes["eventName"]);
    expect(opened.sort()).toEqual(["INSERT", "MODIFY"]);
  });

  // Not only ValidationError: any error from decoding one record fails that record, not the batch.
  it("a decoder that throws for one record fails only that record", async () => {
    const target: string = sequenceNumber("stream-modify-closed-to-open");
    const decode: Decode = (record: DynamoDBRecord): SlotChange | null => {
      if (record.dynamodb?.SequenceNumber === target) throw new TypeError("unexpected record shape");
      return decodeSlotChange(record);
    };

    const response: DynamoDBBatchResponse = await handlerWith(new RecordingLogSink(), decode)(
      batchOf("stream-insert-open", "stream-modify-closed-to-open"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: target }] });
  });

  // When every record fails, Powertools throws instead of returning, so Lambda retries the batch (with bisect, then
  // the on-failure queue, R12.5). That is the expected outcome for a single invalid record.
  it.each(["stream-insert-invalid-image", "stream-insert-no-new-image"] as const)(
    "a batch holding only %s rejects with FullBatchFailureError",
    async (name: StreamFixture) => {
      await expect(
        handlerWith(new RecordingLogSink())(loadStreamEvent(name), lambdaContext(CONTEXT_NAME)),
      ).rejects.toThrow(FullBatchFailureError);
    },
  );

  // The batch processor keeps state between records; a warm container must not carry one invocation's failures into
  // the next invocation's response.
  it("a later invocation on the same handler reports only its own failures", async () => {
    const handler: StreamHandler = handlerWith(new RecordingLogSink());

    await handler(batchOf("stream-insert-open", "stream-insert-invalid-image"), lambdaContext(CONTEXT_NAME));
    const second: DynamoDBBatchResponse = await handler(loadStreamEvent("stream-insert-open"), lambdaContext(CONTEXT_NAME));

    expect(second).toStrictEqual({ batchItemFailures: [] });
  });
});

// 2026-12-27 is a Sunday (day 0), so the fixtures' 10:00 slot is looked up by this key (AP-04).
const KEY_10: string = "highbury-tennis#0#10";
const KEY_11: string = "highbury-tennis#0#11";

const ALICE: UserId = UserId.of("11111111-1111-4111-8111-111111111111");
const BOB: UserId = UserId.of("22222222-2222-4222-8222-222222222222");

interface Subscriber {
  readonly userId: UserId;
  readonly key: string;
}

interface Engine {
  /** The fakes' calls in order, shared by both, so a case can count the AP-04 queries. */
  readonly journal: string[];
  readonly queue: RecordingUserNotificationQueue;
  readonly logger: RecordingLogSink;
  readonly handler: StreamHandler;
}

/**
 * The handler on a real FindSubscribersForOpenedSlots over the in-memory fakes. Rows are seeded through apply and the
 * journal is then cleared, so it holds only the handler's own calls. A case that injects a failure passes a subclass
 * of a fake built on the same journal.
 */
async function engineWith(
  subscribers: readonly Subscriber[],
  fakes: (journal: string[]) => {
    subscriptions?: InMemorySubscriptionRepository;
    queue?: RecordingUserNotificationQueue;
  } = () => ({}),
): Promise<Engine> {
  const journal: string[] = [];
  const injected = fakes(journal);
  const subscriptions: InMemorySubscriptionRepository =
    injected.subscriptions ?? new InMemorySubscriptionRepository({ journal });
  const queue: RecordingUserNotificationQueue = injected.queue ?? new RecordingUserNotificationQueue({ journal });
  for (const { userId, key } of subscribers) {
    await subscriptions.apply(userId, [CourtDayHour.parse(key)], []);
  }
  journal.splice(0);
  const logger: RecordingLogSink = new RecordingLogSink();
  const handler: StreamHandler = createStreamHandler({
    decode: decodeSlotChange,
    findSubscribers: new FindSubscribersForOpenedSlots(subscriptions, queue),
    logger,
  });
  return { journal, queue, logger, handler };
}

function queries(journal: readonly string[]): string[] {
  return journal.filter((entry: string) => entry.startsWith("userIdsFor "));
}

/** Each enqueue call's user IDs, sorted, so a case doesn't depend on the order the queries returned. */
function enqueued(queue: RecordingUserNotificationQueue): string[][] {
  return queue.calls.map((call: readonly UserId[]) => call.map((userId: UserId) => userId.value).sort());
}

function failedIds(response: DynamoDBBatchResponse): string[] {
  return response.batchItemFailures.map((f: { itemIdentifier: string }) => f.itemIdentifier).sort();
}

/** An INSERT of an open slot at `startTime` on the fixtures' court-day, with its own key and SequenceNumber. */
function insertOpenAt(startTime: string, sequence: string): DynamoDBRecord {
  const slot: CourtSlot = buildSlot({ startTime });
  const record: DynamoDBRecord = streamRecord("INSERT", { newItem: toItem(slot, EXAMPLE_WRITE_TIME) });
  return {
    ...record,
    eventID: `insert-open-${startTime}`,
    dynamodb: { ...record.dynamodb, Keys: toImage(primaryKey(slot.id)), SequenceNumber: sequence },
  };
}

/** The error the real decoder throws for `record`, as the plain `{ name, message }` a log line carries (D17). */
function decodeErrorOf(record: DynamoDBRecord): { name: string; message: string } {
  try {
    decodeSlotChange(record);
  } catch (error) {
    if (error instanceof Error) return { name: error.name, message: error.message };
  }
  throw new Error(`record ${String(record.eventID)} was expected to fail decoding`);
}

/** An error shaped like an AWS SDK one: its metadata must not reach the log line (D17). */
function sdkError(name: string, message: string): Error {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode: 400, requestId: "REQ-1" } });
}

describe("S06 R4.2/R4.8 createStreamHandler queues the subscribers of what opened", () => {
  it("an INSERT for a key with two subscribers queues both once and logs `subscribers queued`", async () => {
    const { journal, queue, logger, handler } = await engineWith([
      { userId: ALICE, key: KEY_10 },
      { userId: BOB, key: KEY_10 },
    ]);

    const response: DynamoDBBatchResponse = await handler(
      loadStreamEvent("stream-insert-open"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(queries(journal)).toEqual([`userIdsFor ${KEY_10}`]);
    expect(enqueued(queue)).toEqual([[ALICE.value, BOB.value].sort()]);
    const lines: LogEntry[] = logger.withMessage("subscribers queued");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toStrictEqual({ slotsOpened: 1, keysQueried: 1, usersQueued: 2 });
  });

  it("a 10:00 and a 10:30 opening on one court-day make one query", async () => {
    const { journal, queue, logger, handler } = await engineWith([{ userId: ALICE, key: KEY_10 }]);

    const response: DynamoDBBatchResponse = await handler(
      { Records: [insertOpenAt("10:00", "200000000000000000001"), insertOpenAt("10:30", "200000000000000000002")] },
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(queries(journal)).toEqual([`userIdsFor ${KEY_10}`]);
    expect(enqueued(queue)).toEqual([[ALICE.value]]);
    expect(logger.withMessage("slot opened")).toHaveLength(2);
    expect(logger.withMessage("subscribers queued")[0]?.attributes).toStrictEqual({
      slotsOpened: 2,
      keysQueried: 1,
      usersQueued: 1,
    });
  });
});

describe("S06 R4.3/R4.11 a batch that opens nothing makes no lookup", () => {
  it("an open-to-open MODIFY alone makes no query, no enqueue and no log line", async () => {
    // Alice is subscribed to the slot's key, so a lookup would find her.
    const { journal, queue, logger, handler } = await engineWith([{ userId: ALICE, key: KEY_10 }]);

    const response: DynamoDBBatchResponse = await handler(
      loadStreamEvent("stream-modify-open-spaces-changed"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(journal).toEqual([]);
    expect(queue.calls).toEqual([]);
    expect(logger.entries).toEqual([]);
  });
});

describe("S06 R4.4 openings nobody subscribes to make no enqueue", () => {
  it("queries the opened key, queues nobody and logs usersQueued 0", async () => {
    // Bob is subscribed to the next hour only.
    const { journal, queue, logger, handler } = await engineWith([{ userId: BOB, key: KEY_11 }]);

    const response: DynamoDBBatchResponse = await handler(
      loadStreamEvent("stream-insert-open"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(queries(journal)).toEqual([`userIdsFor ${KEY_10}`]);
    expect(queue.calls).toEqual([]);
    expect(logger.withMessage("subscribers queued")[0]?.attributes).toStrictEqual({
      slotsOpened: 1,
      keysQueried: 1,
      usersQueued: 0,
    });
  });
});

describe("S06 R4.6 an undecodable record is logged and reported, and the batch's openings are still queued", () => {
  it("logs `slot change undecodable` with the record's IDs and a plain error, fails only that record", async () => {
    const { queue, logger, handler } = await engineWith([{ userId: ALICE, key: KEY_10 }]);
    const invalid: DynamoDBRecord = loadStreamRecord("stream-insert-invalid-image");

    const response: DynamoDBBatchResponse = await handler(
      batchOf("stream-insert-open", "stream-insert-invalid-image"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: sequenceNumber("stream-insert-invalid-image") }] });
    const lines: LogEntry[] = logger.withMessage("slot change undecodable");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("error");
    // toStrictEqual, so an Error instance (whose own properties the Logger would copy) doesn't pass for `error`.
    expect(lines[0]?.attributes).toStrictEqual({
      eventID: invalid.eventID,
      sequenceNumber: invalid.dynamodb?.SequenceNumber,
      error: decodeErrorOf(invalid),
    });
    expect(enqueued(queue)).toEqual([[ALICE.value]]);
  });
});

describe("S06 R4.7 a failed lookup or enqueue fails every decoded record", () => {
  // An opening, an open-to-open MODIFY (decoded, opens nothing) and a REMOVE (decodes to nothing, so it isn't failed).
  const BATCH: StreamFixture[] = ["stream-insert-open", "stream-modify-open-spaces-changed", "stream-remove-ttl"];
  const DECODED: string[] = [sequenceNumber("stream-insert-open"), sequenceNumber("stream-modify-open-spaces-changed")];

  it("a failing AP-04 query: every decoded record is reported and `subscribers lookup failed` is logged", async () => {
    const failure: Error = sdkError("ProvisionedThroughputExceededException", "Rate of requests exceeds the allowed throughput.");
    class FailingQuery extends InMemorySubscriptionRepository {
      override userIdsFor(key: CourtDayHour): Promise<readonly UserId[]> {
        return super.userIdsFor(key).then(() => Promise.reject(failure));
      }
    }
    const { journal, queue, logger, handler } = await engineWith([{ userId: ALICE, key: KEY_10 }], (j: string[]) => ({
      subscriptions: new FailingQuery({ journal: j }),
    }));

    const response: DynamoDBBatchResponse = await handler(batchOf(...BATCH), lambdaContext(CONTEXT_NAME));

    expect(failedIds(response)).toEqual([...DECODED].sort());
    expect(queries(journal)).toEqual([`userIdsFor ${KEY_10}`]);
    expect(queue.calls).toEqual([]);
    expect(logger.entries.map((entry: LogEntry) => entry.message)).toEqual(["slot opened", "subscribers lookup failed"]);
    const line: LogEntry | undefined = logger.withMessage("subscribers lookup failed")[0];
    expect(line?.level).toBe("error");
    expect(line?.attributes).toStrictEqual({ records: 2, error: { name: failure.name, message: failure.message } });
  });

  it("a failing enqueue: every decoded record is reported and `subscribers lookup failed` is logged", async () => {
    const failure: Error = sdkError("AWS.SimpleQueueService.NonExistentQueue", "The specified queue does not exist.");
    class FailingQueue extends RecordingUserNotificationQueue {
      override enqueue(userIds: readonly UserId[]): Promise<void> {
        return super.enqueue(userIds).then(() => Promise.reject(failure));
      }
    }
    const { queue, logger, handler } = await engineWith([{ userId: ALICE, key: KEY_10 }], (j: string[]) => ({
      queue: new FailingQueue({ journal: j }),
    }));

    const response: DynamoDBBatchResponse = await handler(batchOf(...BATCH), lambdaContext(CONTEXT_NAME));

    expect(failedIds(response)).toEqual([...DECODED].sort());
    expect(enqueued(queue)).toEqual([[ALICE.value]]);
    expect(logger.withMessage("subscribers queued")).toEqual([]);
    const line: LogEntry | undefined = logger.withMessage("subscribers lookup failed")[0];
    expect(line?.level).toBe("error");
    expect(line?.attributes).toStrictEqual({ records: 2, error: { name: failure.name, message: failure.message } });
  });
});
