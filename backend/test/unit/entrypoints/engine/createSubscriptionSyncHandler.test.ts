import type {
  AttributeValue,
  Context,
  DynamoDBBatchResponse,
  DynamoDBRecord,
  DynamoDBStreamEvent,
  StreamRecord,
} from "aws-lambda";
import {
  decodePreferencesChange,
  type PreferencesChange,
} from "../../../../src/adapters/dynamodb/streams/decodePreferencesChange";
import { QueueSavedEmail } from "../../../../src/application/use-cases/QueueSavedEmail";
import { QueueWelcome } from "../../../../src/application/use-cases/QueueWelcome";
import { SyncSubscriptions } from "../../../../src/application/use-cases/SyncSubscriptions";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { UserId } from "../../../../src/domain/shared/UserId";
import { createSubscriptionSyncHandler } from "../../../../src/entrypoints/engine/createSubscriptionSyncHandler";
import { type AppliedSubscription, InMemorySubscriptionRepository } from "../../../fakes/InMemorySubscriptionRepository";
import { FixedClock } from "../../../fakes/FixedClock";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import type { NotificationKind } from "../../../../src/application/ports/UserNotificationQueue";
import { RecordingUserNotificationQueue } from "../../../fakes/RecordingUserNotificationQueue";
import { EXAMPLE_USER_ID } from "../../adapters/dynamodb/user-preferences/exampleItem";
import { loadStreamEvent, loadStreamRecord, type StreamFixture } from "../../adapters/dynamodb/streams/streamFixtures";
import { lambdaContext } from "../handlerFixtures";

type SyncHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;
type Decode = (record: DynamoDBRecord) => PreferencesChange;

const CONTEXT_NAME: string = "TennisDev-App-SubscriptionSync";

/** The fixtures' user (DATA_MODEL.md §3.1, Alice) and a second user for multi-user batches. */
const ALICE: UserId = UserId.of(EXAMPLE_USER_ID);
const BOB: UserId = UserId.of("0b6d4c1e-7a2f-4e8b-9c3d-5f1a2b3c4d5e");

/** The personal data in every fixture image, which no log line may hold (R9.4). */
const IMAGE_EMAIL: string = "alice@example.com";
const IMAGE_NAME: string = "Alice";

// The insert and modify fixtures' NewImage: highbury-tennis and tufnell-park-tennis, Sunday (0) and Saturday (6),
// 10:00–14:00, active. Written out as a loop over the image's values, so the oracle doesn't call subscriptionKeys().
const IMAGE_KEYS: readonly string[] = ((): string[] => {
  const keys: string[] = [];
  for (const court of ["highbury-tennis", "tufnell-park-tennis"]) {
    for (const day of [0, 6]) {
      for (let hour: number = 10; hour < 14; hour += 1) keys.push(`${court}#${day}#${hour}`);
    }
  }
  return keys.sort();
})();

interface Harness {
  readonly welcomeQueue: RecordingUserNotificationQueue;
  /** The same queue: welcomes land in `welcomeCalls` and saved emails in `savedCalls` (S19). */
  readonly queue: RecordingUserNotificationQueue;
  readonly journal: string[];
  readonly subscriptions: InMemorySubscriptionRepository;
  readonly logger: RecordingLogSink;
  readonly handler: SyncHandler;
}

interface SeedRows {
  readonly userId: UserId;
  readonly keys: readonly string[];
}

interface HarnessOptions {
  readonly subscriptions?: InMemorySubscriptionRepository;
  readonly logger?: RecordingLogSink;
  readonly decode?: Decode;
  readonly journal?: string[];
  /** The welcome queue the handler's QueueWelcome dependency writes to (S14). */
  readonly welcomeQueue?: RecordingUserNotificationQueue;
}

/** The instant the S14 cases run at: one minute after the insert fixture's ApproximateCreationDateTime (1798106400). */
const FIXTURE_CREATED_SECONDS: number = 1798106400;
const NOW: Date = new Date((FIXTURE_CREATED_SECONDS + 60) * 1000);
/** S14 D4: a record this old or older queues nothing. */
const FIFTEEN_MINUTES_MS: number = 900_000;

// Rows are seeded through apply, then the journal and the applies record are cleared, as SyncSubscriptions.test.ts
// does, so each case sees only the handler's own calls.
async function harness(rows: readonly SeedRows[] = [], options: HarnessOptions = {}): Promise<Harness> {
  const journal: string[] = options.journal ?? [];
  const subscriptions: InMemorySubscriptionRepository =
    options.subscriptions ?? new InMemorySubscriptionRepository({ journal });
  for (const row of rows) {
    await subscriptions.apply(row.userId, row.keys.map((key: string) => CourtDayHour.parse(key)), []);
  }
  journal.splice(0);
  subscriptions.applies.splice(0);
  const logger: RecordingLogSink = options.logger ?? new RecordingLogSink();
  const welcomeQueue: RecordingUserNotificationQueue =
    options.welcomeQueue ?? new RecordingUserNotificationQueue();
  // A variable, not an object literal in the call, so the S19 dependency type-checks before the handler declares it.
  const deps = {
    decode: options.decode ?? decodePreferencesChange,
    syncSubscriptions: new SyncSubscriptions(subscriptions),
    logger,
    queueWelcome: new QueueWelcome(welcomeQueue),
    queueSaved: new QueueSavedEmail(welcomeQueue),
    clock: new FixedClock(NOW),
  };
  const handler: SyncHandler = createSubscriptionSyncHandler(deps);
  return { journal, subscriptions, logger, handler, welcomeQueue, queue: welcomeQueue };
}

