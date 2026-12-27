// Checks the DynamoDB Local harness itself (D17), so a broken harness shows up here and not as a confusing failure in
// the repository tests.
import { DescribeTableCommand, type DescribeTableCommandOutput } from "@aws-sdk/client-dynamodb";
import { GetCommand, type GetCommandOutput, type DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  COURT_AVAILABILITY_FIXTURE,
  createTable,
  deleteTable,
  localDocumentClient,
  localEndpoint,
  readTableFixture,
  type TableFixture,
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

  async function newTable(): Promise<string> {
    const tableName: string = await createTable(client, "harness", fixture);
    created.push(tableName);
    return tableName;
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
});
