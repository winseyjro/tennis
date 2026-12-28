// Feature: 06-matching-and-notification, Property 5: A stream batch queues exactly the subscribers of what opened, and reports exactly what failed
// **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.11**
//
// createStreamHandler.test.ts pins the named cases. This file runs the handler on the real decodeSlotChange and a real
// FindSubscribersForOpenedSlots over InMemorySubscriptionRepository and RecordingUserNotificationQueue, as that file's
// S06 cases do, over any subscription rows, any batch of stream records built with streamFixtures.ts, and any failure
// mode. Failures are injected by subclassing the fakes, as S03 does. The oracle works on the generated literals: a
// record's outcome comes from its generated kind (not decodeSlotChange or SlotChange.opensSlot), a slot's key from the
// raw court, the Date.UTC weekday of the raw date and the first two characters of the start time (not
// CourtDayHour.fromSlot), and the subscribers from a Set of literal "key|user" rows (not the fake's own lookup).
import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type { Context, DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent, StreamRecord } from "aws-lambda";
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { primaryKey } from "../../../../src/adapters/dynamodb/court-availability/courtAvailabilityKeys";
import { toItem } from "../../../../src/adapters/dynamodb/court-availability/courtAvailabilityMapper";
import { decodeSlotChange } from "../../../../src/adapters/dynamodb/streams/decodeSlotChange";
import {
  FindSubscribersForOpenedSlots,
  type FindSubscribersResult,
} from "../../../../src/application/use-cases/FindSubscribersForOpenedSlots";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { UserId } from "../../../../src/domain/shared/UserId";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import type { SlotChange } from "../../../../src/domain/slots/SlotChange";
import { createStreamHandler } from "../../../../src/entrypoints/engine/createStreamHandler";
import { InMemorySubscriptionRepository } from "../../../fakes/InMemorySubscriptionRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { RecordingUserNotificationQueue } from "../../../fakes/RecordingUserNotificationQueue";
import { EXAMPLE_WRITE_TIME } from "../../adapters/dynamodb/court-availability/exampleItem";
import { EARLIER_WRITE_TIME, streamRecord, toImage } from "../../adapters/dynamodb/streams/streamFixtures";
import { uuidArb } from "../../domain/arbitraries";
import { hourOfStartTime, weekdayOfIsoDate } from "../../domain/preferences/arbitraries";
import { buildSlot } from "../../domain/slots/buildSlot";
import { lambdaContext } from "../handlerFixtures";

type StreamHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;

const RUNS = 100;
const CONTEXT_NAME: string = "TennisDev-App-StreamHandler";
const MAX_BATCH: number = 10;

// Short courts, including "a" and "a-1", so keys that share a string prefix come up.
const COURTS: readonly string[] = ["highbury-tennis", "a", "a-1"];
// 2026-12-27 and 2027-01-03 are Sundays (day 0), 2026-12-28 a Monday (day 1), so different dates share a key.
const DATES: readonly string[] = ["2026-12-27", "2026-12-28", "2027-01-03"];
// A 10:00 and a 10:30 opening share a key; hours 1 and 10 give keys where one is a string prefix of the other.
const START_TIMES: readonly string[] = ["01:00", "10:00", "10:30", "11:00", "23:59"];
const ROW_KEY_POOL: readonly string[] = COURTS.flatMap((court: string) =>
  [0, 1].flatMap((day: number) => [1, 10, 11, 23].map((hour: number) => `${court}#${day}#${hour}`)),
);

/**
 * What one generated record is. INSERT_OPEN and REOPEN (a MODIFY from closed to open) open a slot; OPEN_OPEN (a
 * MODIFY whose spaces changed) decodes and opens nothing; REMOVE decodes to nothing; BAD_IMAGE (spaces -1) and
 * NO_NEW_IMAGE (an INSERT without its NewImage) fail to decode.
 */
