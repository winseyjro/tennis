// S07 R11.1–R11.3, R11.8 on DynamoDB Local: the subscription-sync handler factory wired as the entry file wires it
// (the real decodePreferencesChange and SyncSubscriptions), but on DynamoSubscriptionRepository over this file's own
// fixture table instead of the production client. Each stream record wraps an item that DynamoPreferencesRepository
// actually stored, read back and marshalled as DynamoDB JSON, so the decoder sees the shape a real stream carries.
// Rows are read with a raw Query on SubscriptionsByUser rather than through the repository under test.
// One table per kind per file (S02 D17); every case uses users no other case uses.
import { randomUUID } from "node:crypto";
import {
  DeleteCommand,
  type DeleteCommandOutput,
  type DynamoDBDocumentClient,
  GetCommand,
  type GetCommandOutput,
  QueryCommand,
  type QueryCommandOutput,
} from "@aws-sdk/lib-dynamodb";
import type { DynamoDBBatchResponse, DynamoDBRecord } from "aws-lambda";
import { SUBSCRIPTIONS_BY_USER } from "../../src/adapters/dynamodb/court-subscription/courtSubscriptionKeys";
import { DynamoSubscriptionRepository } from "../../src/adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import { decodePreferencesChange } from "../../src/adapters/dynamodb/streams/decodePreferencesChange";
import { DynamoPreferencesRepository } from "../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { SyncSubscriptions } from "../../src/application/use-cases/SyncSubscriptions";
import type { CourtDayHour } from "../../src/domain/preferences/CourtDayHour";
import type { Preferences } from "../../src/domain/preferences/Preferences";
import { createSubscriptionSyncHandler } from "../../src/entrypoints/engine/createSubscriptionSyncHandler";
import { FixedClock } from "../fakes/FixedClock";
import { RecordingLogSink } from "../fakes/RecordingLogSink";
import { toImage } from "../unit/adapters/dynamodb/streams/streamFixtures";
import { examplePreferences } from "../unit/adapters/dynamodb/user-preferences/exampleItem";
import { lambdaContext } from "../unit/entrypoints/handlerFixtures";
import {
  COURT_SUBSCRIPTION_FIXTURE,
  createTable,
  deleteTable,
  localDocumentClient,
  readTableFixture,
  USER_PREFERENCES_FIXTURE,
} from "./dynamoLocal";

const FIRST_SAVE: Date = new Date("2026-12-27T10:00:00.000Z");
const SECOND_SAVE: Date = new Date("2026-12-27T18:30:00.000Z");

let client: DynamoDBDocumentClient;
let preferencesTable: string;
let subscriptionsTable: string;
let sequence: number = 0;

beforeAll(async () => {
  client = localDocumentClient();
  preferencesTable = await createTable(client, "sync-preferences", readTableFixture(USER_PREFERENCES_FIXTURE));
  subscriptionsTable = await createTable(client, "sync-subscriptions", readTableFixture(COURT_SUBSCRIPTION_FIXTURE));
});

afterAll(async () => {
  await deleteTable(client, preferencesTable);
  await deleteTable(client, subscriptionsTable);
  client.destroy();
});

function preferencesRepository(): DynamoPreferencesRepository {
  return new DynamoPreferencesRepository(new DynamoTable(client, preferencesTable));
}

/** A batch of records through the sync handler, on the subscription repository over the local table. */
function sync(...records: DynamoDBRecord[]): Promise<DynamoDBBatchResponse> {
  const handler = createSubscriptionSyncHandler({
    decode: decodePreferencesChange,
    syncSubscriptions: new SyncSubscriptions(
      new DynamoSubscriptionRepository(new DynamoTable(client, subscriptionsTable)),
    ),
    logger: new RecordingLogSink(),
    queueWelcome: { execute: (): Promise<void> => Promise.resolve() },
    queueSaved: { execute: (): Promise<void> => Promise.resolve() },
    clock: new FixedClock(new Date()),
  });
  return handler({ Records: records }, lambdaContext("TennisDev-App-SubscriptionSync"));
}

/** The item AP-10 stored for `userId`, exactly as a stream image would carry it. */
async function storedItem(userId: string): Promise<Record<string, unknown>> {
  const { Item: item }: GetCommandOutput = await client.send(
    new GetCommand({ TableName: preferencesTable, Key: { userId } }),
  );
  if (item === undefined) throw new Error(`no UserPreferences item for ${userId}`);
  return item;
}

interface Images {
  readonly newItem?: Record<string, unknown>;
  readonly oldItem?: Record<string, unknown>;
}

