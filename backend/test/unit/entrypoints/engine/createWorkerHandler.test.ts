import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { BookingProviderRegistry } from "../../../../src/adapters/booking-providers/BookingProviderRegistry";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import { createWorkerHandler } from "../../../../src/entrypoints/engine/createWorkerHandler";
import { FakeBookingProvider } from "../../../fakes/FakeBookingProvider";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { buildSlot } from "../../domain/slots/buildSlot";
import { lambdaContext, loadEventFixture } from "../handlerFixtures";

type WorkerHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

// The court-check message as SQS delivers it to the worker's event source (batch size 1, R12.4).
const FIXTURE: SQSEvent = loadEventFixture("sqs-court-check") as SQSEvent;
const FIXTURE_RECORD: SQSRecord = onlyRecord(FIXTURE);

function onlyRecord(event: SQSEvent): SQSRecord {
  const [record] = event.Records;
  if (record === undefined || event.Records.length !== 1) throw new Error("sqs-court-check.json must hold one record");
  return record;
}

// 2026-12-27 is a Sunday in GMT, so the London week runs to the year end and beyond.
const WEEK: readonly string[] = [
  "2026-12-27",
  "2026-12-28",
  "2026-12-29",
  "2026-12-30",
  "2026-12-31",
  "2027-01-01",
  "2027-01-02",
];

/** A record like the fixture's, with its own message ID and body, so a batch can mix good and bad messages. */
function sqsRecord(messageId: string, body: string): SQSRecord {
  return { ...FIXTURE_RECORD, messageId, body };
}

function sqsEvent(...records: SQSRecord[]): SQSEvent {
  return { Records: records };
}

function resultFor(courtId: string): CheckCourtAvailabilityResult {
  return { courtId, dates: WEEK, slotsFetched: 6, slotsWritten: 2 };
}

/** A CheckCourtAvailability stand-in: records each court ID it is asked about and fails for the ones it is told to. */
class FakeCheckCourt implements Pick<CheckCourtAvailability, "execute"> {
  readonly calls: CourtId[] = [];
  private readonly failures: Map<string, Error> = new Map<string, Error>();

  failFor(courtId: string, error: Error): this {
    this.failures.set(courtId, error);
    return this;
  }

  execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult> {
    this.calls.push(courtId);
    const failure: Error | undefined = this.failures.get(courtId.value);
    return failure === undefined ? Promise.resolve(resultFor(courtId.value)) : Promise.reject(failure);
  }
}

function calledIds(fake: FakeCheckCourt): string[] {
  return fake.calls.map((id: CourtId) => id.value);
}

/**
 * The error a `court check failed` line carries. Powertools Logger serialises an Error attribute to its name, message
 * and stack, so the handler may pass the Error itself or a { name, message } object; both are read the same way.
 */
function loggedError(entry: LogEntry | undefined): { name: unknown; message: unknown } {
  const error: unknown = entry?.attributes["error"];
  if (typeof error !== "object" || error === null) return { name: undefined, message: undefined };
  const { name, message } = error as { name?: unknown; message?: unknown };
  return { name, message };
}

/** A use-case failure with its own name, like the Better adapter's errors, so the logged name is checked exactly. */
function namedError(name: string, message: string): Error {
  const error: Error = new Error(message);
  error.name = name;
  return error;
}

describe("R8.1 createWorkerHandler runs a check for the court in each message", () => {
  it("the fixture's body is the message the orchestrator sends", () => {
    expect(JSON.parse(FIXTURE_RECORD.body)).toStrictEqual({ courtId: "highbury-tennis" });
  });

  it("calls execute once with the message's court ID as a CourtId", async () => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, logger: new RecordingLogSink() });

    await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    expect(checkCourt.calls).toHaveLength(1);
    expect(checkCourt.calls[0]).toBeInstanceOf(CourtId);
    expect(calledIds(checkCourt)).toEqual(["highbury-tennis"]);
  });

  it("calls execute for every record of a larger batch", async () => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, logger: new RecordingLogSink() });

    await handler(
      sqsEvent(sqsRecord("m-1", '{"courtId":"court-a"}'), sqsRecord("m-2", '{"courtId":"court-b"}')),
      lambdaContext("TennisDev-App-Worker"),
    );

    expect(calledIds(checkCourt).sort()).toEqual(["court-a", "court-b"]);
  });

  // The real use case with fakes behind its ports: the message reaches AP-02 for the catalogue court.
  it("with the real use case, writes the fetched slot for highbury-tennis and logs the counts", async () => {
    const provider: FakeBookingProvider = new FakeBookingProvider();
    provider.respond("2026-12-27", [buildSlot()]);
    const repository: InMemorySlotRepository = new InMemorySlotRepository();
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new CheckCourtAvailability(
        new CourtCatalogue(COURTS),
        new BookingProviderRegistry({ better: provider }),
        repository,
        new FixedClock(new Date("2026-12-27T10:00:00.000Z")),
      ),
      logger,
    });

    const response: SQSBatchResponse = await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(repository.saves.map((saved) => saved.slot.id.toString())).toEqual(["highbury-tennis#2026-12-27#10:00"]);
    expect(logger.withMessage("court checked")[0]?.attributes).toMatchObject({
      courtId: "highbury-tennis",
      dates: WEEK,
      slotsFetched: 1,
      slotsWritten: 1,
    });
  });
});