type RecordKind = "INSERT_OPEN" | "REOPEN" | "OPEN_OPEN" | "REMOVE" | "BAD_IMAGE" | "NO_NEW_IMAGE";
const OPENING_KINDS: ReadonlySet<RecordKind> = new Set<RecordKind>(["INSERT_OPEN", "REOPEN"]);
const DECODED_KINDS: ReadonlySet<RecordKind> = new Set<RecordKind>(["INSERT_OPEN", "REOPEN", "OPEN_OPEN"]);
const UNDECODABLE_KINDS: ReadonlySet<RecordKind> = new Set<RecordKind>(["BAD_IMAGE", "NO_NEW_IMAGE"]);

/** Which port is made to reject: none, every AP-04 query, or the enqueue. */
type FailureMode = "none" | "query" | "enqueue";

interface RecordPlan {
  readonly kind: RecordKind;
  readonly courtId: string;
  readonly date: string;
  readonly startTime: string;
  /** False for a record whose dynamodb section has no SequenceNumber, which Powertools reports as "". */
  readonly hasSequence: boolean;
}

interface RowsLiteral {
  readonly userId: string;
  /** Distinct keys from ROW_KEY_POOL; may be empty (a user with no rows). */
  readonly keys: readonly string[];
}

interface BatchCase {
  readonly rows: readonly RowsLiteral[];
  readonly records: readonly RecordPlan[];
  readonly failure: FailureMode;
}

function recordArb(failureHeavy: boolean): fc.Arbitrary<RecordPlan> {
  const kind: fc.Arbitrary<RecordKind> = failureHeavy
    ? fc.constantFrom<RecordKind>("INSERT_OPEN", "REOPEN", "BAD_IMAGE", "NO_NEW_IMAGE")
    : fc.oneof(
      { arbitrary: fc.constantFrom<RecordKind>("INSERT_OPEN", "REOPEN"), weight: 3 },
      { arbitrary: fc.constantFrom<RecordKind>("OPEN_OPEN", "REMOVE"), weight: 2 },
      { arbitrary: fc.constantFrom<RecordKind>("BAD_IMAGE", "NO_NEW_IMAGE"), weight: 1 },
    );
  return fc.record({
    kind,
    courtId: fc.constantFrom(...COURTS),
    date: fc.constantFrom(...DATES),
    startTime: fc.constantFrom(...START_TIMES),
    hasSequence: fc.oneof({ arbitrary: fc.constant(true), weight: 4 }, { arbitrary: fc.constant(false), weight: 1 }),
  });
}

const rowsArb: fc.Arbitrary<RowsLiteral[]> = fc
  .uniqueArray(uuidArb, { minLength: 0, maxLength: 4 })
  .chain((users: string[]) =>
    fc.tuple(...users.map(() => fc.subarray([...ROW_KEY_POOL], { maxLength: 8 }))).map((keyLists: string[][]) =>
      users.map((userId: string, i: number): RowsLiteral => ({ userId, keys: keyLists[i] ?? [] })),
    ),
  );

/**
 * Most batches mix every kind under any failure mode; about one in four is failure-heavy (short, no record that
 * can't fail, a port made to reject), so batches where every record fails, and Powertools throws, come up too.
 */
const batchCaseArb: fc.Arbitrary<BatchCase> = fc
  .oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 })
  .chain((failureHeavy: boolean) =>
    fc.record({
      rows: rowsArb,
      records: fc.array(recordArb(failureHeavy), { minLength: 1, maxLength: failureHeavy ? 3 : MAX_BATCH }),
      failure: failureHeavy
        ? fc.constantFrom<FailureMode>("query", "enqueue")
        : fc.constantFrom<FailureMode>("none", "query", "enqueue"),
    }),
  );

/** Record i's SequenceNumber: distinct, increasing, the 21-digit shape DynamoDB Streams uses. */
function sequenceNumber(index: number): string {
  return `9${String(index + 1).padStart(20, "0")}`;
}

/** The identifier Powertools reports for record i (Powertools 2.38 uses "" when there is no SequenceNumber). */
function identifierOf(plan: RecordPlan, index: number): string {
  return plan.hasSequence ? sequenceNumber(index) : "";
}