/** The fixture's INSERT record, `ageMs` old at NOW, or with no creation time when `ageMs` is undefined. */
function insertRecordAged(ageMs: number | undefined): DynamoDBRecord {
  const record: DynamoDBRecord = loadStreamRecord("preferences-insert");
  const stream: StreamRecord = record.dynamodb ?? {};
  if (ageMs === undefined) delete stream.ApproximateCreationDateTime;
  else stream.ApproximateCreationDateTime = (NOW.getTime() - ageMs) / 1000;
  return record;
}

/** The INSERT fixture with its NewImage paused. */
function inactiveInsert(): DynamoDBRecord {
  const record: DynamoDBRecord = insertRecordAged(60_000);
  const newImage: Record<string, AttributeValue> | undefined = record.dynamodb?.NewImage;
  if (newImage === undefined) throw new Error("preferences-insert has no NewImage");
  newImage["active"] = { BOOL: false };
  return record;
}

function welcomeUsers(queue: RecordingUserNotificationQueue): string[] {
  return queue.welcomeCalls.map((userId: UserId) => userId.value);
}

function strings(keys: readonly CourtDayHour[]): string[] {
  return keys.map((key: CourtDayHour) => key.toString()).sort();
}

/** A user's stored keys, sorted, since keysFor returns them in any order. */
async function storedKeys(subscriptions: InMemorySubscriptionRepository, userId: UserId): Promise<string[]> {
  return strings(await subscriptions.keysFor(userId));
}

/** The applied lists as sorted strings; the plan's order isn't the handler's concern. */
function appliedLists(
  subscriptions: InMemorySubscriptionRepository,
): { userId: string; add: string[]; remove: string[] }[] {
  return subscriptions.applies.map((applied: AppliedSubscription) => ({
    userId: applied.userId.value,
    add: strings(applied.add),
    remove: strings(applied.remove),
  }));
}

/** The fixture's record rewritten for another user, sequence number and event ID, so a batch can hold several. */
function recordFor(name: StreamFixture, userId: UserId, sequenceNumber: string, eventID: string): DynamoDBRecord {
  const record: DynamoDBRecord = loadStreamRecord(name);
  const userKey: AttributeValue = { S: userId.value };
  const stream: StreamRecord = record.dynamodb ?? {};
  stream.Keys = { userId: userKey };
  if (stream.NewImage !== undefined) stream.NewImage["userId"] = userKey;
  if (stream.OldImage !== undefined) stream.OldImage["userId"] = userKey;
  stream.SequenceNumber = sequenceNumber;
  return { ...record, eventID, dynamodb: stream };
}

/** The MODIFY fixture with its NewImage paused: the user switched notifications off (R11.2). */
function pausedModify(): DynamoDBRecord {
  const record: DynamoDBRecord = loadStreamRecord("preferences-modify");
  const newImage: Record<string, AttributeValue> | undefined = record.dynamodb?.NewImage;
  if (newImage === undefined) throw new Error("preferences-modify has no NewImage");
  newImage["active"] = { BOOL: false };
  return record;
}

function batchOf(...records: DynamoDBRecord[]): DynamoDBStreamEvent {
  return { Records: records };
}

function loggedError(entry: LogEntry | undefined): { name: unknown; message: unknown } {
  const error: unknown = entry?.attributes["error"];
  if (typeof error !== "object" || error === null) return { name: undefined, message: undefined };
  const { name, message } = error as { name?: unknown; message?: unknown };
  return { name, message };
}

/** Every recorded line as JSON, with errors written out (JSON.stringify drops an Error's own fields). */
function logText(logger: RecordingLogSink): string {
  return JSON.stringify(logger.entries, (_key: string, value: unknown) =>
    value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value,
  );
}

// Lets every queued promise callback run, so anything the handler would start next has started.
function settle(): Promise<void> {
  return new Promise<void>((resolve: () => void) => setImmediate(resolve));
}