describe("R8.2 createWorkerHandler logs `court checked` with the result", () => {
  it("logs one info line with courtId, dates, slotsFetched and slotsWritten", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt: new FakeCheckCourt(), logger });

    await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    const lines: LogEntry[] = logger.withMessage("court checked");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toMatchObject({ ...resultFor("highbury-tennis") });
    // A successful check writes only that line, so the deploy evidence is one greppable message (D9).
    expect(logger.entries).toHaveLength(1);
  });

  // D9: the Lambda context (request ID, function name) goes on every log line of the invocation.
  it("adds the Lambda context to the logger", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();
    const context: Context = lambdaContext("TennisDev-App-Worker");
    const handler: WorkerHandler = createWorkerHandler({ checkCourt: new FakeCheckCourt(), logger });

    await handler(FIXTURE, context);

    expect(logger.contexts).toHaveLength(1);
    expect(logger.contexts[0]).toBe(context);
  });
});

describe("R8.4 createWorkerHandler returns no failures when every record succeeds", () => {
  it("returns exactly { batchItemFailures: [] } for the fixture", async () => {
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt(),
      logger: new RecordingLogSink(),
    });

    await expect(handler(FIXTURE, lambdaContext("TennisDev-App-Worker"))).resolves.toStrictEqual({
      batchItemFailures: [],
    });
  });

  it("returns exactly { batchItemFailures: [] } for a batch of two good records", async () => {
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt(),
      logger: new RecordingLogSink(),
    });

    await expect(
      handler(
        sqsEvent(sqsRecord("m-1", '{"courtId":"court-a"}'), sqsRecord("m-2", '{"courtId":"court-b"}')),
        lambdaContext("TennisDev-App-Worker"),
      ),
    ).resolves.toStrictEqual({ batchItemFailures: [] });
  });
});