/** The stream record a plan describes, built with streamFixtures.ts from the plan's slot, written as AP-02 writes. */
function streamRecordFor(plan: RecordPlan, index: number): DynamoDBRecord {
  const slot = (isOpen: boolean, spaces: number): CourtSlot =>
    buildSlot({ courtId: plan.courtId, date: plan.date, startTime: plan.startTime, isOpen, spaces });
  const open: CourtSlot = slot(true, 2);
  let record: DynamoDBRecord;
  switch (plan.kind) {
    case "INSERT_OPEN":
      record = streamRecord("INSERT", { newItem: toItem(open, EXAMPLE_WRITE_TIME) });
      break;
    case "REOPEN":
      record = streamRecord("MODIFY", {
        oldItem: toItem(slot(false, 0), EARLIER_WRITE_TIME),
        newItem: toItem(open, EXAMPLE_WRITE_TIME),
      });
      break;
    case "OPEN_OPEN":
      record = streamRecord("MODIFY", {
        oldItem: toItem(slot(true, 4), EARLIER_WRITE_TIME),
        newItem: toItem(open, EXAMPLE_WRITE_TIME),
      });
      break;
    case "REMOVE":
      record = streamRecord("REMOVE", { oldItem: toItem(open, EXAMPLE_WRITE_TIME) });
      break;
    case "BAD_IMAGE":
      record = streamRecord("INSERT", { newItem: { ...toItem(open, EXAMPLE_WRITE_TIME), spaces: -1 } });
      break;
    case "NO_NEW_IMAGE":
      record = streamRecord("INSERT", {});
      break;
  }
  const dynamodb: StreamRecord = { ...record.dynamodb, Keys: toImage(primaryKey(open.id)) };
  if (plan.hasSequence) dynamodb.SequenceNumber = sequenceNumber(index);
  else delete dynamodb.SequenceNumber;
  return { ...record, eventID: `event-${index}`, dynamodb };
}

function oracleKey(plan: RecordPlan): string {
  return `${plan.courtId}#${weekdayOfIsoDate(plan.date)}#${hourOfStartTime(plan.startTime)}`;
}

/** A decoded change as the oracle names it, from its before image rather than opensSlot. */
function describeChange(change: SlotChange): string {
  const kind: string = change.before === undefined ? "INSERT_OPEN" : change.before.isOpen ? "OPEN_OPEN" : "REOPEN";
  const id = change.after.id;
  return `${kind} ${id.courtId.value} ${id.date.toString()} ${id.startTime}`;
}

function describePlan(plan: RecordPlan): string {
  return `${plan.kind} ${plan.courtId} ${plan.date} ${plan.startTime}`;
}

const QUERY_FAILURE: Error = Object.assign(new Error("Rate of requests exceeds the allowed throughput."), {
  name: "ProvisionedThroughputExceededException",
});
const ENQUEUE_FAILURE: Error = Object.assign(new Error("The specified queue does not exist."), {
  name: "AWS.SimpleQueueService.NonExistentQueue",
});

/** Every query is journalled, then rejected, as S03's failing fakes do. Seeding through apply is unaffected. */
class FailingQuery extends InMemorySubscriptionRepository {
  override userIdsFor(key: CourtDayHour): Promise<readonly UserId[]> {
    return super.userIdsFor(key).then(() => Promise.reject(QUERY_FAILURE));
  }
}

/** The enqueue is recorded, then rejected. */
class FailingQueue extends RecordingUserNotificationQueue {
  override enqueue(userIds: readonly UserId[]): Promise<void> {
    return super.enqueue(userIds).then(() => Promise.reject(ENQUEUE_FAILURE));
  }
}

interface Expected {
  readonly openings: RecordPlan[];
  readonly decoded: RecordPlan[];
  readonly keys: Set<string>;
  readonly users: Set<string>;
  /** Whether a port rejects for this batch: a query only runs, and the enqueue only happens, when there is work. */
  readonly portFailed: boolean;
  /** Identifiers of the failed records, in stream order. */
  readonly failed: string[];
  /** `level message` of every log line, in order. */
  readonly lines: string[];
}

