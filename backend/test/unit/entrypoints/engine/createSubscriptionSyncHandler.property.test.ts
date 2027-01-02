// Property tests for the subscription-sync handler, run on the real decodePreferencesChange and a real
// SyncSubscriptions over InMemorySubscriptionRepository, as the example tests in createSubscriptionSyncHandler.test.ts
// do. Records are the preferences fixtures rewritten per user, image and sequence number. The oracles expand the
// generator's literal courts and windows into `court#day#hour` strings with plain loops, and never call
// subscriptionKeys() or the handler's own code.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type {
  AttributeValue,
  Context,
  DynamoDBBatchResponse,
  DynamoDBRecord,
  DynamoDBStreamEvent,
  StreamRecord,
} from "aws-lambda";
import * as fc from "fast-check";
import { decodePreferencesChange } from "../../../../src/adapters/dynamodb/streams/decodePreferencesChange";
import { SyncSubscriptions } from "../../../../src/application/use-cases/SyncSubscriptions";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { UserId } from "../../../../src/domain/shared/UserId";
import { createSubscriptionSyncHandler } from "../../../../src/entrypoints/engine/createSubscriptionSyncHandler";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemorySubscriptionRepository } from "../../../fakes/InMemorySubscriptionRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { RecordingUserNotificationQueue } from "../../../fakes/RecordingUserNotificationQueue";
import { loadStreamRecord, toImage } from "../../adapters/dynamodb/streams/streamFixtures";
import { uuidArb } from "../../domain/arbitraries";
import {
  type GeneratedPreferences,
  OFF_CATALOGUE_COURT_ID,
  PREFERENCES_COURT_IDS,
  preferencesArb,
  type WindowLiteral,
} from "../../domain/preferences/arbitraries";
import { lambdaContext } from "../handlerFixtures";

type SyncHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;

const RUNS = 100;
const CONTEXT_NAME: string = "TennisDev-App-SubscriptionSync";
/** The most records the event source mapping puts in one batch (R12.2). */
const MAX_BATCH: number = 10;
/** Every court a generated Preferences can list, so stray rows can sit on the user's own courts or on others. */
const ALL_COURTS: readonly string[] = [...PREFERENCES_COURT_IDS, OFF_CATALOGUE_COURT_ID];

// Loaded once: each record built from them spreads a fresh dynamodb section and replaces every image they hold.
const INSERT_TEMPLATE: DynamoDBRecord = loadStreamRecord("preferences-insert");
const MODIFY_TEMPLATE: DynamoDBRecord = loadStreamRecord("preferences-modify");
const REMOVE_TEMPLATE: DynamoDBRecord = loadStreamRecord("preferences-remove");

/**
 * What one generated record is. INSERT, MODIFY and REMOVE decode; NO_KEYS (a dynamodb section with only its
 * SequenceNumber) and BAD_COURTS (a MODIFY whose NewImage still carries the email and name but whose courts aren't a
 * list) keep their SequenceNumber and fail to decode.
 */
type RecordKind = "INSERT" | "MODIFY" | "REMOVE" | "NO_KEYS" | "BAD_COURTS";

interface RecordPlan {
  /** Index into the case's users. */
  readonly user: number;
  readonly kind: RecordKind;
  /** Index into the case's preferences pool: the record's NewImage (or OldImage for a REMOVE). */
  readonly prefs: number;
  /** Whether the apply call this record makes, if it makes one, is made to fail. */
  readonly applyFails: boolean;
}

interface BatchCase {
  readonly users: readonly string[];
  /** A few preferences that records share, so a user often gets the same image twice and needs no apply. */
  readonly pool: readonly GeneratedPreferences[];
  /** Starting rows for each user, as key strings (repeats allowed; the store is a set). */
  readonly seeds: readonly (readonly string[])[];
  readonly records: readonly RecordPlan[];
}

/** The literals that decide a Preferences' keys. */
interface KeyLiterals {
  readonly courts: readonly string[];
  readonly windows: readonly WindowLiteral[];
  readonly active: boolean;
}

