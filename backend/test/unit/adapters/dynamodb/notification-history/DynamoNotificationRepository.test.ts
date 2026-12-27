// R12, R13 / D12: the request shapes of AP-07, AP-08 and AP-11, and the paths DynamoDB Local can't produce on demand
// (a page with a LastEvaluatedKey and nothing after it, a malformed LastEvaluatedKey), with the Recording_Client.
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoTable } from "../../../../../src/adapters/dynamodb/DynamoTable";
import { DynamoNotificationRepository } from "../../../../../src/adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { cursorFor, type NotificationHistoryKey } from "../../../../../src/adapters/dynamodb/notification-history/notificationHistoryKeys";
import type { Page } from "../../../../../src/application/ports/Page";
import type { Notification } from "../../../../../src/domain/notifications/Notification";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { type RecordingClient, recordingClient, type Reply } from "../recordingClient";
import { EXAMPLE_ITEM, EXAMPLE_SENT_AT, EXAMPLE_USER_ID, exampleNotification } from "./exampleItem";

const TABLE: string = "NotificationHistory-test";
const ALICE: UserId = UserId.of(EXAMPLE_USER_ID);
const BOB: UserId = UserId.of("0b9d3c1e-5f6a-4b7c-8d9e-0f1a2b3c4d5e");
const EXAMPLE_KEY: NotificationHistoryKey = { userId: EXAMPLE_USER_ID, sentAt: EXAMPLE_SENT_AT };
const OLDER_ITEM: Record<string, unknown> = { ...EXAMPLE_ITEM, sentAt: "2026-12-20T07:00:00.000Z", ttl: 1805526000 };

/** AP-07 and AP-11's query on Alice's partition, newest first (DATA_MODEL.md §4). */
const ALICE_QUERY: Record<string, unknown> = {
  TableName: TABLE,
  KeyConditionExpression: "userId = :userId",
  ExpressionAttributeValues: { ":userId": EXAMPLE_USER_ID },
  ScanIndexForward: false,
};

function setUp(replies: readonly Reply[]): { repository: DynamoNotificationRepository; recorder: RecordingClient } {
  const recorder: RecordingClient = recordingClient(replies);
  return { repository: new DynamoNotificationRepository(new DynamoTable(recorder.client, TABLE)), recorder };
}

function conditionFailed(): ConditionalCheckFailedException {
  return new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} });
}

function sentAts(page: Page<Notification>): string[] {
  return page.items.map((n: Notification) => n.sentAt.toISOString());
}

describe("R12.1 / AP-07 latestFor", () => {
  it("sends exactly one Query on the user's partition, newest first, with Limit 1", async () => {
    // A LastEvaluatedKey, as DynamoDB returns after a full page: a paging read would ask again.
    const { repository, recorder } = setUp([{ Items: [EXAMPLE_ITEM], LastEvaluatedKey: EXAMPLE_KEY }]);

    const latest: Notification | null = await repository.latestFor(ALICE);

    expect(recorder.sent).toEqual([{ kind: "Query", input: { ...ALICE_QUERY, Limit: 1 } }]);
    expect(latest?.sentAt.toISOString()).toBe(EXAMPLE_SENT_AT);
    expect(latest?.messageId).toBe("0102018d-example");
  });

  it("returns null when the partition has no item", async () => {
    const { repository, recorder } = setUp([{ Items: [] }]);

    expect(await repository.latestFor(ALICE)).toBeNull();
    expect(recorder.sent).toHaveLength(1);
  });

  it("rejects with a ValidationError naming the key when the item is invalid", async () => {
    const { repository } = setUp([{ Items: [{ ...EXAMPLE_ITEM, slotCount: 5 }] }]);

    const read: Promise<Notification | null> = repository.latestFor(ALICE);

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(`userId="${EXAMPLE_USER_ID}" sentAt="${EXAMPLE_SENT_AT}"`);
  });
});

describe("R12.2 / R12.3 / AP-08 record", () => {
  it("puts the mapped item with attribute_not_exists(sentAt) and returns true", async () => {
    const { repository, recorder } = setUp([{}]);

    expect(await repository.record(exampleNotification())).toBe(true);

    expect(recorder.sent).toEqual([
      {
        kind: "Put",
        input: { TableName: TABLE, Item: EXAMPLE_ITEM, ConditionExpression: "attribute_not_exists(sentAt)" },
      },
    ]);
  });

  it("returns false when the condition fails", async () => {
    const { repository, recorder } = setUp([conditionFailed()]);

    expect(await repository.record(exampleNotification())).toBe(false);
    expect(recorder.sent).toHaveLength(1);
  });

  it("rejects with any other error unchanged", async () => {
    const failure: Error = new Error("ProvisionedThroughputExceeded");
    const { repository } = setUp([failure]);

    await expect(repository.record(exampleNotification())).rejects.toBe(failure);
  });
});

