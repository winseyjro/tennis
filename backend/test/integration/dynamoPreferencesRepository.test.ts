// R16.1 / D11: DynamoPreferencesRepository on DynamoDB Local passes the same contract as
// InMemoryPreferencesRepository, plus the checks only a real table can make: the stored item's exact shape,
// createdAt kept across saves (if_not_exists), name removed (REMOVE), and parsing on read (rule 3). One table per
// file (S02 D17); every case uses user IDs no other case uses.
import { type DynamoDBDocumentClient, GetCommand, type GetCommandOutput, PutCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import { DynamoPreferencesRepository } from "../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import type { Preferences } from "../../src/domain/preferences/Preferences";
import { ValidationError } from "../../src/domain/shared/errors";
import { UserId } from "../../src/domain/shared/UserId";
import { preferencesRepositoryContract } from "../contract/preferencesRepository.contract";
import {
  EXAMPLE_ITEM,
  EXAMPLE_USER_ID,
  EXAMPLE_WRITE_TIME,
  examplePreferences,
  viewOf,
} from "../unit/adapters/dynamodb/user-preferences/exampleItem";
import {
  createTable,
  deleteTable,
  localDocumentClient,
  readTableFixture,
  USER_PREFERENCES_FIXTURE,
} from "./dynamoLocal";

let client: DynamoDBDocumentClient;
let tableName: string;

beforeAll(async () => {
  client = localDocumentClient();
  tableName = await createTable(client, "preferences-repository", readTableFixture(USER_PREFERENCES_FIXTURE));
});

afterAll(async () => {
  await deleteTable(client, tableName);
  client.destroy();
});

function repository(): DynamoPreferencesRepository {
  return new DynamoPreferencesRepository(new DynamoTable(client, tableName));
}

// The factory runs in the contract's beforeEach, after beforeAll has created the table. Property 13 runs 25 times
// here (at least 25 on DynamoDB Local), each run on fresh user IDs from the contract.
preferencesRepositoryContract("DynamoPreferencesRepository on DynamoDB Local", repository, { propertyRuns: 25 });

// User IDs for the cases below. The contract's IDs start with a clock-derived group, so these fixed ones can't
// collide with it; each case has its own.
const KEPT_CREATED_AT: string = "00000000-0000-4000-8000-00000000c001";
const NAME_REMOVED: string = "00000000-0000-4000-8000-00000000c002";
const INVALID_UNKNOWN: string = "00000000-0000-4000-8000-00000000c003";
const INVALID_FIELD: string = "00000000-0000-4000-8000-00000000c004";
const PARTITION_SAVED: string = "00000000-0000-4000-8000-00000000c005";
const PARTITION_NEIGHBOUR: string = "00000000-0000-4000-8000-00000000c006";

async function rawItem(userId: string): Promise<Record<string, unknown> | undefined> {
  const { Item: item }: GetCommandOutput = await client.send(
    new GetCommand({ TableName: tableName, Key: { userId } }),
  );
  return item;
}

async function putRaw(item: Record<string, unknown>): Promise<void> {
  await client.send(new PutCommand({ TableName: tableName, Item: item }));
}

describe("R8.6 / AP-10 the stored item", () => {
  it("is exactly the DATA_MODEL.md §3.1 item when saved at its createdAt", async () => {
    // The example's user ID is used by this case only.
    await repository().save(examplePreferences(), EXAMPLE_WRITE_TIME);

    expect(await rawItem(EXAMPLE_USER_ID)).toStrictEqual(EXAMPLE_ITEM);
  });
});

describe("R8.5 / AP-10 a second save", () => {
  it("keeps the first save's createdAt and stores the second's updatedAt and every other field", async () => {
    const first: Date = new Date("2026-12-24T10:00:00.000Z");
    const second: Date = new Date("2026-12-27T18:30:00.000Z");
    await repository().save(examplePreferences({ userId: KEPT_CREATED_AT }), first);
    await repository().save(
      examplePreferences({
        userId: KEPT_CREATED_AT,
        email: "alice@example.org",
        courts: ["tufnell-park-tennis"],
        windows: [{ day: 3, hourStart: 7, hourEnd: 9 }],
        active: false,
      }),
      second,
    );

    expect(await rawItem(KEPT_CREATED_AT)).toStrictEqual({
      userId: KEPT_CREATED_AT,
      email: "alice@example.org",
      name: "Alice",
      courts: ["tufnell-park-tennis"],
      dayTimeWindows: [{ day: 3, hourStart: 7, hourEnd: 9 }],
      active: false,
      createdAt: "2026-12-24T10:00:00.000Z",
      updatedAt: "2026-12-27T18:30:00.000Z",
    });
  });
});

describe("R8.4 / AP-10 saving without a name", () => {
  it("removes the stored name attribute", async () => {
    await repository().save(examplePreferences({ userId: NAME_REMOVED }), EXAMPLE_WRITE_TIME);
    await repository().save(examplePreferences({ userId: NAME_REMOVED, name: undefined }), EXAMPLE_WRITE_TIME);

    const item: Record<string, unknown> | undefined = await rawItem(NAME_REMOVED);
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty("name");
    expect((await repository().get(UserId.of(NAME_REMOVED)))?.name).toBeUndefined();
  });
});

describe("R16.6 / AP-05 get reads only its own partition", () => {
  it("returns null for a user whose ID differs from a saved one by one character", async () => {
    await repository().save(examplePreferences({ userId: PARTITION_SAVED }), EXAMPLE_WRITE_TIME);

    expect(await repository().get(UserId.of(PARTITION_NEIGHBOUR))).toBeNull();
    const saved: Preferences | null = await repository().get(UserId.of(PARTITION_SAVED));
    expect(viewOf(saved as Preferences)).toEqual(viewOf(examplePreferences({ userId: PARTITION_SAVED })));
  });
});

describe("R7.4, R16.6 / AP-05 get parses the stored item (rule 3)", () => {
  it("throws a ValidationError naming userId and an unknown attribute", async () => {
    await putRaw({ ...EXAMPLE_ITEM, userId: INVALID_UNKNOWN, lastNotifiedSlots: ["x"] });

    const read: Promise<Preferences | null> = repository().get(UserId.of(INVALID_UNKNOWN));
    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(new RegExp(`userId="${INVALID_UNKNOWN}".*lastNotifiedSlots`));
  });

  it("throws a ValidationError naming userId and a failing field", async () => {
    await putRaw({ ...EXAMPLE_ITEM, userId: INVALID_FIELD, active: "yes" });

    const read: Promise<Preferences | null> = repository().get(UserId.of(INVALID_FIELD));
    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(new RegExp(`userId="${INVALID_FIELD}".*active`));
  });
});
