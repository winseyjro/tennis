import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord, SQSRecordAttributes } from "aws-lambda";
import { BookingProviderRegistry } from "../../../../src/adapters/booking-providers/BookingProviderRegistry";
import { ClubSparkApiError } from "../../../../src/adapters/booking-providers/clubspark/ClubSparkApiClient";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
  CourtCheckError,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import { createWorkerHandler } from "../../../../src/entrypoints/engine/createWorkerHandler";
import { logger } from "../../../../src/entrypoints/shared/observability";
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

// SQS sets SentTimestamp when the orchestrator sends; the worker measures a message's age from it (S05 R8, D6).
const SENT_AT_MS: number = Number(FIXTURE_RECORD.attributes.SentTimestamp);
const ONE_SECOND_MS: number = 1_000;

/** The worker's clock this long after the fixture's send (S05 R8.4). */
function clockAt(ageMs: number): FixedClock {
  return new FixedClock(new Date(SENT_AT_MS + ageMs));
}

// One second after the send: every message is fresh, so the S02 cases run their checks as before (S05 R13.9).
const FRESH_CLOCK: FixedClock = clockAt(ONE_SECOND_MS);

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

// S19: the real catalogue court checks 6 dates before the 22:00 run (today to today + 5), and a 7th from the 22:00 run.
// The R8.1 test's clock is 10:00 London, so it gets these 6. WEEK stays for the tests whose fake check returns 7.
const SIX_DATES: readonly string[] = WEEK.slice(0, 6);
/** A record like the fixture's, with its own message ID and body, so a batch can mix good and bad messages. */
function sqsRecord(messageId: string, body: string): SQSRecord {
  return { ...FIXTURE_RECORD, messageId, body };
}

function sqsEvent(...records: SQSRecord[]): SQSEvent {
  return { Records: records };
}

/** A copy of the record with this SentTimestamp attribute, or with none when it is undefined (S05 R8.3). */
function withSentTimestamp(record: SQSRecord, sentTimestamp: string | undefined): SQSRecord {
  const attributes: Partial<SQSRecordAttributes> = { ...record.attributes };
  if (sentTimestamp === undefined) delete attributes.SentTimestamp;
  else attributes.SentTimestamp = sentTimestamp;
  // SQS always sets SentTimestamp, so the type requires it; a record without one needs the cast.
  return { ...record, attributes: attributes as SQSRecordAttributes };
}

function resultFor(courtId: string): CheckCourtAvailabilityResult {
  return { courtId, dates: WEEK, slotsFetched: 6, slotsWritten: 2, slotsClosed: 0 };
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
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt,
      clock: FRESH_CLOCK,
      logger: new RecordingLogSink(),
    });

    await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    expect(checkCourt.calls).toHaveLength(1);
    expect(checkCourt.calls[0]).toBeInstanceOf(CourtId);
    expect(calledIds(checkCourt)).toEqual(["highbury-tennis"]);
  });

  it("calls execute for every record of a larger batch", async () => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt,
      clock: FRESH_CLOCK,
      logger: new RecordingLogSink(),
    });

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
        // S12: the Record needs a provider per booking system; this case checks only a Better court.
        new BookingProviderRegistry({ better: provider, clubspark: new FakeBookingProvider() }),
        repository,
        new FixedClock(new Date("2026-12-27T10:00:00.000Z")),
      ),
      clock: FRESH_CLOCK,
      logger,
    });

    const response: SQSBatchResponse = await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(repository.saves.map((saved) => saved.slot.id.toString())).toEqual(["highbury-tennis#2026-12-27#10:00"]);
    expect(logger.withMessage("court checked")[0]?.attributes).toMatchObject({
      courtId: "highbury-tennis",
      dates: SIX_DATES, // S19: 6 dates at 10:00 London, before the 22:00 run
      slotsFetched: 1,
      slotsWritten: 1,
    });
  });
});

describe("R8.2 createWorkerHandler logs `court checked` with the result", () => {
  it("logs one info line with courtId, dates, slotsFetched and slotsWritten", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt(),
      clock: FRESH_CLOCK,
      logger,
    });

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
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt(),
      clock: FRESH_CLOCK,
      logger,
    });

    await handler(FIXTURE, context);

    expect(logger.contexts).toHaveLength(1);
    expect(logger.contexts[0]).toBe(context);
  });
});