/** The oracle's Desired_Keys: courts × every hour of every window, or none when paused. */
function desiredStrings(literals: KeyLiterals): Set<string> {
  const keys: Set<string> = new Set<string>();
  if (!literals.active) {
    return keys;
  }
  for (const court of literals.courts) {
    for (const window of literals.windows) {
      for (let hour: number = window.hourStart; hour < window.hourEnd; hour += 1) {
        keys.add(`${court}#${window.day}#${hour}`);
      }
    }
  }
  return keys;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const key of a) {
    if (!b.has(key)) {
      return false;
    }
  }
  return true;
}

function sorted(values: Iterable<string>): string[] {
  return [...new Set<string>(values)].sort();
}

/** Any key on the court pool: rows that no generated preferences would ask for, or ones they happen to share. */
const strayKeyArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...ALL_COURTS), fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 23 }))
  .map(([court, day, hour]: [string, number, number]): string => `${court}#${day}#${hour}`);

/**
 * A user's starting rows: none, exactly one pool entry's active keys (so a record for it needs no apply), or part of
 * the pool's keys plus strays (missing and stale rows). Independent keys would almost never match a whole image.
 */
function seedArb(pool: readonly GeneratedPreferences[]): fc.Arbitrary<string[]> {
  const activeKeys: string[][] = pool.map((g: GeneratedPreferences): string[] => [
    ...desiredStrings({ courts: g.courts, windows: g.windows, active: true }),
  ]);
  const steer: string[] = sorted(activeKeys.flat());
  return fc.oneof(
    { arbitrary: fc.constant<string[]>([]), weight: 1 },
    { arbitrary: fc.constantFrom(...activeKeys), weight: 1 },
    {
      arbitrary: fc
        .tuple(fc.subarray(steer), fc.array(strayKeyArb, { maxLength: 4 }))
        .map(([kept, stray]: [string[], string[]]): string[] => [...kept, ...stray]),
      weight: 2,
    },
  );
}

/**
 * Most batches mix kinds with an occasional failure; about one in four is failure-heavy (short, every apply made to
 * fail, many undecodable records), so batches where every record fails, and Powertools throws, come up too.
 */
function recordArb(userCount: number, poolSize: number, failureHeavy: boolean): fc.Arbitrary<RecordPlan> {
  const kind: fc.Arbitrary<RecordKind> = failureHeavy
    ? fc.constantFrom<RecordKind>("INSERT", "MODIFY", "NO_KEYS", "BAD_COURTS")
    : fc.oneof(
      { arbitrary: fc.constant<RecordKind>("INSERT"), weight: 2 },
      { arbitrary: fc.constant<RecordKind>("MODIFY"), weight: 3 },
      { arbitrary: fc.constant<RecordKind>("REMOVE"), weight: 2 },
      { arbitrary: fc.constant<RecordKind>("NO_KEYS"), weight: 1 },
      { arbitrary: fc.constant<RecordKind>("BAD_COURTS"), weight: 1 },
    );
  const applyFails: fc.Arbitrary<boolean> = failureHeavy
    ? fc.constant(true)
    : fc.oneof({ arbitrary: fc.constant(false), weight: 4 }, { arbitrary: fc.constant(true), weight: 1 });
  return fc.record({
    user: fc.integer({ min: 0, max: userCount - 1 }),
    kind,
    prefs: fc.integer({ min: 0, max: poolSize - 1 }),
    applyFails,
  });
}

const batchCaseArb: fc.Arbitrary<BatchCase> = fc
  .record({
    users: fc.uniqueArray(uuidArb, { minLength: 1, maxLength: 3 }),
    pool: fc.array(preferencesArb(), { minLength: 1, maxLength: 3 }),
    failureHeavy: fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 }),
  })
  .chain(({ users, pool, failureHeavy }: { users: string[]; pool: GeneratedPreferences[]; failureHeavy: boolean }) =>
    fc
      .tuple(
        fc.tuple(...users.map(() => seedArb(pool))),
        fc.array(recordArb(users.length, pool.length, failureHeavy), {
          minLength: 1,
          maxLength: failureHeavy ? 3 : MAX_BATCH,
        }),
      )
      .map(([seeds, records]: [string[][], RecordPlan[]]): BatchCase => ({ users, pool, seeds, records })),
  );

