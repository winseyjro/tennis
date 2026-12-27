import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type { Context, DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";
import { decodeSlotChange } from "../../../../src/adapters/dynamodb/streams/decodeSlotChange";
import type { SlotChange } from "../../../../src/domain/slots/SlotChange";
import { createStreamHandler } from "../../../../src/entrypoints/engine/createStreamHandler";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { loadStreamEvent, loadStreamRecord, type StreamFixture } from "../../adapters/dynamodb/streams/streamFixtures";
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

function handlerWith(logger: RecordingLogSink, decode: Decode = decodeSlotChange): StreamHandler {
  return createStreamHandler({ decode, logger });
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
    // Only that line, so the deploy evidence (R17.5) is one greppable message per opening (D9).
    expect(logger.entries).toHaveLength(1);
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
