// Feature: 05-court-polling, Property 5: The worker's outcome for a record follows its SentTimestamp
//
// The handler runs with a stand-in use case, because the property is about which records reach it, not what the check
// does. The oracle is a plain function of the generated SentTimestamp and clock, with the Stale_Age written as the
// spec's 900,000 ms literal rather than imported, so a change to STALE_AGE_MS fails this test.
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord, SQSRecordAttributes } from "aws-lambda";
import * as fc from "fast-check";
import type {
  CheckCourtAvailability,
  CheckCourtAvailabilityResult,
} from "../../../../src/application/use-cases/CheckCourtAvailability";
import type { CourtId } from "../../../../src/domain/courts/CourtId";
import { createWorkerHandler } from "../../../../src/entrypoints/engine/createWorkerHandler";
import { FixedClock } from "../../../fakes/FixedClock";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { lambdaContext, loadEventFixture } from "../handlerFixtures";

type WorkerHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

const FIXTURE: SQSEvent = loadEventFixture("sqs-court-check") as SQSEvent;
const FIXTURE_RECORD: SQSRecord = onlyRecord(FIXTURE);

function onlyRecord(event: SQSEvent): SQSRecord {
  const [record] = event.Records;
  if (record === undefined || event.Records.length !== 1) throw new Error("sqs-court-check.json must hold one record");
  return record;
}

const TARGET_ID: string = "target-message";
const COMPANION_ID: string = "companion-message";

/** The fixture's record and valid body, with this SentTimestamp attribute, or with none when it is undefined. */
function targetRecord(sentTimestamp: string | undefined): SQSRecord {
  const attributes: Partial<SQSRecordAttributes> = { ...FIXTURE_RECORD.attributes };
  if (sentTimestamp === undefined) delete attributes.SentTimestamp;
  else attributes.SentTimestamp = sentTimestamp;
  // SQS always sets SentTimestamp, so the type requires it; a record without one needs the cast.
  return { ...FIXTURE_RECORD, messageId: TARGET_ID, attributes: attributes as SQSRecordAttributes };
}

/**
 * A fresh record that runs before the target. With it the batch never fails whole, so a failed target shows up in
 * `batchItemFailures` instead of as Powertools' FullBatchFailureError. Its age is 0, or negative for a clock before
 * 1970, since a SentTimestamp can't be negative.
 */
function companionRecord(nowMs: number): SQSRecord {
  return {
    ...FIXTURE_RECORD,
    messageId: COMPANION_ID,
    body: '{"courtId":"court-b"}',
    attributes: { ...FIXTURE_RECORD.attributes, SentTimestamp: String(Math.max(0, nowMs)) },
  };
}

/** A CheckCourtAvailability stand-in that records each court ID it is asked about and always succeeds. */
class FakeCheckCourt implements Pick<CheckCourtAvailability, "execute"> {
  readonly calls: string[] = [];

  execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult> {
    this.calls.push(courtId.value);
    return Promise.resolve({ courtId: courtId.value, dates: [], slotsFetched: 0, slotsWritten: 0, slotsClosed: 0 });
  }
}

/** The error a `court check failed` line carries, read the same way whether it is an Error or a plain object. */
function loggedError(entry: LogEntry | undefined): { name: unknown; message: unknown } {
  const error: unknown = entry?.attributes["error"];
  if (typeof error !== "object" || error === null) return { name: undefined, message: undefined };
  const { name, message } = error as { name?: unknown; message?: unknown };
  return { name, message };
}

type Outcome =
  | { readonly kind: "failed" }
  | { readonly kind: "skipped"; readonly messageAgeSeconds: number }
  | { readonly kind: "checked" };

/** S05 R8.1–R8.3 as a plain function of the attribute and the clock. */
function expectedOutcome(sentTimestamp: string | undefined, nowMs: number): Outcome {
  if (sentTimestamp === undefined || !/^\d+$/.test(sentTimestamp)) return { kind: "failed" };
  const ageMs: number = nowMs - Number(sentTimestamp);
  if (ageMs > 900_000) return { kind: "skipped", messageAgeSeconds: Math.floor(ageMs / 1_000) };
  return { kind: "checked" };
}