/** A NEW_AND_OLD_IMAGES UserPreferences record, each with its own increasing sequence number. */
function streamRecord(eventName: "INSERT" | "MODIFY" | "REMOVE", userId: string, images: Images): DynamoDBRecord {
  sequence += 1;
  const sequenceNumber: string = `6${String(sequence).padStart(20, "0")}`;
  return {
    eventID: `sync-integration-${sequence}`,
    eventName,
    eventVersion: "1.1",
    eventSource: "aws:dynamodb",
    awsRegion: "eu-west-2",
    dynamodb: {
      Keys: toImage({ userId }),
      ...(images.newItem === undefined ? {} : { NewImage: toImage(images.newItem) }),
      ...(images.oldItem === undefined ? {} : { OldImage: toImage(images.oldItem) }),
      SequenceNumber: sequenceNumber,
      SizeBytes: 1,
      StreamViewType: "NEW_AND_OLD_IMAGES",
    },
    eventSourceARN: "arn:aws:dynamodb:eu-west-2:123456789012:table/UserPreferences/stream/2026-12-01T00:00:00.000",
  };
}

/** Every courtDayHour the SubscriptionsByUser index holds for `userId`, sorted. */
async function rowsFor(userId: string): Promise<string[]> {
  const keys: string[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page: QueryCommandOutput = await client.send(
      new QueryCommand({
        TableName: subscriptionsTable,
        IndexName: SUBSCRIPTIONS_BY_USER,
        KeyConditionExpression: "userId = :userId",
        ExpressionAttributeValues: { ":userId": userId },
        ExclusiveStartKey: start,
      }),
    );
    for (const item of page.Items ?? []) keys.push(String(item["courtDayHour"]));
    start = page.LastEvaluatedKey;
  } while (start !== undefined);
  return keys.sort();
}

function keyStrings(preferences: Preferences): string[] {
  return preferences.subscriptionKeys().map((key: CourtDayHour) => key.toString());
}

/** Saves the example preferences for `userId`, syncs the stored item as an INSERT, and returns both. */
async function saveAndSyncInsert(userId: string): Promise<{ preferences: Preferences; item: Record<string, unknown> }> {
  const preferences: Preferences = examplePreferences({ userId });
  await preferencesRepository().save(preferences, FIRST_SAVE);
  const item: Record<string, unknown> = await storedItem(userId);

  expect(await sync(streamRecord("INSERT", userId, { newItem: item }))).toStrictEqual({ batchItemFailures: [] });
  return { preferences, item };
}

describe("R11.1, R11.8 / AP-12, AP-13 an INSERT of a stored item", () => {
  it("writes exactly the preferences' subscriptionKeys() as the user's SubscriptionsByUser rows", async () => {
    const userId: string = randomUUID();
    expect(await rowsFor(userId)).toEqual([]);

    const { preferences } = await saveAndSyncInsert(userId);

    const expected: string[] = keyStrings(preferences);
    expect(expected).toHaveLength(16);
    expect(await rowsFor(userId)).toEqual(expected);
  });
});

describe("R11.2 / AP-13 a MODIFY to paused", () => {
  it("removes every row the INSERT wrote", async () => {
    const userId: string = randomUUID();
    const { preferences, item: before } = await saveAndSyncInsert(userId);
    expect(await rowsFor(userId)).toEqual(keyStrings(preferences));

    await preferencesRepository().save(preferences.pause(), SECOND_SAVE);
    const after: Record<string, unknown> = await storedItem(userId);
    expect(after).toHaveProperty("active", false);

    const response: DynamoDBBatchResponse = await sync(
      streamRecord("MODIFY", userId, { newItem: after, oldItem: before }),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(await rowsFor(userId)).toEqual([]);
  });
});

describe("R11.3 / AP-13 a REMOVE", () => {
  it("removes the fresh rows of a user whose preferences item was deleted", async () => {
    const userId: string = randomUUID();
    const { preferences } = await saveAndSyncInsert(userId);
    expect(await rowsFor(userId)).toEqual(keyStrings(preferences));

    // The account-deletion path: the item goes, and the stream's REMOVE carries it as OldImage.
    const { Attributes: deleted }: DeleteCommandOutput = await client.send(
      new DeleteCommand({ TableName: preferencesTable, Key: { userId }, ReturnValues: "ALL_OLD" }),
    );
    expect(deleted).toBeDefined();

    const response: DynamoDBBatchResponse = await sync(
      streamRecord("REMOVE", userId, deleted === undefined ? {} : { oldItem: deleted }),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(await rowsFor(userId)).toEqual([]);
  });
});
