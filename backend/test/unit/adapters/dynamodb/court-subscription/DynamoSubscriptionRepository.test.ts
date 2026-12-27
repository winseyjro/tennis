// Request shapes of DynamoSubscriptionRepository (AP-04, AP-12, AP-13), with the Recording_Client (design D12). The
// behaviour against a real table is checked by the contract run on DynamoDB Local.
import { DynamoSubscriptionRepository } from "../../../../../src/adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { DynamoTable } from "../../../../../src/adapters/dynamodb/DynamoTable";
import { CourtDayHour } from "../../../../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { recordingClient, type RecordingClient, type Reply } from "../recordingClient";
import { EXAMPLE_ITEM, EXAMPLE_KEY, EXAMPLE_USER } from "./exampleItem";

const TABLE: string = "court-subscription-test";
const OTHER_USER: string = "0b6f4c1e-8d2a-4f3b-9c5d-7e8f9a0b1c2d";

// A new instance on every call, so the cases only pass if the repository compares keys by value.
function key(value: string): CourtDayHour {
  return CourtDayHour.parse(value);
}

function setUp(replies: readonly Reply[]): RecordingClient & { repository: DynamoSubscriptionRepository } {
  const recording: RecordingClient = recordingClient(replies);
  return { ...recording, repository: new DynamoSubscriptionRepository(new DynamoTable(recording.client, TABLE)) };
}

function row(courtDayHour: string, userId: string): Record<string, unknown> {
  return { courtDayHour, userId };
}

describe("R10.1 / AP-04 userIdsFor queries one partition of the table", () => {
  it("sends a Query on the key's partition with no index and no projection (D6)", async () => {
    const { repository, sent } = setUp([{ Items: [EXAMPLE_ITEM] }]);

    await repository.userIdsFor(key(EXAMPLE_KEY));

    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe("Query");
    expect(sent[0]?.input).toEqual({
      TableName: TABLE,
      KeyConditionExpression: "courtDayHour = :key",
      ExpressionAttributeValues: { ":key": EXAMPLE_KEY },
    });
    expect(sent[0]?.input).not.toHaveProperty("IndexName");
    expect(sent[0]?.input).not.toHaveProperty("ProjectionExpression");
  });

  it("returns the user of every item over every result page, as UserIds", async () => {
    const { repository, sent } = setUp([
      { Items: [EXAMPLE_ITEM], LastEvaluatedKey: EXAMPLE_ITEM },
      { Items: [row(EXAMPLE_KEY, OTHER_USER)] },
    ]);

    const users: readonly UserId[] = await repository.userIdsFor(key(EXAMPLE_KEY));

    expect(users.every((user: UserId) => user instanceof UserId)).toBe(true);
    expect(users.map((user: UserId) => user.value)).toEqual([EXAMPLE_USER, OTHER_USER]);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.input["ExclusiveStartKey"]).toEqual(EXAMPLE_ITEM);
  });

  it("returns nothing for an empty partition", async () => {
    const { repository } = setUp([{ Items: [] }]);

    await expect(repository.userIdsFor(key(EXAMPLE_KEY))).resolves.toEqual([]);
  });

  it("rejects with a ValidationError naming the key when an item fails the schema (rule 3)", async () => {
    const { repository } = setUp([{ Items: [{ ...EXAMPLE_ITEM, extra: "x" }] }]);

    const read: Promise<readonly UserId[]> = repository.userIdsFor(key(EXAMPLE_KEY));

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(`courtDayHour="${EXAMPLE_KEY}"`);
  });
});