/** Record i's SequenceNumber: distinct, increasing, the 21-digit shape DynamoDB Streams uses. */
function sequenceNumber(index: number): string {
  return `8${String(index + 1).padStart(20, "0")}`;
}

/** The stored item for `generated` under `userId`, as a stream image carries it. Built from the literals. */
function imageOf(userId: string, generated: GeneratedPreferences): Record<string, AttributeValue> {
  const { email, name } = generated.preferences;
  return toImage({
    userId,
    email,
    ...(name === undefined ? {} : { name }),
    courts: [...generated.courts],
    dayTimeWindows: generated.windows.map((w: WindowLiteral) => ({
      day: w.day,
      hourStart: w.hourStart,
      hourEnd: w.hourEnd,
    })),
    active: generated.active,
    createdAt: "2026-12-24T10:00:00.000Z",
    updatedAt: "2026-12-24T10:30:00.000Z",
  });
}

/** The stream record a plan describes: a fixture rewritten for the plan's user, image and sequence number. */
function streamRecordFor(c: BatchCase, plan: RecordPlan, index: number): DynamoDBRecord {
  const user: string = c.users[plan.user] ?? "";
  const generated: GeneratedPreferences | undefined = c.pool[plan.prefs];
  if (generated === undefined) throw new Error(`no pool entry ${plan.prefs}`);
  const Keys: Record<string, AttributeValue> = { userId: { S: user } };
  const SequenceNumber: string = sequenceNumber(index);
  const eventID: string = `event-${index}`;
  const section = (template: DynamoDBRecord, images: Partial<StreamRecord>): StreamRecord => ({
    ...template.dynamodb,
    Keys,
    ...images,
    SequenceNumber,
  });
  switch (plan.kind) {
    case "INSERT":
      return { ...INSERT_TEMPLATE, eventID, dynamodb: section(INSERT_TEMPLATE, { NewImage: imageOf(user, generated) }) };
    case "MODIFY":
      return {
        ...MODIFY_TEMPLATE,
        eventID,
        dynamodb: section(MODIFY_TEMPLATE, { NewImage: imageOf(user, generated), OldImage: imageOf(user, generated) }),
      };
    case "REMOVE":
      return { ...REMOVE_TEMPLATE, eventID, dynamodb: section(REMOVE_TEMPLATE, { OldImage: imageOf(user, generated) }) };
    case "NO_KEYS":
      return {
        ...MODIFY_TEMPLATE,
        eventID,
        dynamodb: { SequenceNumber, SizeBytes: 1, StreamViewType: "NEW_AND_OLD_IMAGES" },
      };
    case "BAD_COURTS":
      return {
        ...MODIFY_TEMPLATE,
        eventID,
        dynamodb: section(MODIFY_TEMPLATE, {
          NewImage: { ...imageOf(user, generated), courts: { S: "not-a-list" } },
          OldImage: imageOf(user, generated),
        }),
      };
  }
}

/**
 * Rejects the apply calls whose 1-based ordinals (counted from the handler's first call) are listed, before
 * writing anything, as S03's FailingApply does. seed() writes the starting rows without counting.
 */
class FailingApply extends InMemorySubscriptionRepository {
  private calls: number = 0;

  constructor(private readonly failing: ReadonlySet<number>) {
    super();
  }

  override apply(userId: UserId, add: readonly CourtDayHour[], remove: readonly CourtDayHour[]): Promise<void> {
    this.calls += 1;
    if (this.failing.has(this.calls)) {
      const failure: Error = new Error("BatchWriteItem failed");
      failure.name = "ProvisionedThroughputExceededException";
      return Promise.reject(failure);
    }
    return super.apply(userId, add, remove);
  }

  seed(userId: UserId, keys: readonly string[]): Promise<void> {
    return super.apply(
      userId,
      keys.map((key: string) => CourtDayHour.parse(key)),
      [],
    );
  }
}