describe("R8.4 createWorkerHandler returns no failures when every record succeeds", () => {
  it("returns exactly { batchItemFailures: [] } for the fixture", async () => {
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt(),
      clock: FRESH_CLOCK,
      logger: new RecordingLogSink(),
    });

    await expect(handler(FIXTURE, lambdaContext("TennisDev-App-Worker"))).resolves.toStrictEqual({
      batchItemFailures: [],
    });
  });

  it("returns exactly { batchItemFailures: [] } for a batch of two good records", async () => {
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt(),
      clock: FRESH_CLOCK,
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
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt,
      clock: FRESH_CLOCK,
      logger: new RecordingLogSink(),
    });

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
      const handler: WorkerHandler = createWorkerHandler({
        checkCourt: new FakeCheckCourt(),
        clock: FRESH_CLOCK,
        logger,
      });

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
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, clock: FRESH_CLOCK, logger });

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
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt,
      clock: FRESH_CLOCK,
      logger: new RecordingLogSink(),
    });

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
      clock: FRESH_CLOCK,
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
      clock: FRESH_CLOCK,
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
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt,
      clock: FRESH_CLOCK,
      logger: new RecordingLogSink(),
    });

    await handler(sqsEvent(GOOD, sqsRecord(BAD_ID, "not json")), lambdaContext("TennisDev-App-Worker"));
    const second: SQSBatchResponse = await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    expect(second).toStrictEqual({ batchItemFailures: [] });
  });
});

describe("S05 R7.2 createWorkerHandler logs slotsClosed on `court checked`", () => {
  it("logs exactly courtId, dates, slotsFetched, slotsWritten and slotsClosed from the result", async () => {
    const result: CheckCourtAvailabilityResult = { ...resultFor("highbury-tennis"), slotsClosed: 3 };
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: { execute: (): Promise<CheckCourtAvailabilityResult> => Promise.resolve(result) },
      clock: FRESH_CLOCK,
      logger,
    });

    await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    const lines: LogEntry[] = logger.withMessage("court checked");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toStrictEqual({
      courtId: "highbury-tennis",
      dates: WEEK,
      slotsFetched: 6,
      slotsWritten: 2,
      slotsClosed: 3,
    });
  });
});

describe("S05 R7.3, R7.4 createWorkerHandler logs the failed dates of a CourtCheckError", () => {
  // Two dates failed, listed in date order as the use case builds them (S05 R6.4).
  const courtCheckError: CourtCheckError = new CourtCheckError(
    "court-b",
    WEEK,
    [
      { date: "2026-12-29", error: namedError("BetterApiError", "Better times for court-b on 2026-12-29: HTTP 503") },
      { date: "2027-01-02", error: new Error("DynamoDB throttled") },
    ],
    { slotsFetched: 5, slotsWritten: 1, slotsClosed: 0 },
  );

  async function runWithFailure(failure: Error): Promise<{ response: SQSBatchResponse; logger: RecordingLogSink }> {
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt().failFor("court-b", failure),
      clock: FRESH_CLOCK,
      logger,
    });
    const response: SQSBatchResponse = await handler(
      sqsEvent(sqsRecord("m-a", '{"courtId":"court-a"}'), sqsRecord("m-b", '{"courtId":"court-b"}')),
      lambdaContext("TennisDev-App-Worker"),
    );
    return { response, logger };
  }

  it("reports only that record in batchItemFailures", async () => {
    const { response } = await runWithFailure(courtCheckError);

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "m-b" }] });
  });

  it("logs one error line with the message ID, the error's name and message, and failedDates in date order", async () => {
    const { logger } = await runWithFailure(courtCheckError);

    const lines: LogEntry[] = logger.withMessage("court check failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("error");
    expect(lines[0]?.attributes["messageId"]).toBe("m-b");
    expect(loggedError(lines[0])).toStrictEqual({ name: "CourtCheckError", message: courtCheckError.message });
    // Plain { name, message } objects, not Errors, so the line's shape doesn't depend on Powertools (D18).
    expect(lines[0]?.attributes["failedDates"]).toStrictEqual([
      {
        date: "2026-12-29",
        error: { name: "BetterApiError", message: "Better times for court-b on 2026-12-29: HTTP 503" },
      },
      { date: "2027-01-02", error: { name: "Error", message: "DynamoDB throttled" } },
    ]);
  });

  it("R7.4: any other error gives an error line without failedDates", async () => {
    const { response, logger } = await runWithFailure(new Error("DynamoDB throttled"));

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "m-b" }] });
    const lines: LogEntry[] = logger.withMessage("court check failed");
    expect(lines).toHaveLength(1);
    expect(loggedError(lines[0])).toStrictEqual({ name: "Error", message: "DynamoDB throttled" });
    expect(lines[0]?.attributes).not.toHaveProperty("failedDates");
  });
});

