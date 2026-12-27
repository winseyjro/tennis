import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";

import { DynamoTable } from "../../../../src/adapters/dynamodb/DynamoTable";

const TABLE: string = "court-availability-test";

interface SentCommand {
  readonly kind: string; // "Query", "Put", or the class name of anything else
  readonly input: Record<string, unknown>;
}

interface RecordingClient {
  readonly client: DynamoDBDocumentClient;
  readonly sent: SentCommand[];
}

/**
 * A real DynamoDBDocumentClient whose `send` is replaced by a recorder that answers with `replies` in order (an
 * Error reply rejects). It is a real instance because the SDK's paginateQuery checks `instanceof
 * DynamoDBDocumentClient`; only `send` is swapped, so no request is built or sent (D16: no aws-sdk-client-mock).
 * The endpoint and credentials are fake in case anything bypassed the recorder (R15.1).
 */
function recordingClient(replies: readonly (Record<string, unknown> | Error)[]): RecordingClient {
  const client: DynamoDBDocumentClient = DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region: "eu-west-2",
      endpoint: "http://127.0.0.1:9",
      credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
    }),
  );
  const sent: SentCommand[] = [];
  const pending: (Record<string, unknown> | Error)[] = [...replies];
  const send = async (command: { readonly input: Record<string, unknown> }): Promise<Record<string, unknown>> => {
    const kind: string =
      command instanceof QueryCommand ? "Query" : command instanceof PutCommand ? "Put" : command.constructor.name;
    // A copy, because paginateQuery reuses and mutates one input object across pages.
    sent.push({ kind, input: structuredClone(command.input) });
    const reply: Record<string, unknown> | Error | undefined = pending.shift();
    if (reply === undefined) throw new Error(`No reply left for ${kind}`);
    if (reply instanceof Error) throw reply;
    return { $metadata: {}, ...reply };
  };
  Object.assign(client, { send });
  return { client, sent };
}

const BY_COURT_DATE: { KeyConditionExpression: string; ExpressionAttributeValues: Record<string, unknown> } = {
  KeyConditionExpression: "courtDate = :courtDate",
  ExpressionAttributeValues: { ":courtDate": "highbury-tennis#2026-12-27" },
};

// A key-only item; also used as a LastEvaluatedKey.
function item(startTime: string): Record<string, unknown> {
  return { courtDate: "highbury-tennis#2026-12-27", startTime };
}

describe("DynamoTable", () => {
  it("keeps the table name it was given", () => {
    expect(new DynamoTable(recordingClient([]).client, TABLE).tableName).toBe(TABLE);
  });
});

describe("R7.3 / AP-01 DynamoTable.queryAll follows every result page (rule 5)", () => {
  it("sends one Query with the table name and the caller's input when there is one page", async () => {
    const { client, sent } = recordingClient([{ Items: [item("10:00"), item("11:00")] }]);

    const items: Record<string, unknown>[] = await new DynamoTable(client, TABLE).queryAll(BY_COURT_DATE);

    expect(items).toEqual([item("10:00"), item("11:00")]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe("Query");
    expect(sent[0]?.input).toEqual({ ...BY_COURT_DATE, TableName: TABLE });
    expect(sent[0]?.input["ExclusiveStartKey"]).toBeUndefined();
  });

  it("follows LastEvaluatedKey across pages and returns every item in page order", async () => {
    const { client, sent } = recordingClient([
      { Items: [item("07:00"), item("08:00")], LastEvaluatedKey: item("08:00") },
      { Items: [item("09:00")], LastEvaluatedKey: item("09:00") },
      { Items: [item("10:00")] },
    ]);

    const items: Record<string, unknown>[] = await new DynamoTable(client, TABLE).queryAll(BY_COURT_DATE);

    expect(items).toEqual([item("07:00"), item("08:00"), item("09:00"), item("10:00")]);
    expect(sent.map((command: SentCommand) => command.kind)).toEqual(["Query", "Query", "Query"]);
    expect(sent.map((command: SentCommand) => command.input["ExclusiveStartKey"])).toEqual([
      undefined,
      item("08:00"),
      item("09:00"),
    ]);
    for (const command of sent) {
      expect(command.input).toMatchObject({ ...BY_COURT_DATE, TableName: TABLE });
    }
  });

  it("treats a page without Items as no items", async () => {
    const { client } = recordingClient([{ LastEvaluatedKey: item("08:00") }, { Items: [item("09:00")] }]);

    await expect(new DynamoTable(client, TABLE).queryAll(BY_COURT_DATE)).resolves.toEqual([item("09:00")]);
  });

  it("returns an empty list for an empty court-day", async () => {
    const { client } = recordingClient([{ Items: [] }]);

    await expect(new DynamoTable(client, TABLE).queryAll(BY_COURT_DATE)).resolves.toEqual([]);
  });

  it("lets a client error propagate unchanged", async () => {
    const failure: Error = new Error("throttled");
    const { client } = recordingClient([{ Items: [item("07:00")], LastEvaluatedKey: item("07:00") }, failure]);

    await expect(new DynamoTable(client, TABLE).queryAll(BY_COURT_DATE)).rejects.toBe(failure);
  });
});

describe("R7.1 / AP-02 DynamoTable.put sends PutItem without a condition", () => {
  const ITEM: Record<string, unknown> = { ...item("10:00"), available: true, spaces: 2 };

  it("sends one Put with exactly the table name and the item, and resolves true", async () => {
    const { client, sent } = recordingClient([{}]);

    await expect(new DynamoTable(client, TABLE).put(ITEM)).resolves.toBe(true);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe("Put");
    expect(sent[0]?.input).toEqual({ TableName: TABLE, Item: ITEM });
    // AP-02 has no write guard (DATA_MODEL.md §4), so no condition may reach DynamoDB.
    expect(sent[0]?.input["ConditionExpression"]).toBeUndefined();
  });

  it("lets a client error propagate unchanged", async () => {
    const failure: Error = new Error("ProvisionedThroughputExceededException");
    const { client } = recordingClient([failure]);

    await expect(new DynamoTable(client, TABLE).put(ITEM)).rejects.toBe(failure);
  });
});