interface Expected {
  /** SequenceNumbers of the failing records, in stream order. */
  readonly failed: string[];
  /** User IDs of the records that synced, in stream order. */
  readonly synced: string[];
  /** Ordinals of the apply calls to reject, for the records whose apply is made to fail. */
  readonly failingApplies: Set<number>;
  /** Per user index, the Desired_Keys of that user's last successfully processed record. */
  readonly lastSuccess: Map<number, Set<string>>;
  /** How many records' apply calls were rejected. */
  readonly injected: number;
}

/**
 * Walks the batch in stream order with a model of each user's rows. A decodable record calls apply only when its
 * Desired_Keys differ from the model's rows (R11.4), so a record marked to fail apply fails only then.
 */
function expectedFor(c: BatchCase): Expected {
  const rows: Set<string>[] = c.seeds.map((seed: readonly string[]) => new Set<string>(seed));
  const failed: string[] = [];
  const synced: string[] = [];
  const failingApplies: Set<number> = new Set<number>();
  const lastSuccess: Map<number, Set<string>> = new Map<number, Set<string>>();
  let applyCalls: number = 0;
  let injected: number = 0;
  c.records.forEach((plan: RecordPlan, index: number) => {
    if (plan.kind === "NO_KEYS" || plan.kind === "BAD_COURTS") {
      failed.push(sequenceNumber(index));
      return;
    }
    const generated: GeneratedPreferences | undefined = c.pool[plan.prefs];
    if (generated === undefined) throw new Error(`no pool entry ${plan.prefs}`);
    const desired: Set<string> =
      plan.kind === "REMOVE"
        ? new Set<string>()
        : desiredStrings({ courts: generated.courts, windows: generated.windows, active: generated.active });
    const current: Set<string> = rows[plan.user] ?? new Set<string>();
    if (!sameSet(current, desired)) {
      applyCalls += 1;
      if (plan.applyFails) {
        failingApplies.add(applyCalls);
        injected += 1;
        failed.push(sequenceNumber(index));
        return;
      }
      rows[plan.user] = desired;
    }
    synced.push(c.users[plan.user] ?? "");
    lastSuccess.set(plan.user, desired);
  });
  return { failed, synced, failingApplies, lastSuccess, injected };
}

async function storedStrings(repository: InMemorySubscriptionRepository, user: string): Promise<string[]> {
  const stored: readonly CourtDayHour[] = await repository.keysFor(UserId.of(user));
  return sorted(stored.map((key: CourtDayHour) => key.toString()));
}

/** Every recorded line as JSON, with errors written out (JSON.stringify drops an Error's own fields). */
function logText(logger: RecordingLogSink): string {
  return JSON.stringify(logger.entries, (_key: string, value: unknown) =>
    value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value,
  );
}

/** The images' emails and names, JSON-escaped so they can be searched for in logText's output. */
function personalData(pool: readonly GeneratedPreferences[]): string[] {
  const values: string[] = [];
  for (const generated of pool) {
    values.push(generated.preferences.email);
    if (generated.preferences.name !== undefined) values.push(generated.preferences.name);
  }
  return values.map((value: string) => JSON.stringify(value).slice(1, -1));
}