function expectedFor(c: BatchCase): Expected {
  const openings: RecordPlan[] = c.records.filter((plan: RecordPlan) => OPENING_KINDS.has(plan.kind));
  const decoded: RecordPlan[] = c.records.filter((plan: RecordPlan) => DECODED_KINDS.has(plan.kind));
  const undecodable: RecordPlan[] = c.records.filter((plan: RecordPlan) => UNDECODABLE_KINDS.has(plan.kind));
  const keys: Set<string> = new Set<string>(openings.map(oracleKey));
  const rowSet: Set<string> = new Set<string>(
    c.rows.flatMap((row: RowsLiteral) => row.keys.map((key: string) => `${key}|${row.userId}`)),
  );
  const users: Set<string> = new Set<string>();
  for (const row of c.rows) {
    for (const key of keys) {
      if (rowSet.has(`${key}|${row.userId}`)) users.add(row.userId);
    }
  }
  const portFailed: boolean =
    openings.length > 0 && (c.failure === "query" || (c.failure === "enqueue" && users.size > 0));
  const failed: string[] = [];
  c.records.forEach((plan: RecordPlan, index: number) => {
    if (UNDECODABLE_KINDS.has(plan.kind) || (portFailed && DECODED_KINDS.has(plan.kind))) {
      failed.push(identifierOf(plan, index));
    }
  });
  const lines: string[] = [
    ...undecodable.map(() => "error slot change undecodable"),
    ...openings.map(() => "info slot opened"),
  ];
  if (openings.length > 0) lines.push(portFailed ? "error subscribers lookup failed" : "info subscribers queued");
  return { openings, decoded, keys, users, portFailed, failed, lines };
}