describe("R10.2 / AP-12 keysFor queries the SubscriptionsByUser index", () => {
  it("sends a Query on the index for the user", async () => {
    const { repository, sent } = setUp([{ Items: [EXAMPLE_ITEM] }]);

    await repository.keysFor(UserId.of(EXAMPLE_USER));

    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe("Query");
    expect(sent[0]?.input).toEqual({
      TableName: TABLE,
      IndexName: "SubscriptionsByUser",
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": EXAMPLE_USER },
    });
  });

  it("returns the key of every item over every result page, as CourtDayHours", async () => {
    const { repository, sent } = setUp([
      { Items: [EXAMPLE_ITEM], LastEvaluatedKey: EXAMPLE_ITEM },
      { Items: [row("court-2-b#6#9", EXAMPLE_USER)] },
    ]);

    const keys: readonly CourtDayHour[] = await repository.keysFor(UserId.of(EXAMPLE_USER));

    expect(keys.every((k: CourtDayHour) => k instanceof CourtDayHour)).toBe(true);
    expect(keys.map((k: CourtDayHour) => k.toString())).toEqual([EXAMPLE_KEY, "court-2-b#6#9"]);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.input["ExclusiveStartKey"]).toEqual(EXAMPLE_ITEM);
  });

  it("rejects with a ValidationError naming the key when an item fails the schema (rule 3)", async () => {
    const { repository } = setUp([{ Items: [row("highbury-tennis#0#09", EXAMPLE_USER)] }]);

    const read: Promise<readonly CourtDayHour[]> = repository.keysFor(UserId.of(EXAMPLE_USER));

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(`courtDayHour="highbury-tennis#0#09"`);
  });
});

describe("R10.3 / AP-13 apply with a key in both add and remove", () => {
  it("rejects with the fake's ValidationError and sends no request", async () => {
    // No replies: any request would also fail with "No reply left".
    const { repository, sent } = setUp([]);

    const error: unknown = await repository
      .apply(
        UserId.of(EXAMPLE_USER),
        [key("highbury-tennis#2#11"), key("highbury-tennis#2#12")],
        [key("highbury-tennis#2#12"), key("highbury-tennis#2#10")],
      )
      .then(
        () => undefined,
        (rejected: unknown) => rejected,
      );

    expect(error).toBeInstanceOf(ValidationError);
    // The message and details of InMemorySubscriptionRepository, so the two reject alike.
    expect((error as ValidationError).message).toBe(
      `Subscription keys both added and removed for user ${EXAMPLE_USER}`,
    );
    expect((error as ValidationError).details).toEqual(["highbury-tennis#2#12 is in both add and remove"]);
    expect(sent).toEqual([]);
  });
});

describe("R10.4, R10.6 / AP-13 apply writes one BatchWriteItem request per row", () => {
  it("sends nothing for two empty lists", async () => {
    const { repository, sent } = setUp([]);

    await repository.apply(UserId.of(EXAMPLE_USER), [], []);

    expect(sent).toEqual([]);
  });

  it("sends one put per added key and one delete per removed key, for that user", async () => {
    const { repository, sent } = setUp([{}]);

    await repository.apply(
      UserId.of(EXAMPLE_USER),
      [key("highbury-tennis#0#10"), key("highbury-tennis#0#11")],
      [key("court-2-b#6#9")],
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe("BatchWrite");
    expect(sent[0]?.input).toEqual({
      RequestItems: {
        [TABLE]: [
          { PutRequest: { Item: row("highbury-tennis#0#10", EXAMPLE_USER) } },
          { PutRequest: { Item: row("highbury-tennis#0#11", EXAMPLE_USER) } },
          { DeleteRequest: { Key: row("court-2-b#6#9", EXAMPLE_USER) } },
        ],
      },
    });
  });

  it("removes repeats from each list by key value (D7)", async () => {
    // BatchWriteItem rejects two requests for one key in a batch, and the fake accepts repeats, so the adapter
    // keeps one request per key.
    const { repository, sent } = setUp([{}]);

    await repository.apply(
      UserId.of(EXAMPLE_USER),
      [key("highbury-tennis#0#10"), key("highbury-tennis#0#11"), key("highbury-tennis#0#10")],
      [key("court-2-b#6#9"), key("court-2-b#6#9")],
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]?.input).toEqual({
      RequestItems: {
        [TABLE]: [
          { PutRequest: { Item: row("highbury-tennis#0#10", EXAMPLE_USER) } },
          { PutRequest: { Item: row("highbury-tennis#0#11", EXAMPLE_USER) } },
          { DeleteRequest: { Key: row("court-2-b#6#9", EXAMPLE_USER) } },
        ],
      },
    });
  });

  it("sends only deletes when nothing is added", async () => {
    const { repository, sent } = setUp([{}]);

    await repository.apply(UserId.of(EXAMPLE_USER), [], [key(EXAMPLE_KEY)]);

    expect(sent[0]?.input).toEqual({ RequestItems: { [TABLE]: [{ DeleteRequest: { Key: EXAMPLE_ITEM } }] } });
  });
});