// Feature: 07-auth-and-preferences-api, Property 8: After a batch, each user's rows match their last processed record
// **Validates: Requirements 11.1, 11.2, 11.3, 11.6, 11.8, 9.4**
describe("R11.1, R11.2, R11.3, R11.6, R11.8, R9.4 Property 8: after a batch, each user's rows match their last processed record", () => {
  it("reports exactly the failed records (or throws FullBatchFailureError when all fail) and leaves each user's rows at their last success", async () => {
    // Both Powertools branches and the injected apply failures must come up, or the property says less than it seems.
    let fullFailures: number = 0;
    let mixedBatches: number = 0;
    let injectedFailures: number = 0;
    await fc.assert(
      fc.asyncProperty(batchCaseArb, async (c: BatchCase) => {
        const expected: Expected = expectedFor(c);
        const repository: FailingApply = new FailingApply(expected.failingApplies);
        for (const [index, user] of c.users.entries()) {
          await repository.seed(UserId.of(user), c.seeds[index] ?? []);
        }
        const logger: RecordingLogSink = new RecordingLogSink();
        // A variable, so the S19 dependency type-checks before the handler declares it.
        const deps = {
          decode: decodePreferencesChange,
          syncSubscriptions: new SyncSubscriptions(repository),
          logger,
          queueWelcome: { execute: (): Promise<void> => Promise.resolve() },
          queueSaved: { execute: (): Promise<void> => Promise.resolve() },
          clock: new FixedClock(WELCOME_NOW),
        };
        const handler: SyncHandler = createSubscriptionSyncHandler(deps);
        const event: DynamoDBStreamEvent = {
          Records: c.records.map((plan: RecordPlan, index: number) => streamRecordFor(c, plan, index)),
        };

        const run: Promise<DynamoDBBatchResponse> = handler(event, lambdaContext(CONTEXT_NAME));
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
        injectedFailures += expected.injected;

        // R11.8: each user's rows are the Desired_Keys of their last successful record, or the seed if none.
        for (const [index, user] of c.users.entries()) {
          const want: Iterable<string> = expected.lastSuccess.get(index) ?? c.seeds[index] ?? [];
          expect(await storedStrings(repository, user)).toEqual(sorted(want));
        }

        // R11.6: one error line per failed record, by sequence number, and the others synced in stream order.
        const failedLines: LogEntry[] = logger.withMessage("subscription sync failed");
        expect(failedLines.map((line: LogEntry) => line.level)).toEqual(expected.failed.map(() => "error"));
        expect(failedLines.map((line: LogEntry) => line.attributes["sequenceNumber"])).toEqual(expected.failed);
        expect(
          logger.withMessage("subscriptions synced").map((line: LogEntry) => line.attributes["userId"]),
        ).toEqual(expected.synced);

        // R9.4: no line carries an image's email or name, whether its record succeeded or failed.
        const text: string = logText(logger);
        for (const value of personalData(c.pool)) {
          expect(text).not.toContain(value);
        }
      }),
      { numRuns: RUNS },
    );
    expect(fullFailures).toBeGreaterThan(0);
    expect(mixedBatches).toBeGreaterThan(0);
    expect(injectedFailures).toBeGreaterThan(0);
  });
});

/** Records that decode and whose apply calls all succeed (Property 9 is about a batch that has already synced). */
function syncingRecordArb(userCount: number, poolSize: number): fc.Arbitrary<RecordPlan> {
  return fc.record({
    user: fc.integer({ min: 0, max: userCount - 1 }),
    kind: fc.constantFrom<RecordKind>("INSERT", "MODIFY", "REMOVE"),
    prefs: fc.integer({ min: 0, max: poolSize - 1 }),
    applyFails: fc.constant(false),
  });
}

const syncingBatchCaseArb: fc.Arbitrary<BatchCase> = fc
  .record({
    users: fc.uniqueArray(uuidArb, { minLength: 1, maxLength: 3 }),
    pool: fc.array(preferencesArb(), { minLength: 1, maxLength: 3 }),
  })
  .chain(({ users, pool }: { users: string[]; pool: GeneratedPreferences[] }) =>
    fc
      .tuple(
        fc.tuple(...users.map(() => seedArb(pool))),
        fc.array(syncingRecordArb(users.length, pool.length), { minLength: 1, maxLength: MAX_BATCH }),
      )
      .map(([seeds, records]: [string[][], RecordPlan[]]): BatchCase => ({ users, pool, seeds, records })),
  );