describe("R11.1 createSubscriptionSyncHandler syncs an INSERT or MODIFY record to its NewImage's keys", () => {
  it("preferences-insert.json on a user with no rows adds every key of the image", async () => {
    const { journal, subscriptions, handler } = await harness();

    const response: DynamoDBBatchResponse = await handler(
      loadStreamEvent("preferences-insert"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(journal).toEqual([`keysFor ${ALICE.value}`, `apply ${ALICE.value}`]);
    expect(appliedLists(subscriptions)).toEqual([{ userId: ALICE.value, add: [...IMAGE_KEYS], remove: [] }]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([...IMAGE_KEYS]);
  });

  it("preferences-modify.json replaces the user's rows with the image's keys and leaves other users' rows", async () => {
    // One key the image keeps, two it drops; Bob holds a key Alice drops, so the sync must read only Alice's rows.
    const { subscriptions, handler } = await harness([
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#0#9", "highbury-tennis#3#18"] },
      { userId: BOB, keys: ["highbury-tennis#0#9"] },
    ]);

    const response: DynamoDBBatchResponse = await handler(
      loadStreamEvent("preferences-modify"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(appliedLists(subscriptions)).toEqual([
      {
        userId: ALICE.value,
        add: IMAGE_KEYS.filter((key: string) => key !== "highbury-tennis#0#10"),
        remove: ["highbury-tennis#0#9", "highbury-tennis#3#18"],
      },
    ]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([...IMAGE_KEYS]);
    expect(await storedKeys(subscriptions, BOB)).toEqual(["highbury-tennis#0#9"]);
  });
});

describe("R11.2 createSubscriptionSyncHandler removes every row for a MODIFY to paused", () => {
  it("a MODIFY whose NewImage has active false removes all of the user's rows", async () => {
    const { subscriptions, handler } = await harness([
      { userId: ALICE, keys: IMAGE_KEYS },
      { userId: BOB, keys: ["highbury-tennis#0#10"] },
    ]);

    const response: DynamoDBBatchResponse = await handler(batchOf(pausedModify()), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(appliedLists(subscriptions)).toEqual([{ userId: ALICE.value, add: [], remove: [...IMAGE_KEYS] }]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([]);
    expect(await storedKeys(subscriptions, BOB)).toEqual(["highbury-tennis#0#10"]);
  });
});

describe("R11.3 createSubscriptionSyncHandler removes every row for a REMOVE", () => {
  it("preferences-remove.json removes all of the user's rows", async () => {
    const { subscriptions, handler } = await harness([
      { userId: ALICE, keys: IMAGE_KEYS },
      { userId: BOB, keys: ["highbury-tennis#0#10"] },
    ]);

    const response: DynamoDBBatchResponse = await handler(
      loadStreamEvent("preferences-remove"),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(appliedLists(subscriptions)).toEqual([{ userId: ALICE.value, add: [], remove: [...IMAGE_KEYS] }]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([]);
    expect(await storedKeys(subscriptions, BOB)).toEqual(["highbury-tennis#0#10"]);
  });
});

describe("R11.4 createSubscriptionSyncHandler makes no apply call when the rows already match", () => {
  it.each<[string, () => DynamoDBStreamEvent, readonly string[]]>([
    ["an INSERT", () => loadStreamEvent("preferences-insert"), IMAGE_KEYS],
    ["a MODIFY", () => loadStreamEvent("preferences-modify"), IMAGE_KEYS],
    ["a REMOVE with no rows", () => loadStreamEvent("preferences-remove"), []],
  ])("%s whose rows already match: only keysFor, no apply", async (_label, event, rows) => {
    const { journal, subscriptions, handler } = await harness([{ userId: ALICE, keys: rows }]);

    const response: DynamoDBBatchResponse = await handler(event(), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(journal).toEqual([`keysFor ${ALICE.value}`]);
    expect(subscriptions.applies).toEqual([]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([...rows]);
  });
});

describe("R11.5 createSubscriptionSyncHandler processes a batch's records one after another", () => {
  /** keysFor stays pending until the test releases it, so a test can see when each record's sync starts. */
  class HeldKeysFor extends InMemorySubscriptionRepository {
    readonly calls: string[] = [];
    private readonly pending: (() => void)[] = [];

    override keysFor(userId: UserId): Promise<readonly CourtDayHour[]> {
      this.calls.push(userId.value);
      return new Promise<readonly CourtDayHour[]>((resolve: (keys: Promise<readonly CourtDayHour[]>) => void) => {
        this.pending.push(() => resolve(super.keysFor(userId)));
      });
    }

    releaseOldest(): void {
      const next: (() => void) | undefined = this.pending.shift();
      if (next === undefined) throw new Error("no keysFor is pending");
      next();
    }
  }

  it("doesn't decode or sync the second record before the first record's keysFor resolves", async () => {
    const subscriptions: HeldKeysFor = new HeldKeysFor();
    const decoded: string[] = [];
    const decode: Decode = (record: DynamoDBRecord): PreferencesChange => {
      decoded.push(String(record.dynamodb?.SequenceNumber));
      return decodePreferencesChange(record);
    };
    const { handler } = await harness([], { subscriptions, decode });
    const first: DynamoDBRecord = recordFor("preferences-insert", ALICE, "300000000000000000001", "first");
    const second: DynamoDBRecord = recordFor("preferences-insert", BOB, "300000000000000000002", "second");

    const run: Promise<DynamoDBBatchResponse> = handler(batchOf(first, second), lambdaContext(CONTEXT_NAME));
    await settle();
    expect(subscriptions.calls).toEqual([ALICE.value]);
    expect(decoded).toEqual(["300000000000000000001"]);

    subscriptions.releaseOldest();
    await settle();
    expect(subscriptions.calls).toEqual([ALICE.value, BOB.value]);
    expect(decoded).toEqual(["300000000000000000001", "300000000000000000002"]);
    // In stream order: Alice's rows were written before Bob's sync started.
    expect(subscriptions.applies.map((applied: AppliedSubscription) => applied.userId.value)).toEqual([ALICE.value]);

    subscriptions.releaseOldest();
    await expect(run).resolves.toStrictEqual({ batchItemFailures: [] });
    expect(subscriptions.applies.map((applied: AppliedSubscription) => applied.userId.value)).toEqual([
      ALICE.value,
      BOB.value,
    ]);
  });
});

describe("R11.6 createSubscriptionSyncHandler reports a failed record and still processes the rest", () => {
  const FIRST: DynamoDBRecord = recordFor("preferences-insert", ALICE, "400000000000000000001", "first-event");
  const THIRD: DynamoDBRecord = recordFor("preferences-insert", BOB, "400000000000000000003", "third-event");

  // A record that decodePreferencesChange rejects but that still carries a SequenceNumber: a dynamodb section with
  // no Keys and no images. Powertools reports a DynamoDB record by dynamodb.SequenceNumber.
  const UNDECODABLE: DynamoDBRecord = {
    ...loadStreamRecord("preferences-modify"),
    eventID: "second-event",
    dynamodb: { SequenceNumber: "400000000000000000002", SizeBytes: 1, StreamViewType: "NEW_AND_OLD_IMAGES" },
  };

  it("an undecodable second record: only its SequenceNumber is reported, and the first and third are synced", async () => {
    const { subscriptions, logger, handler } = await harness();

    const response: DynamoDBBatchResponse = await handler(
      batchOf(FIRST, UNDECODABLE, THIRD),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "400000000000000000002" }] });
    expect(await storedKeys(subscriptions, ALICE)).toEqual([...IMAGE_KEYS]);
    expect(await storedKeys(subscriptions, BOB)).toEqual([...IMAGE_KEYS]);
    expect(
      logger.withMessage("subscriptions synced").map((line: LogEntry) => line.attributes["userId"]),
    ).toEqual([ALICE.value, BOB.value]);
  });

  it("logs `subscription sync failed` at error level with the eventID, sequenceNumber and error", async () => {
    const { logger, handler } = await harness();

    await handler(batchOf(FIRST, UNDECODABLE, THIRD), lambdaContext(CONTEXT_NAME));

    const lines: LogEntry[] = logger.withMessage("subscription sync failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("error");
    expect(lines[0]?.attributes).toMatchObject({ eventID: "second-event", sequenceNumber: "400000000000000000002" });
    const error: { name: unknown; message: unknown } = loggedError(lines[0]);
    expect(error.name).toBe("ValidationError");
    expect(typeof error.message).toBe("string");
    expect(error.message).not.toBe("");
  });

  // A record with no dynamodb section at all has no SequenceNumber, so Powertools reports it with an empty
  // itemIdentifier, which Lambda treats as a failure of the whole batch (it retries from the start, bisecting). The
  // record still fails alone inside this invocation, and the third record is still synced.
  it("a second record with no dynamodb section is reported with an empty identifier, and the third is synced", async () => {
    const { subscriptions, logger, handler } = await harness();
    const noSection: DynamoDBRecord = { ...loadStreamRecord("preferences-modify"), eventID: "no-section-event" };
    delete noSection.dynamodb;

    const response: DynamoDBBatchResponse = await handler(
      batchOf(FIRST, noSection, THIRD),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "" }] });
    expect(await storedKeys(subscriptions, BOB)).toEqual([...IMAGE_KEYS]);
    const lines: LogEntry[] = logger.withMessage("subscription sync failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.attributes["eventID"]).toBe("no-section-event");
    expect(loggedError(lines[0]).name).toBe("ValidationError");
  });

  // Not only decoding: an error from the use case (here keysFor, as a DynamoDB throttle would give) fails that
  // record alone, with the error's own name and message in the log.
  it("a sync that rejects for one record reports only that record and logs its error", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    failure.name = "ProvisionedThroughputExceededException";
    class FailingForBob extends InMemorySubscriptionRepository {
      override keysFor(userId: UserId): Promise<readonly CourtDayHour[]> {
        return userId.equals(BOB) ? Promise.reject(failure) : super.keysFor(userId);
      }
    }
    const subscriptions: FailingForBob = new FailingForBob();
    const { logger, handler } = await harness([], { subscriptions });
    const second: DynamoDBRecord = recordFor("preferences-insert", BOB, "400000000000000000002", "bob-event");
    const third: DynamoDBRecord = recordFor("preferences-remove", ALICE, "400000000000000000003", "third-event");

    const response: DynamoDBBatchResponse = await handler(batchOf(FIRST, second, third), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "400000000000000000002" }] });
    const lines: LogEntry[] = logger.withMessage("subscription sync failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.attributes).toMatchObject({ eventID: "bob-event", sequenceNumber: "400000000000000000002" });
    expect(loggedError(lines[0])).toStrictEqual({
      name: "ProvisionedThroughputExceededException",
      message: "DynamoDB throttled",
    });
    // The third record (Alice's REMOVE) ran after the failure and cleared what the first added.
    expect(await storedKeys(subscriptions, ALICE)).toEqual([]);
    expect(logger.withMessage("subscriptions synced")).toHaveLength(2);
  });

  // The batch processor keeps state between records; a warm container must not carry one invocation's failures into
  // the next invocation's response.
  it("a later invocation on the same handler reports only its own failures", async () => {
    const { handler } = await harness();

    await handler(batchOf(FIRST, UNDECODABLE), lambdaContext(CONTEXT_NAME));
    const second: DynamoDBBatchResponse = await handler(batchOf(THIRD), lambdaContext(CONTEXT_NAME));

    expect(second).toStrictEqual({ batchItemFailures: [] });
  });
});

describe("R11.7, R9.4 createSubscriptionSyncHandler logs `subscriptions synced` without personal data", () => {
  it.each<[string, () => DynamoDBStreamEvent, readonly string[], Record<string, unknown>]>([
    ["INSERT", () => loadStreamEvent("preferences-insert"), [], { added: 16, removed: 0 }],
    [
      "MODIFY",
      () => loadStreamEvent("preferences-modify"),
      ["highbury-tennis#0#10", "highbury-tennis#3#18"],
      { added: 15, removed: 1 },
    ],
    ["REMOVE", () => loadStreamEvent("preferences-remove"), IMAGE_KEYS, { added: 0, removed: 16 }],
  ])("%s: one info line with exactly userId, eventName, added and removed", async (eventName, event, rows, counts) => {
    const { logger, handler } = await harness([{ userId: ALICE, keys: rows }]);

    await handler(event(), lambdaContext(CONTEXT_NAME));

    const lines: LogEntry[] = logger.withMessage("subscriptions synced");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toEqual({ userId: ALICE.value, eventName, ...counts });
    // S14 R1.1 adds a `welcome queued` line after an INSERT's sync line; this case is about the sync line alone.
    expect(logger.entries.filter((line: LogEntry) => line.message !== "welcome queued")).toHaveLength(1);
  });

  it("no log line holds the images' email or name, whether a record succeeds or fails", async () => {
    const { logger, handler } = await harness();
    const broken: DynamoDBRecord = recordFor("preferences-modify", ALICE, "500000000000000000002", "broken-event");
    // The NewImage still carries the email and name, but its courts can't be read, so decoding fails.
    const newImage: Record<string, AttributeValue> | undefined = broken.dynamodb?.NewImage;
    if (newImage === undefined) throw new Error("preferences-modify has no NewImage");
    newImage["courts"] = { S: "not-a-list" };

    await handler(
      batchOf(loadStreamRecord("preferences-insert"), broken, pausedModify(), loadStreamRecord("preferences-remove")),
      lambdaContext(CONTEXT_NAME),
    );

    expect(logger.withMessage("subscription sync failed")).toHaveLength(1);
    expect(logger.withMessage("subscriptions synced")).toHaveLength(3);
    const text: string = logText(logger);
    expect(text).not.toContain(IMAGE_EMAIL);
    expect(text).not.toContain(IMAGE_NAME);
  });
});

describe("R11 createSubscriptionSyncHandler adds the Lambda context first", () => {
  /** Writes addContext into the repository's journal, so the order of the two can be checked. */
  class JournalingLogSink extends RecordingLogSink {
    constructor(private readonly journal: string[]) {
      super();
    }

    override addContext(context: Parameters<RecordingLogSink["addContext"]>[0]): void {
      this.journal.push("addContext");
      super.addContext(context);
    }
  }

  it("adds the invocation's context once, before any repository call or log line", async () => {
    const journal: string[] = [];
    const logger: JournalingLogSink = new JournalingLogSink(journal);
    const { handler } = await harness([], { journal, logger });
    const context: Context = lambdaContext(CONTEXT_NAME);

    await handler(loadStreamEvent("preferences-insert"), context);

    expect(journal).toEqual(["addContext", `keysFor ${ALICE.value}`, `apply ${ALICE.value}`]);
    expect(logger.contexts).toHaveLength(1);
    expect(logger.contexts[0]).toBe(context);
  });
});

describe("S14 R1.1 a fresh first save queues one welcome", () => {
  it("an active INSERT under 15 minutes old queues once for its user and logs `welcome queued` with the userId", async () => {
    const { welcomeQueue, logger, handler } = await harness();

    const response: DynamoDBBatchResponse = await handler(
      batchOf(insertRecordAged(60_000)),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(welcomeUsers(welcomeQueue)).toEqual([ALICE.value]);
    expect(welcomeQueue.calls).toEqual([]);
    const lines: LogEntry[] = logger.withMessage("welcome queued");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toEqual({ userId: ALICE.value });
  });

  it("a record one second under 15 minutes old still queues", async () => {
    const { welcomeQueue, handler } = await harness();

    await handler(batchOf(insertRecordAged(FIFTEEN_MINUTES_MS - 1000)), lambdaContext(CONTEXT_NAME));

    expect(welcomeUsers(welcomeQueue)).toEqual([ALICE.value]);
  });
});

// S19 R5.3: the MODIFY row moved to the S19 R1.1 and R1.3 cases below, where a MODIFY can queue a saved email.
describe("S14 R1.2 a REMOVE queues no welcome", () => {
  it.each<[string, () => DynamoDBRecord]>([
    ["REMOVE", () => loadStreamRecord("preferences-remove")],
  ])("%s: no welcome and no `welcome queued` line", async (_label, record) => {
    const { welcomeQueue, logger, handler } = await harness([{ userId: ALICE, keys: ["highbury-tennis#3#18"] }]);

    const response: DynamoDBBatchResponse = await handler(batchOf(record()), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(welcomeQueue.welcomeCalls).toEqual([]);
    expect(logger.withMessage("welcome queued")).toEqual([]);
  });
});

describe("S14 R1.3 an INSERT with alerts off queues nothing", () => {
  it("active false: rows are synced (none added) and no welcome is queued", async () => {
    const { welcomeQueue, logger, handler } = await harness();

    const response: DynamoDBBatchResponse = await handler(batchOf(inactiveInsert()), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(logger.withMessage("subscriptions synced")).toHaveLength(1);
    expect(welcomeQueue.welcomeCalls).toEqual([]);
    expect(logger.withMessage("welcome queued")).toEqual([]);
  });
});

describe("S14 R1.4 a stale INSERT queues nothing", () => {
  it.each<[string, number | undefined]>([
    ["exactly 15 minutes old", FIFTEEN_MINUTES_MS],
    ["15 minutes and one second old", FIFTEEN_MINUTES_MS + 1000],
    ["a day old", 86_400_000],
    ["without ApproximateCreationDateTime", undefined],
  ])("an INSERT %s: synced, nothing queued", async (_label, ageMs) => {
    const { welcomeQueue, logger, handler } = await harness();

    const response: DynamoDBBatchResponse = await handler(
      batchOf(insertRecordAged(ageMs)),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(logger.withMessage("subscriptions synced")).toHaveLength(1);
    expect(welcomeQueue.welcomeCalls).toEqual([]);
    expect(logger.withMessage("welcome queued")).toEqual([]);
  });
});

describe("S14 R1.5 a decode or sync failure queues nothing", () => {
  const FRESH_BOB: DynamoDBRecord = ((): DynamoDBRecord => {
    const record: DynamoDBRecord = recordFor("preferences-insert", BOB, "600000000000000000003", "bob-event");
    (record.dynamodb ?? {}).ApproximateCreationDateTime = (NOW.getTime() - 60_000) / 1000;
    return record;
  })();

  it("an undecodable fresh INSERT queues nothing and is a batch item failure; the next record still queues", async () => {
    const { welcomeQueue, handler } = await harness();
    // A fresh INSERT whose courts can't be read, so decoding fails.
    const broken: DynamoDBRecord = recordFor("preferences-insert", ALICE, "600000000000000000001", "alice-event");
    (broken.dynamodb ?? {}).ApproximateCreationDateTime = (NOW.getTime() - 60_000) / 1000;
    const newImage: Record<string, AttributeValue> | undefined = broken.dynamodb?.NewImage;
    if (newImage === undefined) throw new Error("preferences-insert has no NewImage");
    newImage["courts"] = { S: "not-a-list" };

    const response: DynamoDBBatchResponse = await handler(batchOf(broken, FRESH_BOB), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "600000000000000000001" }] });
    expect(welcomeUsers(welcomeQueue)).toEqual([BOB.value]);
  });

  it("a sync that rejects queues nothing for that record and reports it; the next record still queues", async () => {
    class FailingForAlice extends InMemorySubscriptionRepository {
      override keysFor(userId: UserId): Promise<readonly CourtDayHour[]> {
        return userId.equals(ALICE) ? Promise.reject(new Error("DynamoDB throttled")) : super.keysFor(userId);
      }
    }
    const { welcomeQueue, logger, handler } = await harness([], { subscriptions: new FailingForAlice() });
    const alice: DynamoDBRecord = recordFor("preferences-insert", ALICE, "600000000000000000001", "alice-event");
    (alice.dynamodb ?? {}).ApproximateCreationDateTime = (NOW.getTime() - 60_000) / 1000;

    const response: DynamoDBBatchResponse = await handler(batchOf(alice, FRESH_BOB), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "600000000000000000001" }] });
    expect(welcomeUsers(welcomeQueue)).toEqual([BOB.value]);
    expect(logger.withMessage("welcome queued").map((line: LogEntry) => line.attributes["userId"])).toEqual([
      BOB.value,
    ]);
  });
});

describe("S14 R1.6 an enqueue failure is logged and isn't a batch item failure", () => {
  class RejectingWelcomeQueue extends RecordingUserNotificationQueue {
    override enqueueKind(): Promise<void> {
      const failure: Error = new Error("Rate exceeded");
      failure.name = "ThrottlingException";
      return Promise.reject(failure);
    }
  }

  it("logs `welcome not queued` at warn with userId and the error's name and message, and reports no failure", async () => {
    const { logger, subscriptions, handler } = await harness([], { welcomeQueue: new RejectingWelcomeQueue() });

    const response: DynamoDBBatchResponse = await handler(
      batchOf(insertRecordAged(60_000)),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(await storedKeys(subscriptions, ALICE)).toEqual([...IMAGE_KEYS]);
    expect(logger.withMessage("subscriptions synced")).toHaveLength(1);
    expect(logger.withMessage("welcome queued")).toEqual([]);
    expect(logger.withMessage("subscription sync failed")).toEqual([]);
    const lines: LogEntry[] = logger.withMessage("welcome not queued");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes["userId"]).toBe(ALICE.value);
    expect(loggedError(lines[0])).toStrictEqual({ name: "ThrottlingException", message: "Rate exceeded" });
  });
});

describe("S14 R1.7 the welcome is queued after the unchanged `subscriptions synced` line", () => {
  /** Writes each info line's message into a shared order list. */
  class OrderedLogSink extends RecordingLogSink {
    constructor(private readonly order: string[]) {
      super();
    }

    override info(...args: Parameters<RecordingLogSink["info"]>): void {
      const [input] = args;
      this.order.push(`log ${typeof input === "string" ? input : String(input.message)}`);
      super.info(...args);
    }
  }

  it("orders the sync line, then the enqueue call, then `welcome queued`; the sync line keeps its attributes", async () => {
    const order: string[] = [];
    const logger: OrderedLogSink = new OrderedLogSink(order);
    const welcomeQueue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue({ journal: order });
    const { handler } = await harness([], { logger, welcomeQueue });

    await handler(batchOf(insertRecordAged(60_000)), lambdaContext(CONTEXT_NAME));

    expect(order).toEqual([
      "log subscriptions synced",
      `enqueue welcome ${ALICE.value}`,
      "log welcome queued",
    ]);
    expect(logger.withMessage("subscriptions synced")[0]?.attributes).toEqual({
      userId: ALICE.value,
      eventName: "INSERT",
      added: 16,
      removed: 0,
    });
  });
});

describe("S14 R1.8 no log line holds the email or name", () => {
  it("the queued, not-queued and sync lines carry neither the image's email nor its name", async () => {
    class RejectingWelcomeQueue extends RecordingUserNotificationQueue {
      override enqueueKind(userId: UserId): Promise<void> {
        return userId.equals(BOB) ? Promise.reject(new Error("Rate exceeded")) : Promise.resolve();
      }
    }
    const { logger, handler } = await harness([], { welcomeQueue: new RejectingWelcomeQueue() });
    const alice: DynamoDBRecord = insertRecordAged(60_000);
    const bob: DynamoDBRecord = recordFor("preferences-insert", BOB, "700000000000000000002", "bob-event");
    (bob.dynamodb ?? {}).ApproximateCreationDateTime = (NOW.getTime() - 60_000) / 1000;

    await handler(batchOf(alice, bob), lambdaContext(CONTEXT_NAME));

    expect(logger.withMessage("welcome queued")).toHaveLength(1);
    expect(logger.withMessage("welcome not queued")).toHaveLength(1);
    const text: string = logText(logger);
    expect(text).not.toContain(IMAGE_EMAIL);
    expect(text).not.toContain(IMAGE_NAME);
  });
});

// S19. The MODIFY fixture's NewImage is active with two courts, and its OldImage is paused with one, so each case below
// rewrites the OldImage (or the NewImage) to say what it is about. The fixture's own creation time is in the future of
// NOW, so every case sets the age.

/** The MODIFY fixture, `ageMs` old at NOW (or with no creation time when undefined), its images rewritten by `edit`. */
function modifyRecord(
  ageMs: number | undefined,
  edit: (images: { readonly newImage: Record<string, AttributeValue>; oldImage: Record<string, AttributeValue> | undefined }) => void = () => undefined,
): DynamoDBRecord {
  const record: DynamoDBRecord = loadStreamRecord("preferences-modify");
  const stream: StreamRecord = record.dynamodb ?? {};
  if (ageMs === undefined) delete stream.ApproximateCreationDateTime;
  else stream.ApproximateCreationDateTime = (NOW.getTime() - ageMs) / 1000;
  const newImage: Record<string, AttributeValue> | undefined = stream.NewImage;
  if (newImage === undefined) throw new Error("preferences-modify has no NewImage");
  const images: { newImage: Record<string, AttributeValue>; oldImage: Record<string, AttributeValue> | undefined } = {
    newImage,
    oldImage: stream.OldImage,
  };
  edit(images);
  if (images.oldImage === undefined) delete stream.OldImage;
  else stream.OldImage = images.oldImage;
  return record;
}

/** An OldImage that is the NewImage as it was saved earlier: the same choices, an older updatedAt. */
function sameChoicesOld(newImage: Record<string, AttributeValue>): Record<string, AttributeValue> {
  return { ...newImage, updatedAt: { S: "2026-12-24T10:00:00.000Z" } };
}

/** A MODIFY that changed the choices: the user was watching one court and now watches two, with alerts on before and after. */
function changedModify(ageMs: number | undefined = 60_000): DynamoDBRecord {
  return changedModifyAged(ageMs);
}

/** As changedModify, but an explicit undefined stays undefined (no creation time); a default parameter would replace it. */
function changedModifyAged(ageMs: number | undefined): DynamoDBRecord {
  return modifyRecord(ageMs, (images) => {
    images.oldImage = { ...sameChoicesOld(images.newImage), courts: { L: [{ S: "highbury-tennis" }] } };
  });
}

function savedUsers(queue: RecordingUserNotificationQueue): string[] {
  return queue.savedCalls.map((userId: UserId) => userId.value);
}

describe("S19 R1.1 a MODIFY with changed choices and alerts on queues one saved email", () => {
  it("a changed court list queues once for its user, and queues no welcome and no alert", async () => {
    const { queue, handler } = await harness();

    const response: DynamoDBBatchResponse = await handler(batchOf(changedModify()), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(savedUsers(queue)).toEqual([ALICE.value]);
    expect(welcomeUsers(queue)).toEqual([]);
    expect(queue.calls).toEqual([]);
  });

  it("a resume (active false to true with the same choices) queues one saved email", async () => {
    const { queue, handler } = await harness();
    const resume: DynamoDBRecord = modifyRecord(60_000, (images) => {
      images.oldImage = { ...sameChoicesOld(images.newImage), active: { BOOL: false } };
    });

    await handler(batchOf(resume), lambdaContext(CONTEXT_NAME));

    expect(savedUsers(queue)).toEqual([ALICE.value]);
  });

  it("a changed window queues one saved email", async () => {
    const { queue, handler } = await harness();
    const moved: DynamoDBRecord = modifyRecord(60_000, (images) => {
      images.oldImage = {
        ...sameChoicesOld(images.newImage),
        dayTimeWindows: {
          L: [
            { M: { day: { N: "0" }, hourStart: { N: "10" }, hourEnd: { N: "14" } } },
            { M: { day: { N: "6" }, hourStart: { N: "10" }, hourEnd: { N: "12" } } },
          ],
        },
      };
    });

    await handler(batchOf(moved), lambdaContext(CONTEXT_NAME));

    expect(savedUsers(queue)).toEqual([ALICE.value]);
  });

  it("a record one second under 15 minutes old still queues", async () => {
    const { queue, handler } = await harness();

    await handler(batchOf(changedModify(FIFTEEN_MINUTES_MS - 1000)), lambdaContext(CONTEXT_NAME));

    expect(savedUsers(queue)).toEqual([ALICE.value]);
  });

  it("the sync still runs first: rows are synced and the `subscriptions synced` line is queued before the enqueue", async () => {
    const order: string[] = [];
    const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue({ journal: order });
    class OrderedLogSink extends RecordingLogSink {
      override info(...args: Parameters<RecordingLogSink["info"]>): void {
        const [input] = args;
        order.push(`log ${typeof input === "string" ? input : String(input.message)}`);
        super.info(...args);
      }
    }
    const { handler, subscriptions } = await harness([], { logger: new OrderedLogSink(), welcomeQueue: queue });

    await handler(batchOf(changedModify()), lambdaContext(CONTEXT_NAME));

    expect(order.slice(0, 2)).toEqual(["log subscriptions synced", `enqueue saved ${ALICE.value}`]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([...IMAGE_KEYS]);
  });
});

describe("S19 R1.2 an INSERT queues the welcome and no saved email", () => {
  it("an active INSERT under 15 minutes old queues one welcome and no saved email", async () => {
    const { queue, handler } = await harness();

    await handler(batchOf(insertRecordAged(60_000)), lambdaContext(CONTEXT_NAME));

    expect(welcomeUsers(queue)).toEqual([ALICE.value]);
    expect(savedUsers(queue)).toEqual([]);
  });
});

describe("S19 R1.3, R1.6 a record that isn't a changed, fresh, active MODIFY queues no saved email", () => {
  const cases: [string, () => DynamoDBRecord][] = [
    [
      "a MODIFY with the same choices",
      () => modifyRecord(60_000, (images) => void (images.oldImage = sameChoicesOld(images.newImage))),
    ],
    [
      "a MODIFY whose courts are the same set in another order",
      () =>
        modifyRecord(
          60_000,
          (images) =>
            void (images.oldImage = {
              ...sameChoicesOld(images.newImage),
              courts: { L: [{ S: "tufnell-park-tennis" }, { S: "highbury-tennis" }] },
            }),
        ),
    ],
    [
      "a MODIFY that changes only the email and name (R1.6)",
      () =>
        modifyRecord(
          60_000,
          (images) =>
            void (images.oldImage = {
              ...sameChoicesOld(images.newImage),
              email: { S: "old-address@example.com" },
              name: { S: "Old Name" },
            }),
        ),
    ],
    [
      "a MODIFY that pauses alerts (NewImage active false)",
      () =>
        modifyRecord(60_000, (images) => {
          images.oldImage = sameChoicesOld(images.newImage);
          images.newImage["active"] = { BOOL: false };
        }),
    ],
    [
      "a MODIFY with no OldImage",
      () => modifyRecord(60_000, (images) => void (images.oldImage = undefined)),
    ],
    [
      "a MODIFY whose OldImage can't be read",
      () =>
        modifyRecord(
          60_000,
          (images) => void (images.oldImage = { ...sameChoicesOld(images.newImage), courts: { S: "not-a-list" } }),
        ),
    ],
    ["a changed MODIFY exactly 15 minutes old", () => changedModify(FIFTEEN_MINUTES_MS)],
    ["a changed MODIFY 15 minutes and one second old", () => changedModify(FIFTEEN_MINUTES_MS + 1000)],
    ["a changed MODIFY a day old", () => changedModify(86_400_000)],
    ["a changed MODIFY without ApproximateCreationDateTime", () => changedModifyAged(undefined)],
    ["a REMOVE", () => loadStreamRecord("preferences-remove")],
  ];

  it.each(cases)("%s: synced, nothing queued, no batch failure", async (_label, record) => {
    const { queue, logger, handler } = await harness([{ userId: ALICE, keys: ["highbury-tennis#3#18"] }]);

    const response: DynamoDBBatchResponse = await handler(batchOf(record()), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(logger.withMessage("subscriptions synced")).toHaveLength(1);
    expect(savedUsers(queue)).toEqual([]);
    expect(queue.calls).toEqual([]);
    expect(logger.withMessage("saved email not queued")).toEqual([]);
  });

  it("an undecodable NewImage on a fresh MODIFY queues nothing and is a batch item failure; the next record still queues", async () => {
    const { queue, handler } = await harness();
    const broken: DynamoDBRecord = changedModify();
    (broken.dynamodb ?? {}).SequenceNumber = "800000000000000000001";
    const newImage: Record<string, AttributeValue> | undefined = broken.dynamodb?.NewImage;
    if (newImage === undefined) throw new Error("preferences-modify has no NewImage");
    newImage["courts"] = { S: "not-a-list" };
    const next: DynamoDBRecord = recordFor("preferences-modify", BOB, "800000000000000000002", "bob-event");
    const nextStream: StreamRecord = next.dynamodb ?? {};
    nextStream.ApproximateCreationDateTime = (NOW.getTime() - 60_000) / 1000;
    nextStream.OldImage = { ...sameChoicesOld(nextStream.NewImage ?? {}), courts: { L: [{ S: "highbury-tennis" }] } };

    const response: DynamoDBBatchResponse = await handler(batchOf(broken, next), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "800000000000000000001" }] });
    expect(savedUsers(queue)).toEqual([BOB.value]);
  });

  it("a sync that rejects queues nothing for that record and reports it", async () => {
    class FailingForAlice extends InMemorySubscriptionRepository {
      override keysFor(userId: UserId): Promise<readonly CourtDayHour[]> {
        return userId.equals(ALICE) ? Promise.reject(new Error("DynamoDB throttled")) : super.keysFor(userId);
      }
    }
    const { queue, handler } = await harness([], { subscriptions: new FailingForAlice() });
    const changed: DynamoDBRecord = changedModify();
    (changed.dynamodb ?? {}).SequenceNumber = "800000000000000000003";
    // A second, healthy record so the batch isn't a full failure, which Powertools throws instead of reporting.
    const healthy: DynamoDBRecord = recordFor("preferences-remove", BOB, "800000000000000000004", "bob-remove");

    const response: DynamoDBBatchResponse = await handler(batchOf(changed, healthy), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [{ itemIdentifier: "800000000000000000003" }] });
    expect(savedUsers(queue)).toEqual([]);
  });
});

describe("S19 R1.4 a failed saved-email enqueue is logged and isn't a batch item failure", () => {
  class RejectingSavedQueue extends RecordingUserNotificationQueue {
    override enqueueKind(userId: UserId, kind: NotificationKind): Promise<void> {
      if (kind !== "saved") return super.enqueueKind(userId, kind);
      const failure: Error = new Error("Rate exceeded");
      failure.name = "ThrottlingException";
      return Promise.reject(failure);
    }
  }

  it("logs `saved email not queued` at warn with userId and the error's name and message, and reports no failure", async () => {
    const { logger, subscriptions, handler } = await harness([], { welcomeQueue: new RejectingSavedQueue() });

    const response: DynamoDBBatchResponse = await handler(batchOf(changedModify()), lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(await storedKeys(subscriptions, ALICE)).toEqual([...IMAGE_KEYS]);
    expect(logger.withMessage("subscriptions synced")).toHaveLength(1);
    expect(logger.withMessage("subscription sync failed")).toEqual([]);
    const lines: LogEntry[] = logger.withMessage("saved email not queued");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes["userId"]).toBe(ALICE.value);
    expect(loggedError(lines[0])).toStrictEqual({ name: "ThrottlingException", message: "Rate exceeded" });
    const text: string = logText(logger);
    expect(text).not.toContain(IMAGE_EMAIL);
    expect(text).not.toContain(IMAGE_NAME);
  });
});

describe("S19 R1.5 the `subscriptions synced` line is unchanged for a MODIFY that queues a saved email", () => {
  it("one info line with exactly userId, eventName, added and removed", async () => {
    const { logger, handler } = await harness([{ userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#3#18"] }]);

    await handler(batchOf(changedModify()), lambdaContext(CONTEXT_NAME));

    const lines: LogEntry[] = logger.withMessage("subscriptions synced");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("info");
    expect(lines[0]?.attributes).toEqual({ userId: ALICE.value, eventName: "MODIFY", added: 15, removed: 1 });
  });
});
