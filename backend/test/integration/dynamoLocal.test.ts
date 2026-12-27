// Checks the DynamoDB Local harness itself (D17), so a broken harness shows up here and not as a confusing failure in
// the repository tests.
import {
  DescribeTableCommand,
  type DescribeTableCommandOutput,
  type GlobalSecondaryIndexDescription,
  type TableDescription,
} from "@aws-sdk/client-dynamodb";
import { GetCommand, type GetCommandOutput, type DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  COURT_AVAILABILITY_FIXTURE,
  COURT_SUBSCRIPTION_FIXTURE,
  createTable,
  deleteTable,
  localDocumentClient,
  localEndpoint,
  NOTIFICATION_HISTORY_FIXTURE,
  readTableFixture,
  type TableFixture,
  USER_PREFERENCES_FIXTURE,
} from "./dynamoLocal";

describe("DynamoDB Local harness", () => {
  const fixture: TableFixture = readTableFixture(COURT_AVAILABILITY_FIXTURE);
  let client: DynamoDBDocumentClient;
  const created: string[] = [];

  beforeAll(() => {
    client = localDocumentClient();
  });

  afterAll(async () => {
    for (const tableName of created) await deleteTable(client, tableName);
    client.destroy();
  });

  async function newTable(from: TableFixture = fixture): Promise<string> {
    const tableName: string = await createTable(client, "harness", from);
    created.push(tableName);
    return tableName;
  }

  async function describeTable(tableName: string): Promise<TableDescription | undefined> {
    const { Table: table }: DescribeTableCommandOutput = await client.send(
      new DescribeTableCommand({ TableName: tableName }),
    );
    return table;
  }

  /** Only the index fields a fixture names; DescribeTable adds status, sizes and ARNs. */
  function indexShape(index: GlobalSecondaryIndexDescription): Record<string, unknown> {
    return {
      IndexName: index.IndexName,
      KeySchema: index.KeySchema,
      Projection: { ProjectionType: index.Projection?.ProjectionType },
    };
  }

  /** The created table matches `from` in everything a fixture states, and has nothing a fixture leaves out. */
  async function expectTableFrom(tableName: string, from: TableFixture): Promise<void> {
    const table: TableDescription | undefined = await describeTable(tableName);
    expect(table?.KeySchema).toEqual(from.KeySchema);
    expect(table?.AttributeDefinitions).toEqual(expect.arrayContaining(from.AttributeDefinitions));
    expect(table?.AttributeDefinitions).toHaveLength(from.AttributeDefinitions.length);
    if (from.StreamViewType === undefined) {
      expect(table?.StreamSpecification?.StreamEnabled ?? false).toBe(false);
      expect(table?.LatestStreamArn).toBeUndefined();
    } else {
      expect(table?.StreamSpecification).toEqual({ StreamEnabled: true, StreamViewType: from.StreamViewType });
    }
    expect((table?.GlobalSecondaryIndexes ?? []).map(indexShape)).toEqual(from.GlobalSecondaryIndexes ?? []);
  }

  it("R15.2 the endpoint is DynamoDB Local on 127.0.0.1", () => {
    expect(localEndpoint()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("R11.6 / D17 the table fixture is the CourtAvailability key schema and stream view type", () => {
    expect(fixture).toStrictEqual({
      KeySchema: [
        { AttributeName: "courtDate", KeyType: "HASH" },
        { AttributeName: "startTime", KeyType: "RANGE" },
      ],
      AttributeDefinitions: [
        { AttributeName: "courtDate", AttributeType: "S" },
        { AttributeName: "startTime", AttributeType: "S" },
      ],
      StreamViewType: "NEW_AND_OLD_IMAGES",
    });
  });

  it("R15.3 creates a table from the fixture with its key schema, attributes and stream", async () => {
    const tableName: string = await newTable();
    const { Table: table }: DescribeTableCommandOutput = await client.send(
      new DescribeTableCommand({ TableName: tableName }),
    );
    expect(table?.KeySchema).toEqual(fixture.KeySchema);
    expect(table?.AttributeDefinitions).toEqual(expect.arrayContaining(fixture.AttributeDefinitions));
    expect(table?.AttributeDefinitions).toHaveLength(fixture.AttributeDefinitions.length);
    expect(table?.StreamSpecification).toEqual({ StreamEnabled: true, StreamViewType: fixture.StreamViewType });
  });

  it("R15.3 gives every table a unique name", async () => {
    expect(await newTable()).not.toBe(await newTable());
  });

  it("R15.3 writes and reads an item with the fake credentials", async () => {
    const tableName: string = await newTable();
    const item: Record<string, unknown> = { courtDate: "harness#2026-12-27", startTime: "10:00", spaces: 2 };
    await client.send(new PutCommand({ TableName: tableName, Item: item }));
    const { Item: read }: GetCommandOutput = await client.send(
      new GetCommand({ TableName: tableName, Key: { courtDate: "harness#2026-12-27", startTime: "10:00" } }),
    );
    expect(read).toStrictEqual(item);
  });

  it("R16.3 creates no stream when the fixture names no stream view type", async () => {
    const streamless: TableFixture = {
      KeySchema: [{ AttributeName: "userId", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "userId", AttributeType: "S" }],
    };
    const table: TableDescription | undefined = await describeTable(await newTable(streamless));
    expect(table?.StreamSpecification?.StreamEnabled ?? false).toBe(false);
    expect(table?.LatestStreamArn).toBeUndefined();
  });

  it("R16.3 creates every global secondary index the fixture lists, checked with DescribeTable", async () => {
    const indexed: TableFixture = {
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
      AttributeDefinitions: [
        { AttributeName: "pk", AttributeType: "S" },
        { AttributeName: "sk", AttributeType: "S" },
      ],
      // A stream too, so this case checks only the index and not the streamless path.
      StreamViewType: "KEYS_ONLY",
      GlobalSecondaryIndexes: [
        {
          IndexName: "BySk",
          KeySchema: [
            { AttributeName: "sk", KeyType: "HASH" },
            { AttributeName: "pk", KeyType: "RANGE" },
          ],
          Projection: { ProjectionType: "KEYS_ONLY" },
        },
      ],
    };
    const table: TableDescription | undefined = await describeTable(await newTable(indexed));
    expect((table?.GlobalSecondaryIndexes ?? []).map(indexShape)).toEqual([
      {
        IndexName: "BySk",
        KeySchema: [
          { AttributeName: "sk", KeyType: "HASH" },
          { AttributeName: "pk", KeyType: "RANGE" },
        ],
        Projection: { ProjectionType: "KEYS_ONLY" },
      },
    ]);
  });

  // DATA_MODEL.md §3.1 to §3.4, written out here so a fixture edit that drifts from the data model fails.
  const tableFixtures: readonly { name: string; file: () => string; definition: TableFixture }[] = [
    {
      name: "court-availability.json (S02 table, unchanged)",
      file: () => COURT_AVAILABILITY_FIXTURE,
      definition: {
        KeySchema: [
          { AttributeName: "courtDate", KeyType: "HASH" },
          { AttributeName: "startTime", KeyType: "RANGE" },
        ],
        AttributeDefinitions: [
          { AttributeName: "courtDate", AttributeType: "S" },
          { AttributeName: "startTime", AttributeType: "S" },
        ],
        StreamViewType: "NEW_AND_OLD_IMAGES",
      },
    },
    {
      name: "user-preferences.json",
      file: () => USER_PREFERENCES_FIXTURE,
      definition: {
        KeySchema: [{ AttributeName: "userId", KeyType: "HASH" }],
        AttributeDefinitions: [{ AttributeName: "userId", AttributeType: "S" }],
        StreamViewType: "NEW_AND_OLD_IMAGES",
      },
    },
    {
      name: "court-subscription.json",
      file: () => COURT_SUBSCRIPTION_FIXTURE,
      definition: {
        KeySchema: [
          { AttributeName: "courtDayHour", KeyType: "HASH" },
          { AttributeName: "userId", KeyType: "RANGE" },
        ],
        AttributeDefinitions: [
          { AttributeName: "courtDayHour", AttributeType: "S" },
          { AttributeName: "userId", AttributeType: "S" },
        ],
        GlobalSecondaryIndexes: [
          {
            IndexName: "SubscriptionsByUser",
            KeySchema: [
              { AttributeName: "userId", KeyType: "HASH" },
              { AttributeName: "courtDayHour", KeyType: "RANGE" },
            ],
            Projection: { ProjectionType: "KEYS_ONLY" },
          },
        ],
      },
    },
    {
      name: "notification-history.json",
      file: () => NOTIFICATION_HISTORY_FIXTURE,
      definition: {
        KeySchema: [
          { AttributeName: "userId", KeyType: "HASH" },
          { AttributeName: "sentAt", KeyType: "RANGE" },
        ],
        AttributeDefinitions: [
          { AttributeName: "userId", AttributeType: "S" },
          { AttributeName: "sentAt", AttributeType: "S" },
        ],
      },
    },
  ];

  describe.each(tableFixtures)("R16.4 table fixture $name", ({ file, definition }) => {
    it("parses to the DATA_MODEL.md §3 definition", () => {
      expect(readTableFixture(file())).toStrictEqual(definition);
    });

    it("R16.3 creates a table with its key schema, attributes, stream and indexes", async () => {
      const parsed: TableFixture = readTableFixture(file());
      await expectTableFrom(await newTable(parsed), parsed);
    });
  });
});