// Feature: 07-auth-and-preferences-api, Property 9: Processing a batch again changes nothing
// **Validates: Requirements 11.4, 11.9**
describe("R11.4, R11.9 Property 9: processing a batch again changes nothing", () => {
  it("a second run of a batch that synced reports no failures and leaves every user's rows as the first run left them", async () => {
    // Batches with several records for one user must come up, including ones whose replay re-applies an earlier
    // record's keys (a REMOVE then an INSERT), or the property never meets the case that makes a re-run do work.
    let repeatedUsers: number = 0;
    let reapplyingReruns: number = 0;
    await fc.assert(
      fc.asyncProperty(syncingBatchCaseArb, async (c: BatchCase) => {
        // Property 8's oracle: with no failures, each user ends at their last record's Desired_Keys, or the seed.
        const expected: Expected = expectedFor(c);
        expect(expected.failed).toEqual([]);
        // No apply call is made to fail, so FailingApply is used only for seed().
        const repository: FailingApply = new FailingApply(new Set<number>());
        for (const [index, user] of c.users.entries()) {
          await repository.seed(UserId.of(user), c.seeds[index] ?? []);
        }
        const deps = {
          decode: decodePreferencesChange,
          syncSubscriptions: new SyncSubscriptions(repository),
          logger: new RecordingLogSink(),
          queueWelcome: { execute: (): Promise<void> => Promise.resolve() },
          queueSaved: { execute: (): Promise<void> => Promise.resolve() },
          clock: new FixedClock(WELCOME_NOW),
        };
        const handler: SyncHandler = createSubscriptionSyncHandler(deps);
        const event: DynamoDBStreamEvent = {
          Records: c.records.map((plan: RecordPlan, index: number) => streamRecordFor(c, plan, index)),
        };

        // The first run is the batch syncing: every record succeeds.
        await expect(handler(event, lambdaContext(CONTEXT_NAME))).resolves.toStrictEqual({ batchItemFailures: [] });
        const rowsAfterFirst: string[][] = [];
        for (const user of c.users) {
          rowsAfterFirst.push(await storedStrings(repository, user));
        }
        const appliesAfterFirst: number = repository.applies.length;

        await expect(handler(event, lambdaContext(CONTEXT_NAME))).resolves.toStrictEqual({ batchItemFailures: [] });

        // R11.9: the rows are as the first run left them, which is also what Property 8's oracle expects. The second
        // run may call apply (records replay in stream order, D16), so its calls aren't asserted.
        for (const [index, user] of c.users.entries()) {
          const want: string[] = sorted(expected.lastSuccess.get(index) ?? c.seeds[index] ?? []);
          expect(rowsAfterFirst[index]).toEqual(want);
          expect(await storedStrings(repository, user)).toEqual(want);
        }

        const perUser: number[] = c.users.map(() => 0);
        for (const plan of c.records) perUser[plan.user] = (perUser[plan.user] ?? 0) + 1;
        if (perUser.some((count: number) => count > 1)) repeatedUsers += 1;
        if (repository.applies.length > appliesAfterFirst) reapplyingReruns += 1;
      }),
      { numRuns: RUNS },
    );
    expect(repeatedUsers).toBeGreaterThan(0);
    expect(reapplyingReruns).toBeGreaterThan(0);
  });
});

// S19 Property 1 (it replaces S14's Property 1, which had no MODIFY case). The handler's other dependencies are the
// real decoder and SyncSubscriptions, as above.
/** The clock's instant, whole seconds, so record ages in whole seconds are exact. */
const WELCOME_NOW: Date = new Date(1_798_200_000_000);
/** S14 D4's limit, written out again here so the oracle doesn't import the handler's constant. */
const FIFTEEN_MINUTES_MS: number = 15 * 60 * 1000;

type WelcomeEvent = "INSERT" | "MODIFY" | "REMOVE";

/**
 * What a MODIFY's OldImage is, relative to its NewImage. `same` differs only in updatedAt; `courts` and `flipped`
 * change the choices; `email` changes only the address and name; `missing` and `invalid` give no usable previous.
 */
type OldImageKind = "same" | "courts" | "flipped" | "email" | "missing" | "invalid";

interface WelcomePlan {
  readonly event: WelcomeEvent;
  readonly active: boolean;
  /** Only read for a MODIFY. */
  readonly old: OldImageKind;
  /** How old the record is at WELCOME_NOW in ms, or undefined for a record with no ApproximateCreationDateTime. */
  readonly ageMs: number | undefined;
  /** Whether the record's sync is made to fail (its keysFor rejects). */
  readonly syncFails: boolean;
}