describe("Feature: 06-matching-and-notification, Property 5: A stream batch queues exactly the subscribers of what opened, and reports exactly what failed", () => {
  it("R4.1–R4.9, R4.11 looks up once per opening batch, queues exactly the opened keys' subscribers, and reports exactly the failed records", async () => {
    // Each branch must come up, or the property says less than it seems.
    let fullFailures: number = 0;
    let mixedBatches: number = 0;
    let queryFailures: number = 0;
    let enqueueFailures: number = 0;
    let queuedBatches: number = 0;
    let decodedWithoutOpening: number = 0;
    let unsequencedFailures: number = 0;
    await fc.assert(
      fc.asyncProperty(batchCaseArb, async (c: BatchCase) => {
        const expected: Expected = expectedFor(c);
        const journal: string[] = [];
        const subscriptions: InMemorySubscriptionRepository =
          c.failure === "query" ? new FailingQuery({ journal }) : new InMemorySubscriptionRepository({ journal });
        const queue: RecordingUserNotificationQueue =
          c.failure === "enqueue" ? new FailingQueue({ journal }) : new RecordingUserNotificationQueue({ journal });
        // Seeded with a fresh UserId and fresh keys per call, so the use case must dedupe by value.
        for (const row of c.rows) {
          await subscriptions.apply(
            UserId.of(row.userId),
            row.keys.map((key: string) => CourtDayHour.parse(key)),
            [],
          );
        }
        journal.splice(0);
        // The real use case, wrapped so the test sees each call's changes.
        const useCase: FindSubscribersForOpenedSlots = new FindSubscribersForOpenedSlots(subscriptions, queue);
        const calls: (readonly SlotChange[])[] = [];
        const findSubscribers: Pick<FindSubscribersForOpenedSlots, "execute"> = {
          execute: (changes: readonly SlotChange[]): Promise<FindSubscribersResult> => {
            calls.push([...changes]);
            return useCase.execute(changes);
          },
        };
        const logger: RecordingLogSink = new RecordingLogSink();
        const handler: StreamHandler = createStreamHandler({ decode: decodeSlotChange, findSubscribers, logger });
        const event: DynamoDBStreamEvent = {
          Records: c.records.map((plan: RecordPlan, index: number) => streamRecordFor(plan, index)),
        };

        const run: Promise<DynamoDBBatchResponse> = handler(event, lambdaContext(CONTEXT_NAME));

        // R4.6, R4.7: exactly the undecodable records, plus every decoded one when a port failed.
        if (expected.failed.length === c.records.length) {
          // Powertools 2.38 throws instead of returning batchItemFailures when every record fails.
          await expect(run).rejects.toBeInstanceOf(FullBatchFailureError);
          fullFailures += 1;
        } else {
          await expect(run).resolves.toStrictEqual({
            batchItemFailures: expected.failed.map((itemIdentifier: string) => ({ itemIdentifier })),
          });
          if (expected.failed.length > 0) mixedBatches += 1;
        }

        // R4.1, R4.11: one call with every decoded record's change, in stream order, exactly when something opened.
        if (expected.openings.length === 0) {
          expect(calls).toEqual([]);
          expect(journal).toEqual([]);
          if (expected.decoded.length > 0) decodedWithoutOpening += 1;
        } else {
          expect(calls).toHaveLength(1);
          expect((calls[0] ?? []).map(describeChange)).toEqual(expected.decoded.map(describePlan));
        }

        // R4.2, R4.3, R4.5: one query per distinct opened key, any order, even when the queries are made to fail.
        const queried: string[] = journal
          .filter((entry: string) => entry.startsWith("userIdsFor "))
          .map((entry: string) => entry.slice("userIdsFor ".length));
        expect([...queried].sort()).toEqual([...expected.keys].sort());

        // R4.2, R4.4, R4.5: one enqueue holding each subscriber once, or none; none after a failed query.
        if (c.failure === "query" || expected.users.size === 0) {
          expect(queue.calls).toEqual([]);
        } else {
          expect(queue.calls).toHaveLength(1);
          expect((queue.calls[0] ?? []).map((userId: UserId) => userId.value).sort()).toEqual(
            [...expected.users].sort(),
          );
          if (c.failure === "none") queuedBatches += 1;
        }

        // R4.6–R4.9: the lines, their order and levels; undecodable lines come from the decode pass, before any other.
        expect(logger.entries.map((entry: LogEntry) => `${entry.level} ${entry.message}`)).toEqual(expected.lines);
        const opened: LogEntry[] = logger.withMessage("slot opened");
        expect(opened.map((line: LogEntry) => line.attributes)).toStrictEqual(
          expected.openings.map((plan: RecordPlan) => ({
            courtId: plan.courtId,
            date: plan.date,
            startTime: plan.startTime,
            spaces: 2,
            costPence: 1285,
            eventName: plan.kind === "INSERT_OPEN" ? "INSERT" : "MODIFY",
          })),
        );
        const undecodable: { plan: RecordPlan; index: number }[] = [];
        c.records.forEach((plan: RecordPlan, index: number) => {
          if (UNDECODABLE_KINDS.has(plan.kind)) undecodable.push({ plan, index });
        });
        // toStrictEqual, so an Error instance (whose own properties the Logger would copy) doesn't pass for `error`.
        expect(logger.withMessage("slot change undecodable").map((line: LogEntry) => line.attributes)).toStrictEqual(
          undecodable.map(({ plan, index }: { plan: RecordPlan; index: number }) => ({
            eventID: `event-${index}`,
            sequenceNumber: plan.hasSequence ? sequenceNumber(index) : undefined,
            error: { name: "ValidationError", message: expect.any(String) as unknown },
          })),
        );
        if (expected.openings.length > 0 && !expected.portFailed) {
          expect(logger.withMessage("subscribers queued")[0]?.attributes).toStrictEqual({
            slotsOpened: expected.openings.length,
            keysQueried: expected.keys.size,
            usersQueued: expected.users.size,
          });
        }
        if (expected.portFailed) {
          const failure: Error = c.failure === "query" ? QUERY_FAILURE : ENQUEUE_FAILURE;
          expect(logger.withMessage("subscribers lookup failed")[0]?.attributes).toStrictEqual({
            records: expected.decoded.length,
            error: { name: failure.name, message: failure.message },
          });
          if (c.failure === "query") queryFailures += 1;
          else enqueueFailures += 1;
        }
        if (expected.failed.includes("")) unsequencedFailures += 1;
      }),
      { numRuns: RUNS },
    );
    expect(fullFailures).toBeGreaterThan(0);
    expect(mixedBatches).toBeGreaterThan(0);
    expect(queryFailures).toBeGreaterThan(0);
    expect(enqueueFailures).toBeGreaterThan(0);
    expect(queuedBatches).toBeGreaterThan(0);
    expect(decodedWithoutOpening).toBeGreaterThan(0);
    expect(unsequencedFailures).toBeGreaterThan(0);
  });
});