describe("R13.1 / AP-11 listFor checks the limit before anything else", () => {
  it.each([0, 101, 1.5, -1, Number.NaN])("rejects limit %p before the cursor and sends nothing", async (limit: number) => {
    const { repository, recorder } = setUp([]);

    // A malformed cursor too: the limit's reason must win, as in the fake.
    const listing: Promise<Page<Notification>> = repository.listFor(ALICE, { limit, cursor: "%%%%" });

    await expect(listing).rejects.toBeInstanceOf(ValidationError);
    await expect(listing).rejects.toMatchObject({
      message: "Invalid page request",
      details: [`limit must be an integer from 1 to 100, got ${String(limit)}`],
    });
    expect(recorder.sent).toEqual([]);
  });
});

describe("R13.2 / AP-11 listFor checks the cursor before any request", () => {
  it.each([
    ["characters outside base64url", "%%%%", "cursor is not base64url"],
    ["plain text", "not-a-cursor", "cursor is not JSON"],
    ["another user's cursor", cursorFor({ userId: BOB.value, sentAt: EXAMPLE_SENT_AT }), "cursor was not issued for this user"],
  ])("rejects %s with its reason and sends nothing", async (_: string, cursor: string, reason: string) => {
    const { repository, recorder } = setUp([]);

    const listing: Promise<Page<Notification>> = repository.listFor(ALICE, { limit: 20, cursor });

    await expect(listing).rejects.toBeInstanceOf(ValidationError);
    await expect(listing).rejects.toMatchObject({ message: "Invalid page request", details: [reason] });
    expect(recorder.sent).toEqual([]);
  });
});

describe("R13.3 / R13.4 / AP-11 listFor reads one page", () => {
  it("sends one Query with Limit and no ExclusiveStartKey for the first page", async () => {
    const { repository, recorder } = setUp([{ Items: [EXAMPLE_ITEM, OLDER_ITEM] }]);

    const page: Page<Notification> = await repository.listFor(ALICE, { limit: 20 });

    expect(recorder.sent).toEqual([{ kind: "Query", input: { ...ALICE_QUERY, Limit: 20 } }]);
    // In the reply's order: DynamoDB has already sorted newest first.
    expect(sentAts(page)).toEqual([EXAMPLE_SENT_AT, "2026-12-20T07:00:00.000Z"]);
    expect(page.nextCursor).toBeNull();
  });

  it("passes the cursor's key as ExclusiveStartKey", async () => {
    const { repository, recorder } = setUp([{ Items: [OLDER_ITEM] }]);

    await repository.listFor(ALICE, { limit: 1, cursor: cursorFor(EXAMPLE_KEY) });

    expect(recorder.sent).toEqual([
      { kind: "Query", input: { ...ALICE_QUERY, Limit: 1, ExclusiveStartKey: EXAMPLE_KEY } },
    ]);
  });

  it("returns the cursor of LastEvaluatedKey as nextCursor, and sends no second Query", async () => {
    const { repository, recorder } = setUp([{ Items: [EXAMPLE_ITEM], LastEvaluatedKey: EXAMPLE_KEY }]);

    const page: Page<Notification> = await repository.listFor(ALICE, { limit: 1 });

    // The literal is the fake's cursor for this key (notificationHistoryKeys.test.ts).
    expect(page.nextCursor).toBe(
      "eyJ1c2VySWQiOiI4YzFmMmU5YS0zYjRkLTRhNmUtOWYxMC0yZDdjNWI4ZTFhMjMiLCJzZW50QXQiOiIyMDI2LTEyLTI0VDEwOjE1OjA5LjQxMloifQ",
    );
    expect(recorder.sent).toHaveLength(1);
  });

  it("returns an empty page with a cursor when DynamoDB stops at the limit with nothing listed", async () => {
    const { repository } = setUp([{ Items: [], LastEvaluatedKey: EXAMPLE_KEY }]);

    const page: Page<Notification> = await repository.listFor(ALICE, { limit: 1 });

    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBe(cursorFor(EXAMPLE_KEY));
  });

  it.each([
    ["without sentAt", { userId: EXAMPLE_USER_ID }],
    ["with a number sentAt", { userId: EXAMPLE_USER_ID, sentAt: 1 }],
    ["with a number userId", { userId: 1, sentAt: EXAMPLE_SENT_AT }],
  ])("rejects a LastEvaluatedKey %s instead of issuing a cursor from it", async (_: string, key: Record<string, unknown>) => {
    const { repository } = setUp([{ Items: [EXAMPLE_ITEM], LastEvaluatedKey: key }]);

    await expect(repository.listFor(ALICE, { limit: 1 })).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects with a ValidationError naming the key when a listed item is invalid", async () => {
    const { repository } = setUp([{ Items: [EXAMPLE_ITEM, { ...OLDER_ITEM, deliveryStatus: "queued" }] }]);

    const listing: Promise<Page<Notification>> = repository.listFor(ALICE, { limit: 20 });

    await expect(listing).rejects.toBeInstanceOf(ValidationError);
    await expect(listing).rejects.toThrow(`userId="${EXAMPLE_USER_ID}" sentAt="2026-12-20T07:00:00.000Z"`);
  });
});
