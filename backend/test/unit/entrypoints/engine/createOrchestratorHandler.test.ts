import type { Context } from "aws-lambda";
import { QueueCourtChecks, type QueueCourtChecksResult } from "../../../../src/application/use-cases/QueueCourtChecks";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import type { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import { ValidationError } from "../../../../src/domain/shared/errors";
import {
  createOrchestratorHandler,
  type OrchestratorResult,
} from "../../../../src/entrypoints/engine/createOrchestratorHandler";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { RecordingCourtCheckQueue } from "../../../fakes/RecordingCourtCheckQueue";
import { lambdaContext, loadEventFixture } from "../handlerFixtures";

type OrchestratorHandler = (event: unknown, context: Context) => Promise<OrchestratorResult>;

/** A QueueCourtChecks stand-in that counts calls and returns a fixed result, or rejects with a given error. */
class FakeQueueCourtChecks implements Pick<QueueCourtChecks, "execute"> {
  calls: number = 0;

  constructor(private readonly outcome: QueueCourtChecksResult | Error) { }

  execute(): Promise<QueueCourtChecksResult> {
    this.calls += 1;
    return this.outcome instanceof Error ? Promise.reject(this.outcome) : Promise.resolve(this.outcome);
  }
}

// The schedule's input (D2): `{ "scheduledTime": "<aws.scheduler.scheduled-time>" }`, which Scheduler fills in as
// an ISO 8601 UTC timestamp. Scheduler invokes with this custom input, not an EventBridge event envelope.
const SCHEDULE_EVENT: unknown = loadEventFixture("schedule");
const SCHEDULED_TIME: string = "2026-12-27T10:00:00Z";
/** The catalogue's ten court IDs in COURTS order: the ten Better courts (the ClubSpark ones are withheld). */
const COURT_IDS: readonly string[] = [
  "highbury-tennis",
  "tennis-court-outdoor",
  "tufnell-park-tennis",
  "islington-indoor-tennis",
  "lee-valley-indoor-tennis",
  "rosemary-gardens-tennis",
  "gunnersbury-park-tennis",
  "lee-valley-outdoor-tennis",
  "whitton-tennis",
  "haggerston-tennis",
  // The five ClubSpark courts are withheld from COURTS (Cloudflare challenges AWS IPs).
  // "brockwell-park-tennis",
  // "clapham-common-tennis",
  // "finsbury-park-tennis",
  // "victoria-park-tennis",
  // "wimbledon-park-tennis",
];

function queuedIds(queue: RecordingCourtCheckQueue): string[] {
  return queue.calls.flat().map((id: CourtId) => id.value);
}

describe("R2.3 createOrchestratorHandler queues the catalogue and logs the run", () => {
  it("the schedule fixture is the input shape Scheduler sends", () => {
    expect(SCHEDULE_EVENT).toStrictEqual({ scheduledTime: SCHEDULED_TIME });
  });

  // The real use case on the catalogue, with a recording queue, so the result is the catalogue size (R2.1). S05
  // renames this case and its expectations for the third court (S05 R1.5, R2.1; R13.9 allows it).
  it("queues each of the ten catalogue courts once and returns { courtsQueued: 10 } for the schedule fixture", async () => {
    const queue: RecordingCourtCheckQueue = new RecordingCourtCheckQueue();
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: OrchestratorHandler = createOrchestratorHandler({
      queueCourtChecks: new QueueCourtChecks(new CourtCatalogue(COURTS), queue),
      logger,
    });

    const result: OrchestratorResult = await handler(SCHEDULE_EVENT, lambdaContext());

    expect(result).toStrictEqual({ courtsQueued: 10 });
    expect(queuedIds(queue)).toEqual(COURT_IDS);
  });

  it("logs `court checks queued` once at info level with scheduledTime and courtsQueued", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: OrchestratorHandler = createOrchestratorHandler({
      queueCourtChecks: new FakeQueueCourtChecks({ courtsQueued: 3 }),
      logger,
    });

    await handler(SCHEDULE_EVENT, lambdaContext());

    const lines: LogEntry[] = logger.withMessage("court checks queued");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toMatchObject({ scheduledTime: SCHEDULED_TIME, courtsQueued: 3 });
    // A successful run writes only that line, so the deploy evidence is one greppable message (D9).
    expect(logger.entries).toHaveLength(1);
  });

  it("returns the use case's courtsQueued and nothing else", async () => {
    const handler: OrchestratorHandler = createOrchestratorHandler({
      queueCourtChecks: new FakeQueueCourtChecks({ courtsQueued: 3 }),
      logger: new RecordingLogSink(),
    });

    await expect(handler(SCHEDULE_EVENT, lambdaContext())).resolves.toStrictEqual({ courtsQueued: 3 });
  });

  // D9: the Lambda context (request ID, function name) goes on every log line of the invocation.
  it("adds the Lambda context to the logger", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();
    const context: Context = lambdaContext();
    const handler: OrchestratorHandler = createOrchestratorHandler({
      queueCourtChecks: new FakeQueueCourtChecks({ courtsQueued: 1 }),
      logger,
    });

    await handler(SCHEDULE_EVENT, context);

    expect(logger.contexts).toHaveLength(1);
    expect(logger.contexts[0]).toBe(context);
  });

  // The orchestrator has no async retry (R1.4); the error must reach Lambda so the invocation is recorded as failed.
  it("rethrows a use-case error unchanged and logs no `court checks queued`", async () => {
    const failure: Error = new Error("SQS unavailable");
    const logger: RecordingLogSink = new RecordingLogSink();
    const handler: OrchestratorHandler = createOrchestratorHandler({
      queueCourtChecks: new FakeQueueCourtChecks(failure),
      logger,
    });

    await expect(handler(SCHEDULE_EVENT, lambdaContext())).rejects.toBe(failure);
    expect(logger.withMessage("court checks queued")).toEqual([]);
  });
});

