// R16.1 / D11: DynamoSubscriptionRepository on DynamoDB Local passes the same contract as
// InMemorySubscriptionRepository, plus the checks only a real table can make: the stored item's exact shape, more
// than one BatchWriteItem chunk in one apply, reads through the SubscriptionsByUser index, and parsing on read
// (rule 3). One table per file (S02 D17); every case uses court IDs and users no other case uses.
import { randomUUID } from "node:crypto";
import { GetCommand, type GetCommandOutput, type DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { SUBSCRIPTIONS_BY_USER } from "../../src/adapters/dynamodb/court-subscription/courtSubscriptionKeys";
import { DynamoSubscriptionRepository } from "../../src/adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import { CourtDayHour } from "../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../src/domain/shared/errors";
import { UserId } from "../../src/domain/shared/UserId";
import { subscriptionRepositoryContract } from "../contract/subscriptionRepository.contract";
import { EXAMPLE_ITEM, EXAMPLE_KEY, EXAMPLE_USER } from "../unit/adapters/dynamodb/court-subscription/exampleItem";
import {
  COURT_SUBSCRIPTION_FIXTURE,
  createTable,
  deleteTable,
  localDocumentClient,
  readTableFixture,
  type TableFixture,
} from "./dynamoLocal";

let client: DynamoDBDocumentClient;
let tableName: string;

beforeAll(async () => {
  client = localDocumentClient();
  tableName = await createTable(client, "subscription-repository", readTableFixture(COURT_SUBSCRIPTION_FIXTURE));
});

afterAll(async () => {
  await deleteTable(client, tableName);
  client.destroy();
});

function repository(): DynamoSubscriptionRepository {
  return new DynamoSubscriptionRepository(new DynamoTable(client, tableName));
}

// The factory runs in the contract's beforeEach, after beforeAll has created the table. Property 11 runs 25 times
// here (at least 25 on DynamoDB Local), all on this one table, each run on fresh courts and users.
subscriptionRepositoryContract("DynamoSubscriptionRepository on DynamoDB Local", repository, { propertyRuns: 25 });

function freshUser(): UserId {
  return UserId.of(randomUUID());
}

async function rawItem(courtDayHour: string, userId: string): Promise<Record<string, unknown> | undefined> {
  const { Item: item }: GetCommandOutput = await client.send(
    new GetCommand({ TableName: tableName, Key: { courtDayHour, userId } }),
  );
  return item;
}

async function putRaw(item: Record<string, unknown>): Promise<void> {
  await client.send(new PutCommand({ TableName: tableName, Item: item }));
}

describe("R9.2 / AP-13 the stored item", () => {
  it("is exactly the DATA_MODEL.md §3.2 item", async () => {
    // The example's court and user, which no other case here uses.
    await repository().apply(UserId.of(EXAMPLE_USER), [CourtDayHour.parse(EXAMPLE_KEY)], []);
    expect(await rawItem(EXAMPLE_KEY, EXAMPLE_USER)).toStrictEqual(EXAMPLE_ITEM);
  });
});

describe("R10.5 / AP-13 apply with more than 25 keys", () => {
  // 60 distinct keys of one court: three chunks of BatchWriteItem (25 + 25 + 10).
  const COURT: string = "dynamo-many-keys";
  const keys: readonly string[] = Array.from(
    { length: 60 },
    (_: unknown, i: number) => `${COURT}#${Math.floor(i / 24)}#${i % 24}`,
  );

  it("stores every added row and removes every removed row", async () => {
    const user: UserId = freshUser();
    const sorted: string[] = [...keys].sort();

    await repository().apply(
      user,
      keys.map((k: string) => CourtDayHour.parse(k)),
      [],
    );
    const stored: readonly CourtDayHour[] = await repository().keysFor(user);
    expect(stored.map((k: CourtDayHour) => k.toString()).sort()).toEqual(sorted);
    for (const k of [keys[0], keys[25], keys[59]] as string[]) {
      expect(await rawItem(k, user.value)).toStrictEqual({ courtDayHour: k, userId: user.value });
    }

    await repository().apply(
      user,
      [],
      keys.map((k: string) => CourtDayHour.parse(k)),
    );
    expect(await repository().keysFor(user)).toEqual([]);
    for (const k of [keys[0], keys[25], keys[59]] as string[]) {
      expect(await rawItem(k, user.value)).toBeUndefined();
    }
  });
});

describe("R9.4, R10.2 / AP-12 keysFor reads through SubscriptionsByUser", () => {
  it("uses the index name the table fixture creates", () => {
    const fixture: TableFixture = readTableFixture(COURT_SUBSCRIPTION_FIXTURE);
    expect(fixture.GlobalSecondaryIndexes?.map((index) => index.IndexName)).toEqual([SUBSCRIPTIONS_BY_USER]);
  });

  it("finds rows written straight to the table, which only the index can look up by user", async () => {
    // userId is the table's sort key, so a Query by user alone can only succeed on the GSI.
    const user: UserId = freshUser();
    await putRaw({ courtDayHour: "dynamo-gsi#1#7", userId: user.value });
    await putRaw({ courtDayHour: "dynamo-gsi-2#5#20", userId: user.value });
    await putRaw({ courtDayHour: "dynamo-gsi#1#7", userId: freshUser().value });

    const keys: readonly CourtDayHour[] = await repository().keysFor(user);

    expect(keys.map((k: CourtDayHour) => k.toString()).sort()).toEqual(["dynamo-gsi#1#7", "dynamo-gsi-2#5#20"]);
  });
});

describe("R16.6 / AP-04 / AP-12 parses every stored item (rule 3)", () => {
  it("userIdsFor rejects naming the key and the attribute for an unknown attribute (whole items, D6)", async () => {
    const user: string = freshUser().value;
    await putRaw({ courtDayHour: "dynamo-invalid#0#10", userId: user, extra: "x" });

    const read: Promise<readonly UserId[]> = repository().userIdsFor(CourtDayHour.parse("dynamo-invalid#0#10"));

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(`courtDayHour="dynamo-invalid#0#10" userId="${user}"`);
    await expect(read).rejects.toThrow(/extra/);
  });

  it("userIdsFor rejects naming the key for a userId UserId.of rejects", async () => {
    await putRaw({ courtDayHour: "dynamo-invalid#0#11", userId: "NOT-A-USER" });

    const read: Promise<readonly UserId[]> = repository().userIdsFor(CourtDayHour.parse("dynamo-invalid#0#11"));

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(`courtDayHour="dynamo-invalid#0#11" userId="NOT-A-USER"`);
  });

  it("keysFor rejects naming the key for a courtDayHour CourtDayHour.parse rejects", async () => {
    // The index holds only keys (KEYS_ONLY), so a bad key value is what an index read can see.
    const user: string = freshUser().value;
    await putRaw({ courtDayHour: "dynamo-invalid#0#09", userId: user });

    const read: Promise<readonly CourtDayHour[]> = repository().keysFor(UserId.of(user));

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(`courtDayHour="dynamo-invalid#0#09" userId="${user}"`);
  });
});