// Ages around the limit come up often; a plain integer range covers the rest.
const ageArb: fc.Arbitrary<number | undefined> = fc.oneof(
  { arbitrary: fc.constantFrom<number | undefined>(0, 899_000, 900_000, 901_000, 86_400_000, undefined), weight: 3 },
  { arbitrary: fc.integer({ min: 0, max: 2_000 }).map((seconds: number): number => seconds * 1000), weight: 2 },
);

const welcomePlanArb: fc.Arbitrary<WelcomePlan> = fc.record({
  event: fc.constantFrom<WelcomeEvent>("INSERT", "MODIFY", "REMOVE"),
  active: fc.boolean(),
  old: fc.constantFrom<OldImageKind>("same", "courts", "flipped", "email", "missing", "invalid"),
  ageMs: ageArb,
  syncFails: fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 }),
});

/** Rejects keysFor for the listed users, so their sync fails. */
class FailingSyncFor extends InMemorySubscriptionRepository {
  constructor(private readonly failing: ReadonlySet<string>) {
    super();
  }

  override keysFor(userId: UserId): Promise<readonly CourtDayHour[]> {
    return this.failing.has(userId.value) ? Promise.reject(new Error("DynamoDB throttled")) : super.keysFor(userId);
  }
}

/** The MODIFY fixture's OldImage for `kind`, built from the NewImage the plan gave the record. */
function oldImageFor(kind: OldImageKind, newImage: Record<string, AttributeValue>): Record<string, AttributeValue> | undefined {
  const base: Record<string, AttributeValue> = { ...newImage, updatedAt: { S: "2026-12-24T10:00:00.000Z" } };
  switch (kind) {
    case "same":
      return base;
    case "courts":
      // The fixture's NewImage lists two courts; one court is a different set.
      return { ...base, courts: { L: [{ S: "highbury-tennis" }] } };
    case "flipped":
      return { ...base, active: { BOOL: newImage["active"]?.BOOL !== true } };
    case "email":
      return { ...base, email: { S: "someone-else@example.com" }, name: { S: "Someone Else" } };
    case "missing":
      return undefined;
    case "invalid":
      return { ...base, courts: { S: "not-a-list" } };
  }
}

/** The fixture of the plan's event, for `user`, with the plan's active flag, age and sequence number. */
function welcomeRecordFor(plan: WelcomePlan, user: string, index: number): DynamoDBRecord {
  const template: DynamoDBRecord =
    plan.event === "INSERT" ? INSERT_TEMPLATE : plan.event === "MODIFY" ? MODIFY_TEMPLATE : REMOVE_TEMPLATE;
  const userKey: AttributeValue = { S: user };
  const dynamodb: StreamRecord = { ...template.dynamodb, Keys: { userId: userKey }, SequenceNumber: sequenceNumber(index) };
  const withUser = (image: Record<string, AttributeValue> | undefined): Record<string, AttributeValue> | undefined =>
    image === undefined ? undefined : { ...image, userId: userKey, active: { BOOL: plan.active } };
  const newImage: Record<string, AttributeValue> | undefined = withUser(template.dynamodb?.NewImage);
  const oldImage: Record<string, AttributeValue> | undefined =
    plan.event === "MODIFY" && newImage !== undefined
      ? oldImageFor(plan.old, newImage)
      : withUser(template.dynamodb?.OldImage);
  if (newImage !== undefined) dynamodb.NewImage = newImage;
  if (oldImage !== undefined) dynamodb.OldImage = oldImage;
  else delete dynamodb.OldImage;
  if (plan.ageMs === undefined) delete dynamodb.ApproximateCreationDateTime;
  else dynamodb.ApproximateCreationDateTime = (WELCOME_NOW.getTime() - plan.ageMs) / 1000;
  return { ...template, eventID: `event-${index}`, dynamodb };
}