describe("R2.4 createOrchestratorHandler rejects an event without a valid scheduledTime", () => {
  // Each object case names the field, so the invocation error says what was wrong with the schedule input.
  const badScheduledTimes: [string, unknown][] = [
    ["no scheduledTime", {}],
    ["a number", { scheduledTime: 1798365600000 }],
    ["null", { scheduledTime: null }],
    ["an empty string", { scheduledTime: "" }],
    ["not a timestamp", { scheduledTime: "not-a-time" }],
    ["a date without a time", { scheduledTime: "2026-12-27" }],
    ["an impossible hour", { scheduledTime: "2026-12-27T25:00:00Z" }],
    ["an impossible date", { scheduledTime: "2026-02-30T10:00:00Z" }],
  ];
  const badEvents: [string, unknown][] = [
    ["a null event", null],
    ["a bare timestamp string", SCHEDULED_TIME],
    ["an array", [{ scheduledTime: SCHEDULED_TIME }]],
  ];

  it.each([...badScheduledTimes, ...badEvents])(
    "%s: throws ValidationError, calls no use case and queues nothing",
    async (_case: string, event: unknown) => {
      const fake: FakeQueueCourtChecks = new FakeQueueCourtChecks({ courtsQueued: 1 });
      const logger: RecordingLogSink = new RecordingLogSink();
      const handler: OrchestratorHandler = createOrchestratorHandler({ queueCourtChecks: fake, logger });

      await expect(handler(event, lambdaContext())).rejects.toThrow(ValidationError);
      expect(fake.calls).toBe(0);
      expect(logger.withMessage("court checks queued")).toEqual([]);
    },
  );

  it.each(badScheduledTimes)("%s: the error names scheduledTime", async (_case: string, event: unknown) => {
    const handler: OrchestratorHandler = createOrchestratorHandler({
      queueCourtChecks: new FakeQueueCourtChecks({ courtsQueued: 1 }),
      logger: new RecordingLogSink(),
    });

    await expect(handler(event, lambdaContext())).rejects.toThrow(/scheduledTime/);
  });

  // With the real use case: an invalid event sends no message to the queue at all.
  it("sends no message for an invalid event", async () => {
    const queue: RecordingCourtCheckQueue = new RecordingCourtCheckQueue();
    const handler: OrchestratorHandler = createOrchestratorHandler({
      queueCourtChecks: new QueueCourtChecks(new CourtCatalogue(COURTS), queue),
      logger: new RecordingLogSink(),
    });

    await expect(handler({ scheduledTime: "not-a-time" }, lambdaContext())).rejects.toThrow(ValidationError);
    expect(queue.calls).toEqual([]);
  });
});
