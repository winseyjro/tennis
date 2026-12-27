// R16.1 / R16.6 / D11: DynamoNotificationRepository on DynamoDB Local passes the same contract as
// InMemoryNotificationRepository, plus the checks only a real table can make: the stored item's exact shape and ttl,
// a failed AP-08 guard leaving the item untouched, AP-07 reading one item however long the history, and parsing on
// read (rule 3). One table per file; every case uses users no other case uses.
import { randomUUID } from "node:crypto";
import {
  type DynamoDBDocumentClient,
  GetCommand,
  type GetCommandOutput,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import { DynamoNotificationRepository } from "../../src/adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { Notification } from "../../src/domain/notifications/Notification";
import { ValidationError } from "../../src/domain/shared/errors";
import { UserId } from "../../src/domain/shared/UserId";
import { SlotId } from "../../src/domain/slots/SlotId";
import { notificationRepositoryContract } from "../contract/notificationRepository.contract";
import {
  EXAMPLE_ITEM,
  EXAMPLE_SENT_AT,
  EXAMPLE_USER_ID,
  exampleNotification,
} from "../unit/adapters/dynamodb/notification-history/exampleItem";
import {
  createTable,
  deleteTable,
  localDocumentClient,
  NOTIFICATION_HISTORY_FIXTURE,
  readTableFixture,
} from "./dynamoLocal";

let client: DynamoDBDocumentClient;
let tableName: string;

beforeAll(async () => {
  client = localDocumentClient();
  tableName = await createTable(client, "notification-repository", readTableFixture(NOTIFICATION_HISTORY_FIXTURE));
});

afterAll(async () => {
  await deleteTable(client, tableName);
  client.destroy();
});

function repository(): DynamoNotificationRepository {
  return new DynamoNotificationRepository(new DynamoTable(client, tableName));
}

// The factory runs in the contract's beforeEach, after beforeAll has created the table. Property 12 runs 25 times
// here, all on this one table, each run on fresh users.
notificationRepositoryContract("DynamoNotificationRepository on DynamoDB Local", repository, { propertyRuns: 25 });

async function rawItem(userId: string, sentAt: string): Promise<Record<string, unknown> | undefined> {
  const { Item: item }: GetCommandOutput = await client.send(
    new GetCommand({ TableName: tableName, Key: { userId, sentAt } }),
  );
  return item;
}

async function putRaw(item: Record<string, unknown>): Promise<void> {
  await client.send(new PutCommand({ TableName: tableName, Item: item }));
}

function notificationFor(userId: string, sentAtMs: number, slotId: string): Notification {
  return Notification.create({
    userId: UserId.of(userId),
    sentAt: new Date(sentAtMs),
    slotIds: [SlotId.parse(slotId)],
    deliveryStatus: "sent",
    messageId: `ses-${sentAtMs}`,
  });
}

describe("R11.5, R12.2 / AP-08 the stored item", () => {
  it("is exactly the DATA_MODEL.md §3.4 item, ttl included", async () => {
    // The example's user, which no other case here uses.
    expect(await repository().record(exampleNotification())).toBe(true);
    expect(await rawItem(EXAMPLE_USER_ID, EXAMPLE_SENT_AT)).toStrictEqual(EXAMPLE_ITEM);
  });

  it("R12.3 a second record with the same sentAt leaves the raw item identical", async () => {
    const userId: string = randomUUID();
    expect(await repository().record(exampleNotification(userId))).toBe(true);
    const before: Record<string, unknown> | undefined = await rawItem(userId, EXAMPLE_SENT_AT);

    const repeat: Notification = Notification.create({
      userId: UserId.of(userId),
      sentAt: new Date(EXAMPLE_SENT_AT),
      slotIds: [SlotId.parse("tennis-court-outdoor#2026-11-13#07:00")],
      deliveryStatus: "bounced",
      messageId: undefined,
    });

    expect(await repository().record(repeat)).toBe(false);
    expect(await rawItem(userId, EXAMPLE_SENT_AT)).toStrictEqual(before);
  });
});

describe("R12.1 / AP-07 latestFor reads one item", () => {
  it("sends one Query with Limit 1 for a history of 30 and returns the newest", async () => {
    const userId: string = randomUUID();
    const baseMs: number = Date.parse("2026-12-01T07:00:00.000Z");
    for (let index = 0; index < 30; index += 1) {
      const recorded: boolean = await repository().record(
        notificationFor(userId, baseMs + index * 3_600_000, "highbury-tennis#2026-12-27#10:00"),
      );
      expect(recorded).toBe(true);
    }
    // Spied, not replaced: every request still reaches DynamoDB Local, and the spy only counts them.
    const send: jest.SpyInstance = jest.spyOn(client, "send");
    try {
      const latest: Notification | null = await repository().latestFor(UserId.of(userId));

      expect(latest?.sentAt.toISOString()).toBe(new Date(baseMs + 29 * 3_600_000).toISOString());
      expect(send).toHaveBeenCalledTimes(1);
      const command: unknown = send.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(QueryCommand);
      expect((command as QueryCommand).input).toMatchObject({ Limit: 1, ScanIndexForward: false });
    } finally {
      send.mockRestore();
    }
  });
});

describe("R11.4, R16.6 / AP-07, AP-11 parse every stored item (rule 3)", () => {
  it("makes latestFor and listFor reject with a ValidationError naming the key and the attribute", async () => {
    const userId: string = randomUUID();
    await putRaw({ ...EXAMPLE_ITEM, userId, lastNotifiedSlots: ["x"] });
    const key: RegExp = new RegExp(`userId="${userId}" sentAt="${EXAMPLE_SENT_AT}".*lastNotifiedSlots`);

    const latest: Promise<Notification | null> = repository().latestFor(UserId.of(userId));
    await expect(latest).rejects.toBeInstanceOf(ValidationError);
    await expect(latest).rejects.toThrow(key);

    const listing: Promise<unknown> = repository().listFor(UserId.of(userId), { limit: 20 });
    await expect(listing).rejects.toBeInstanceOf(ValidationError);
    await expect(listing).rejects.toThrow(key);
  });

  it("names a failing field", async () => {
    const userId: string = randomUUID();
    await putRaw({ ...EXAMPLE_ITEM, userId, slotCount: 7 });

    const listing: Promise<unknown> = repository().listFor(UserId.of(userId), { limit: 20 });
    await expect(listing).rejects.toBeInstanceOf(ValidationError);
    await expect(listing).rejects.toThrow(new RegExp(`userId="${userId}".*slotCount`));
  });
});