// Feature: 19-save-email-and-booking-window, Property 1: the handler queues a kind exactly when the record is an
// active INSERT (welcome) or an active MODIFY with changed choices (saved), and is fresh and synced
// **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6**
describe("S19 R1.1-R1.6 Property 1: a fresh, synced save queues the welcome or the saved email, or nothing", () => {
  it("queues exactly for the records that are fresh, synced and active, as an INSERT or a MODIFY with changed choices, in stream order", async () => {
    // Every outcome must come up often, or the property says less than it seems.
    let welcomes: number = 0;
    let saveds: number = 0;
    let skippedRecords: number = 0;
    let unchangedModifies: number = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(uuidArb, { minLength: 1, maxLength: 5 }).chain((users: string[]) =>
          fc
            .tuple(...users.map(() => welcomePlanArb))
            .map((plans: WelcomePlan[]): { users: string[]; plans: WelcomePlan[] } => ({ users, plans })),
        ),
        async ({ users, plans }: { users: string[]; plans: WelcomePlan[] }) => {
          const failing: Set<string> = new Set<string>();
          const expectedWelcome: string[] = [];
          const expectedSaved: string[] = [];
          const failedSequences: string[] = [];
          plans.forEach((plan: WelcomePlan, index: number) => {
            const user: string = users[index] ?? "";
            if (plan.syncFails) {
              failing.add(user);
              failedSequences.push(sequenceNumber(index));
              return;
            }
            // Plain comparisons, not the handler's helper: a creation time, under the limit, and alerts on.
            const fresh: boolean = plan.ageMs !== undefined && plan.ageMs < FIFTEEN_MINUTES_MS;
            if (plan.event === "INSERT" && plan.active && fresh) {
              expectedWelcome.push(user);
            }
            // A changed MODIFY: the old image is readable and differs in courts or active (email and name don't count).
            const changed: boolean = plan.old === "courts" || plan.old === "flipped";
            if (plan.event === "MODIFY" && plan.active && fresh && changed) {
              expectedSaved.push(user);
            }
            if (plan.event === "MODIFY" && plan.active && fresh && (plan.old === "same" || plan.old === "email")) {
              unchangedModifies += 1;
            }
          });
          const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue();
          const logger: RecordingLogSink = new RecordingLogSink();
          // A variable, so the S19 dependency type-checks before the handler declares it.
          const deps = {
            decode: decodePreferencesChange,
            syncSubscriptions: new SyncSubscriptions(new FailingSyncFor(failing)),
            logger,
            queueWelcome: { execute: (userId: UserId): Promise<void> => queue.enqueueKind(userId, "welcome") },
            queueSaved: { execute: (userId: UserId): Promise<void> => queue.enqueueKind(userId, "saved") },
            clock: new FixedClock(WELCOME_NOW),
          };
          const handler: SyncHandler = createSubscriptionSyncHandler(deps);
          const event: DynamoDBStreamEvent = {
            Records: plans.map((plan: WelcomePlan, index: number) => welcomeRecordFor(plan, users[index] ?? "", index)),
          };

          const run: Promise<DynamoDBBatchResponse> = handler(event, lambdaContext(CONTEXT_NAME));
          if (failedSequences.length === plans.length) {
            // Powertools throws instead of returning batchItemFailures when every record fails.
            await expect(run).rejects.toBeInstanceOf(FullBatchFailureError);
          } else {
            await expect(run).resolves.toStrictEqual({
              batchItemFailures: failedSequences.map((itemIdentifier: string) => ({ itemIdentifier })),
            });
          }

          expect(queue.welcomeCalls.map((userId: UserId) => userId.value)).toEqual(expectedWelcome);
          expect(queue.savedCalls.map((userId: UserId) => userId.value)).toEqual(expectedSaved);
          expect(logger.withMessage("welcome queued").map((line: LogEntry) => line.attributes["userId"])).toEqual(
            expectedWelcome,
          );
          expect(queue.calls).toEqual([]);
          welcomes += expectedWelcome.length;
          saveds += expectedSaved.length;
          skippedRecords += plans.length - expectedWelcome.length - expectedSaved.length;
        },
      ),
      { numRuns: RUNS },
    );
    expect(welcomes).toBeGreaterThan(0);
    expect(saveds).toBeGreaterThan(0);
    expect(skippedRecords).toBeGreaterThan(0);
    expect(unchangedModifies).toBeGreaterThan(0);
  });
});