describe("R8.3 createWorkerHandler reports each failed record on its own", () => {
  const GOOD: SQSRecord = sqsRecord("good-message", '{"courtId":"highbury-tennis"}');
  const BAD_ID: string = "bad-message";

  // Bodies that can't name a court. The design's error table makes each a ValidationError (bad court-check message).
  const badBodies: [string, string][] = [
    ["a body that isn't JSON", "not json"],
    ["an empty body", ""],
    ["a JSON string instead of an object", '"highbury-tennis"'],
    ["an empty courtId (R2.6)", '{"courtId":""}'],
    ["an extra field (R2.6)", '{"courtId":"highbury-tennis","scheduledTime":"2026-12-27T10:00:00Z"}'],
    ["no courtId", "{}"],
    ["a court ID that CourtId rejects", '{"courtId":"Highbury Tennis"}'],
  ];

  // The good record goes first and the bad one second, so each case also shows the other record still runs.
  it.each(badBodies)("%s: only that record is in batchItemFailures", async (_case: string, body: string) => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, logger: new RecordingLogSink() });

    const response: SQSBatchResponse = await handler(
      sqsEvent(GOOD, sqsRecord(BAD_ID, body)),
      lambdaContext("TennisDev-App-Worker"),
    );

    // Powertools reports an SQS record by its messageId (collectSqsFailures).
    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: BAD_ID }] });
    // The bad body never reaches the use case; the good record does.
    expect(calledIds(checkCourt)).toEqual(["highbury-tennis"]);
  });

  it.each(badBodies)(
    "%s: logs `court check failed` at error level with the message ID and a ValidationError",
    async (_case: string, body: string) => {
      const logger: RecordingLogSink = new RecordingLogSink();
      const handler: WorkerHandler = createWorkerHandler({ checkCourt: new FakeCheckCourt(), logger });

      await handler(sqsEvent(GOOD, sqsRecord(BAD_ID, body)), lambdaContext("TennisDev-App-Worker"));

      const lines: LogEntry[] = logger.withMessage("court check failed");
      expect(lines).toHaveLength(1);
      expect(lines[0]?.level).toBe("error");
      expect(lines[0]?.attributes["messageId"]).toBe(BAD_ID);
      const error: { name: unknown; message: unknown } = loggedError(lines[0]);
      expect(error.name).toBe("ValidationError");
      expect(typeof error.message).toBe("string");
      expect(error.message).not.toBe("");
      // The good record is still logged as checked.
      expect(logger.withMessage("court checked")).toHaveLength(1);
    },
  );

  it("a throwing use case: reports that record and logs its error name and message", async () => {
    const failure: Error = namedError("BetterApiError", "Better times for … on 2027-01-02: HTTP 404");
    const checkCourt: FakeCheckCourt = new FakeCheckCourt().failFor("court-b", failure);
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, logger });

    const response: SQSBatchResponse = await handler(
      sqsEvent(sqsRecord("m-a", '{"courtId":"court-a"}'), sqsRecord("m-b", '{"courtId":"court-b"}')),
      lambdaContext("TennisDev-App-Worker"),
    );

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "m-b" }] });
    const lines: LogEntry[] = logger.withMessage("court check failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("error");
    expect(lines[0]?.attributes["messageId"]).toBe("m-b");
    expect(loggedError(lines[0])).toStrictEqual({ name: "BetterApiError", message: failure.message });
    expect(logger.withMessage("court checked").map((line: LogEntry) => line.attributes["courtId"])).toEqual([
      "court-a",
    ]);
  });

  it("reports every failed record of a batch, each by its own message ID", async () => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt().failFor("court-c", new Error("DynamoDB throttled"));
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, logger: new RecordingLogSink() });

    const response: SQSBatchResponse = await handler(
      sqsEvent(
        sqsRecord("m-1", "not json"),
        sqsRecord("m-2", '{"courtId":"court-b"}'),
        sqsRecord("m-3", '{"courtId":"court-c"}'),
      ),
      lambdaContext("TennisDev-App-Worker"),
    );

    const failed: string[] = response.batchItemFailures.map((f: { itemIdentifier: string }) => f.itemIdentifier);
    expect(failed.sort()).toEqual(["m-1", "m-3"]);
  });

  // With batch size 1 (R12.4) every failure is a full-batch failure. Powertools then throws instead of returning, so
  // Lambda records a failed invocation and SQS redelivers the message after the visibility timeout. The error log
  // must still be written first, because that line is what shows which court and date failed (D31).
  it("a single-record batch that fails rejects with Powertools' FullBatchFailureError after logging", async () => {
    const failure: Error = namedError("BetterApiError", "Better times for … on 2027-01-02: HTTP 404");
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt().failFor("highbury-tennis", failure),
      logger,
    });

    const outcome: unknown = await handler(FIXTURE, lambdaContext("TennisDev-App-Worker")).then(
      () => new Error("expected the handler to reject"),
      (error: unknown) => error,
    );

    expect(outcome).toBeInstanceOf(FullBatchFailureError);
    // The record's own error is kept unchanged, so it is in the invocation error Lambda logs.
    expect((outcome as FullBatchFailureError).recordErrors).toHaveLength(1);
    expect((outcome as FullBatchFailureError).recordErrors[0]).toBe(failure);
    expect(logger.withMessage("court check failed")).toHaveLength(1);
    expect(logger.withMessage("court check failed")[0]?.attributes["messageId"]).toBe(FIXTURE_RECORD.messageId);
  });

  it("a single-record batch with a bad body also rejects with FullBatchFailureError", async () => {
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt(),
      logger: new RecordingLogSink(),
    });

    await expect(handler(sqsEvent(sqsRecord(BAD_ID, "not json")), lambdaContext("TennisDev-App-Worker"))).rejects.toThrow(
      FullBatchFailureError,
    );
  });

  // The batch processor keeps state between records; a warm container must not carry one invocation's failures into
  // the next invocation's response.
  it("a later invocation on the same handler reports only its own failures", async () => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, logger: new RecordingLogSink() });

    await handler(sqsEvent(GOOD, sqsRecord(BAD_ID, "not json")), lambdaContext("TennisDev-App-Worker"));
    const second: SQSBatchResponse = await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    expect(second).toStrictEqual({ batchItemFailures: [] });
  });
});