// The dev deploy's 403 line showed only the status, nested in the CourtCheckError. Powertools serialises a nested
// Error with its own enumerable properties, so ClubSparkApiError's Cloudflare details reach the log too. The line is
// serialised here with the production logger's own replacer, as Powertools does when it prints (investigation I4
// follow-up, 2026-12-30).
describe("S12 R6.4 the `court check failed` line keeps ClubSparkApiError's Cloudflare details", () => {
  it("serialises status, cfMitigated, cfRay, contentType and bodyStart inside error.failedDates", async () => {
    const clubSparkError: ClubSparkApiError = new ClubSparkApiError(
      "ClubSpark sessions for brockwellpark from 2026-12-27 to 2027-01-03: HTTP 403 (cf-mitigated: challenge)",
      "brockwellpark",
      "2026-12-27",
      "2027-01-03",
      {
        status: 403,
        cfMitigated: "challenge",
        cfRay: "a724b22069bc3840-LHR",
        contentType: "text/html; charset=UTF-8",
        bodyStart: "<!DOCTYPE html><html><head><title>Just a moment...</title>",
      },
    );
    const failure: CourtCheckError = new CourtCheckError(
      "brockwell-park-tennis",
      WEEK,
      [{ date: "2026-12-27", error: clubSparkError }],
      { slotsFetched: 0, slotsWritten: 0, slotsClosed: 0 },
    );
    const recorder: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt: new FakeCheckCourt().failFor("brockwell-park-tennis", failure),
      clock: FRESH_CLOCK,
      logger: recorder,
    });

    // A batch whose only record fails is a full failure, as in production (R12.4).
    await expect(
      handler(sqsEvent(sqsRecord("m-cs", '{"courtId":"brockwell-park-tennis"}')), lambdaContext("TennisDev-App-Worker")),
    ).rejects.toThrow(FullBatchFailureError);

    const [line] = recorder.withMessage("court check failed");
    // Bracket access reads the protected replacer Powertools prints with, without a subclass of the Logger.
    const printed = JSON.parse(JSON.stringify(line?.attributes, logger["getJsonReplacer"]())) as {
      error: { failedDates: { date: string; error: Record<string, unknown> }[] };
    };
    expect(printed.error.failedDates[0]?.error).toMatchObject({
      name: "ClubSparkApiError",
      status: 403,
      cfMitigated: "challenge",
      cfRay: "a724b22069bc3840-LHR",
      contentType: "text/html; charset=UTF-8",
      bodyStart: "<!DOCTYPE html><html><head><title>Just a moment...</title>",
    });
  });
});

/** A use case whose checks stay pending until the test resolves them, so a test can see when each check starts. */
class HeldCheckCourt implements Pick<CheckCourtAvailability, "execute"> {
  readonly calls: string[] = [];
  private readonly pending: (() => void)[] = [];

  execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult> {
    this.calls.push(courtId.value);
    return new Promise<CheckCourtAvailabilityResult>((resolve) => {
      this.pending.push(() => resolve(resultFor(courtId.value)));
    });
  }

  resolveOldest(): void {
    const next: (() => void) | undefined = this.pending.shift();
    if (next === undefined) throw new Error("no check is pending");
    next();
  }
}