interface Scenario {
  readonly sentTimestamp: string | undefined;
  readonly nowMs: number;
}

// Any instant fc.date allows, before and after 1970.
const anyInstantArb: fc.Arbitrary<number> = fc.date({ noInvalidDate: true }).map((date: Date) => date.getTime());

const digitStringArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom("0", "1", "2", "3", "4", "5", "6", "7", "8", "9"),
  minLength: 1,
});

// Ages within 2 s of the Stale_Age, so exactly 900,000 ms and its neighbours on both sides come up. The clock starts
// late enough that the SentTimestamp is never negative.
const nearStaleAgeArb: fc.Arbitrary<Scenario> = fc
  .record({
    nowMs: fc.date({ min: new Date(902_000), noInvalidDate: true }).map((date: Date) => date.getTime()),
    deltaMs: fc.integer({ min: -2_000, max: 2_000 }),
  })
  .map(({ nowMs, deltaMs }) => ({ sentTimestamp: String(nowMs - 900_000 + deltaMs), nowMs }));

const scenarioArb: fc.Arbitrary<Scenario> = fc.oneof(
  fc.record({ sentTimestamp: fc.constant(undefined), nowMs: anyInstantArb }),
  fc.record({ sentTimestamp: fc.string(), nowMs: anyInstantArb }),
  fc.record({ sentTimestamp: digitStringArb, nowMs: anyInstantArb }),
  nearStaleAgeArb,
);

describe("Property 5 / R8.1, R8.2, R8.3 the worker's outcome for a record follows its SentTimestamp", () => {
  it("fails a missing or non-digit attribute, skips an age over 900,000 ms, else checks the court", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ sentTimestamp, nowMs }: Scenario) => {
        const checkCourt: FakeCheckCourt = new FakeCheckCourt();
        const logger: RecordingLogSink = new RecordingLogSink();
        const handler: WorkerHandler = createWorkerHandler({
          checkCourt,
          clock: new FixedClock(new Date(nowMs)),
          logger,
        });

        const response: SQSBatchResponse = await handler(
          { Records: [companionRecord(nowMs), targetRecord(sentTimestamp)] },
          lambdaContext("TennisDev-App-Worker"),
        );

        const failedLines: LogEntry[] = logger.withMessage("court check failed");
        const skippedLines: LogEntry[] = logger.withMessage("court check skipped");
        const expected: Outcome = expectedOutcome(sentTimestamp, nowMs);

        if (expected.kind === "failed") {
          expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "target-message" }] });
          expect(checkCourt.calls).toEqual(["court-b"]);
          expect(failedLines).toHaveLength(1);
          expect(failedLines[0]?.level).toBe("error");
          expect(failedLines[0]?.attributes["messageId"]).toBe("target-message");
          expect(loggedError(failedLines[0]).message).toEqual(expect.stringContaining("SentTimestamp"));
          expect(skippedLines).toHaveLength(0);
        } else if (expected.kind === "skipped") {
          expect(response).toStrictEqual({ batchItemFailures: [] });
          expect(checkCourt.calls).toEqual(["court-b"]);
          expect(skippedLines).toStrictEqual([
            {
              level: "warn",
              message: "court check skipped",
              attributes: {
                messageId: "target-message",
                sentTimestamp,
                messageAgeSeconds: expected.messageAgeSeconds,
              },
            },
          ]);
          expect(failedLines).toHaveLength(0);
        } else {
          expect(response).toStrictEqual({ batchItemFailures: [] });
          expect(checkCourt.calls).toEqual(["court-b", "highbury-tennis"]);
          expect(skippedLines).toHaveLength(0);
          expect(failedLines).toHaveLength(0);
        }
      }),
      { numRuns: 100 },
    );
  });
});