// Lets every queued promise callback run, so anything the handler would start next has started.
function settle(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

describe("S05 R7.5 createWorkerHandler processes a batch's records one after another", () => {
  it("doesn't call execute for the second record before the first record's check resolves", async () => {
    const checkCourt: HeldCheckCourt = new HeldCheckCourt();
    const handler: WorkerHandler = createWorkerHandler({
      checkCourt,
      clock: FRESH_CLOCK,
      logger: new RecordingLogSink(),
    });

    const run: Promise<SQSBatchResponse> = handler(
      sqsEvent(sqsRecord("m-1", '{"courtId":"court-a"}'), sqsRecord("m-2", '{"courtId":"court-b"}')),
      lambdaContext("TennisDev-App-Worker"),
    );
    await settle();
    expect(checkCourt.calls).toEqual(["court-a"]);

    checkCourt.resolveOldest();
    await settle();
    expect(checkCourt.calls).toEqual(["court-a", "court-b"]);

    checkCourt.resolveOldest();
    await expect(run).resolves.toStrictEqual({ batchItemFailures: [] });
  });
});

describe("S05 R8.1, R8.4 createWorkerHandler skips a record older than the Stale_Age", () => {
  it("the fixture's SentTimestamp is 1798365600000, the instant the clocks below count from", () => {
    expect(FIXTURE_RECORD.attributes.SentTimestamp).toBe("1798365600000");
  });

  const staleAges: [string, number, number][] = [
    ["900,001 ms", 900_001, 900],
    ["one hour", 3_600_000, 3_600],
  ];

  it.each(staleAges)(
    "age %s: one warn `court check skipped` line, no execute, no failure",
    async (_case: string, ageMs: number, ageSeconds: number) => {
      const checkCourt: FakeCheckCourt = new FakeCheckCourt();
      const logger: RecordingLogSink = new RecordingLogSink();
      const handler: WorkerHandler = createWorkerHandler({ checkCourt, clock: clockAt(ageMs), logger });

      const response: SQSBatchResponse = await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

      expect(response).toStrictEqual({ batchItemFailures: [] });
      expect(checkCourt.calls).toHaveLength(0);
      expect(logger.entries).toHaveLength(1);
      expect(logger.entries[0]?.level).toBe("warn");
      expect(logger.entries[0]?.message).toBe("court check skipped");
      expect(logger.entries[0]?.attributes).toStrictEqual({
        messageId: FIXTURE_RECORD.messageId,
        sentTimestamp: "1798365600000",
        messageAgeSeconds: ageSeconds,
      });
    },
  );

  // D17: age is checked before the body, so an old malformed message is dropped instead of cycling to the DLQ.
  it("a stale record with a body that isn't JSON is skipped, not failed", async () => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt();
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, clock: clockAt(900_001), logger });

    const response: SQSBatchResponse = await handler(
      sqsEvent(sqsRecord("stale-bad", "not json")),
      lambdaContext("TennisDev-App-Worker"),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(checkCourt.calls).toHaveLength(0);
    expect(logger.withMessage("court check failed")).toHaveLength(0);
    expect(logger.withMessage("court check skipped").map((line: LogEntry) => line.attributes["messageId"])).toEqual([
      "stale-bad",
    ]);
  });
});

describe("S05 R8.2, R8.4 createWorkerHandler runs the check for a record no older than the Stale_Age", () => {
  const freshAges: [string, number][] = [
    ["exactly 900,000 ms", 900_000],
    ["−60,000 ms (the worker's clock behind the send)", -60_000],
  ];

  it.each(freshAges)("age %s: runs the check and logs `court checked`", async (_case: string, ageMs: number) => {
    const checkCourt: FakeCheckCourt = new FakeCheckCourt();
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: WorkerHandler = createWorkerHandler({ checkCourt, clock: clockAt(ageMs), logger });

    const response: SQSBatchResponse = await handler(FIXTURE, lambdaContext("TennisDev-App-Worker"));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(calledIds(checkCourt)).toEqual(["highbury-tennis"]);
    expect(logger.withMessage("court checked")).toHaveLength(1);
    expect(logger.withMessage("court check skipped")).toHaveLength(0);
  });
});

describe("S05 R8.3 createWorkerHandler fails a record without a valid SentTimestamp", () => {
  const GOOD: SQSRecord = sqsRecord("good-message", '{"courtId":"highbury-tennis"}');
  const BAD_ID: string = "bad-timestamp";

  const badTimestamps: [string, string | undefined][] = [
    ["missing", undefined],
    ['"abc"', "abc"],
    ['""', ""],
    ['"-1"', "-1"],
    ['"1.5"', "1.5"],
  ];

  // The good record goes first, so each case also shows the other record still runs.
  it.each(badTimestamps)(
    "SentTimestamp %s: an error line naming SentTimestamp, no execute, the record failed",
    async (_case: string, sentTimestamp: string | undefined) => {
      const checkCourt: FakeCheckCourt = new FakeCheckCourt();
      const logger: RecordingLogSink = new RecordingLogSink();
      const handler: WorkerHandler = createWorkerHandler({ checkCourt, clock: FRESH_CLOCK, logger });
      const bad: SQSRecord = withSentTimestamp(sqsRecord(BAD_ID, '{"courtId":"court-b"}'), sentTimestamp);

      const response: SQSBatchResponse = await handler(sqsEvent(GOOD, bad), lambdaContext("TennisDev-App-Worker"));

      expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: BAD_ID }] });
      expect(calledIds(checkCourt)).toEqual(["highbury-tennis"]);
      const lines: LogEntry[] = logger.withMessage("court check failed");
      expect(lines).toHaveLength(1);
      expect(lines[0]?.level).toBe("error");
      expect(lines[0]?.attributes["messageId"]).toBe(BAD_ID);
      const error: { name: unknown; message: unknown } = loggedError(lines[0]);
      expect(error.name).toBe("ValidationError");
      expect(error.message).toEqual(expect.stringContaining("SentTimestamp"));
      expect(logger.withMessage("court check skipped")).toHaveLength(0);
    },
  );
});
