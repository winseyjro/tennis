import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import type { UpdateCommandInput } from "@aws-sdk/lib-dynamodb";

import { DynamoTable } from "../../../../src/adapters/dynamodb/DynamoTable";
import { recordingClient, type Reply, type SentCommand } from "./recordingClient";

const TABLE: string = "court-availability-test";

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

// ---------------------------------------------------------------------------------------------------------------
// S04: get, update, queryPage and batchWrite (design D2, D3).
// ---------------------------------------------------------------------------------------------------------------

function conditionFailed(): ConditionalCheckFailedException {
  return new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} });
}

describe("S04 R1.1 DynamoTable.get reads one item, eventually consistent", () => {
  it("sends one Get with the table name and key, and no ConsistentRead", async () => {
    const { client, sent } = recordingClient([{ Item: { ...item("10:00"), spaces: 2 } }]);

    const got: Record<string, unknown> | undefined = await new DynamoTable(client, TABLE).get(item("10:00"));

    expect(got).toEqual({ ...item("10:00"), spaces: 2 });
    expect(sent).toEqual([{ kind: "Get", input: { TableName: TABLE, Key: item("10:00") } }]);
  });

  it("returns undefined when there is no item", async () => {
    const { client } = recordingClient([{}]);

    await expect(new DynamoTable(client, TABLE).get(item("10:00"))).resolves.toBeUndefined();
  });

  it("lets a client error propagate unchanged", async () => {
    const failure: Error = new Error("throttled");
    const { client } = recordingClient([failure]);

    await expect(new DynamoTable(client, TABLE).get(item("10:00"))).rejects.toBe(failure);
  });
});

describe("S04 R1.2-R1.4 DynamoTable.update turns a failed guard into false", () => {
  const GUARDED: Omit<UpdateCommandInput, "TableName"> = {
    Key: item("10:00"),
    UpdateExpression: "SET available = :false",
    ConditionExpression: "attribute_exists(courtDate) AND available = :true",
    ExpressionAttributeValues: { ":false": false, ":true": true },
  };
  const UNGUARDED: Omit<UpdateCommandInput, "TableName"> = {
    Key: item("10:00"),
    UpdateExpression: "SET available = :false",
    ExpressionAttributeValues: { ":false": false },
  };

  it("R1.2 sends one Update with the table name and the input unchanged, and resolves true", async () => {
    const { client, sent } = recordingClient([{}]);

    await expect(new DynamoTable(client, TABLE).update(GUARDED)).resolves.toBe(true);

    expect(sent).toEqual([{ kind: "Update", input: { ...GUARDED, TableName: TABLE } }]);
  });

  it("R1.3 resolves false when the condition the caller asked for fails", async () => {
    const { client } = recordingClient([conditionFailed()]);

    await expect(new DynamoTable(client, TABLE).update(GUARDED)).resolves.toBe(false);
  });

  it("R1.4 rejects with ConditionalCheckFailedException when no condition was asked for", async () => {
    const failure: ConditionalCheckFailedException = conditionFailed();
    const { client } = recordingClient([failure]);

    await expect(new DynamoTable(client, TABLE).update(UNGUARDED)).rejects.toBe(failure);
  });

  it("R1.4 lets any other error propagate unchanged", async () => {
    const failure: Error = new Error("ProvisionedThroughputExceededException");
    const { client } = recordingClient([failure]);

    await expect(new DynamoTable(client, TABLE).update(GUARDED)).rejects.toBe(failure);
  });
});

describe("S04 R1.5 DynamoTable.put with a condition", () => {
  const ITEM: Record<string, unknown> = { ...item("10:00"), available: true };
  const CONDITION = { ConditionExpression: "attribute_not_exists(startTime)" } as const;

  it("passes the condition through and resolves true", async () => {
    const { client, sent } = recordingClient([{}]);

    await expect(new DynamoTable(client, TABLE).put(ITEM, CONDITION)).resolves.toBe(true);

    expect(sent).toEqual([{ kind: "Put", input: { TableName: TABLE, Item: ITEM, ...CONDITION } }]);
  });

  it("resolves false when the condition fails", async () => {
    const { client } = recordingClient([conditionFailed()]);

    await expect(new DynamoTable(client, TABLE).put(ITEM, CONDITION)).resolves.toBe(false);
  });

  it("rejects with ConditionalCheckFailedException when no condition was asked for", async () => {
    const failure: ConditionalCheckFailedException = conditionFailed();
    const { client } = recordingClient([failure]);

    await expect(new DynamoTable(client, TABLE).put(ITEM)).rejects.toBe(failure);
  });
});

describe("S04 R2 DynamoTable.queryPage reads exactly one page", () => {
  it("R2.1 sends one Query with the input, Limit and no ExclusiveStartKey when no startKey is given", async () => {
    const { client, sent } = recordingClient([{ Items: [item("10:00")] }]);

    await new DynamoTable(client, TABLE).queryPage({ ...BY_COURT_DATE, ScanIndexForward: false }, { limit: 3 });

    expect(sent).toEqual([
      { kind: "Query", input: { ...BY_COURT_DATE, ScanIndexForward: false, TableName: TABLE, Limit: 3 } },
    ]);
  });

  it("R2.1 passes startKey as ExclusiveStartKey", async () => {
    const { client, sent } = recordingClient([{ Items: [] }]);

    await new DynamoTable(client, TABLE).queryPage(BY_COURT_DATE, { limit: 1, startKey: item("09:00") });

    expect(sent[0]?.input).toEqual({ ...BY_COURT_DATE, TableName: TABLE, Limit: 1, ExclusiveStartKey: item("09:00") });
  });

  it("R2.2, R2.3 returns the items in reply order and LastEvaluatedKey, without reading on", async () => {
    // Only one reply is scripted, so a second request would fail with "No reply left".
    const { client, sent } = recordingClient([
      { Items: [item("11:00"), item("10:00")], LastEvaluatedKey: item("10:00") },
    ]);

    const page = await new DynamoTable(client, TABLE).queryPage(BY_COURT_DATE, { limit: 2 });

    expect(page).toEqual({ items: [item("11:00"), item("10:00")], lastEvaluatedKey: item("10:00") });
    expect(sent).toHaveLength(1);
  });

  it("R2.2 returns no items and lastEvaluatedKey undefined for a reply with neither", async () => {
    const { client } = recordingClient([{}]);

    await expect(new DynamoTable(client, TABLE).queryPage(BY_COURT_DATE, { limit: 5 })).resolves.toEqual({
      items: [],
      lastEvaluatedKey: undefined,
    });
  });

  it("lets a client error propagate unchanged", async () => {
    const failure: Error = new Error("throttled");
    const { client } = recordingClient([failure]);

    await expect(new DynamoTable(client, TABLE).queryPage(BY_COURT_DATE, { limit: 1 })).rejects.toBe(failure);
  });
});

// --- batchWrite ---

type WriteRequest = Record<string, unknown>;

function putOf(n: number): Record<string, unknown> {
  return { pk: `p${n}`, sk: "x" };
}

function deleteOf(n: number): Record<string, unknown> {
  return { pk: `d${n}`, sk: "x" };
}

function putRequest(n: number): WriteRequest {
  return { PutRequest: { Item: putOf(n) } };
}

function deleteRequest(n: number): WriteRequest {
  return { DeleteRequest: { Key: deleteOf(n) } };
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_: unknown, i: number) => i);
}

function requestsOf(command: SentCommand | undefined): WriteRequest[] {
  const items = command?.input["RequestItems"] as Record<string, WriteRequest[]> | undefined;
  return items?.[TABLE] ?? [];
}

/** A table with an instant, recording `sleep` and a fixed `random`, so delays are exact and tests don't wait. */
function batchTable(replies: readonly Reply[], random: number = 0.5): {
  table: DynamoTable;
  sent: SentCommand[];
  delays: number[];
} {
  const { client, sent } = recordingClient(replies);
  const delays: number[] = [];
  const table: DynamoTable = new DynamoTable(client, TABLE, {
    sleep: async (ms: number): Promise<void> => {
      delays.push(ms);
    },
    random: (): number => random,
  });
  return { table, sent, delays };
}

function unprocessed(requests: readonly WriteRequest[]): Record<string, unknown> {
  return { UnprocessedItems: { [TABLE]: [...requests] } };
}

describe("S04 R3 DynamoTable.batchWrite chunks and retries (D3)", () => {
  it("R3.1 sends nothing for empty lists", async () => {
    const { table, sent } = batchTable([]);

    await table.batchWrite([], []);

    expect(sent).toEqual([]);
  });

  it("R3.2 sends puts then deletes in one RequestItems entry for the table", async () => {
    const { table, sent } = batchTable([{}]);

    await table.batchWrite([putOf(0), putOf(1)], [deleteOf(0)]);

    expect(sent).toEqual([
      {
        kind: "BatchWrite",
        input: { RequestItems: { [TABLE]: [putRequest(0), putRequest(1), deleteRequest(0)] } },
      },
    ]);
  });

  it.each([
    [1, [1]],
    [25, [25]],
    [26, [25, 1]],
    [51, [25, 25, 1]],
  ])("R3.2 splits %i requests into chunks of %j, in order", async (count: number, sizes: number[]) => {
    const puts: Record<string, unknown>[] = range(Math.ceil(count / 2)).map(putOf);
    const deletes: Record<string, unknown>[] = range(Math.floor(count / 2)).map(deleteOf);
    const { table, sent } = batchTable(sizes.map(() => ({})));

    await table.batchWrite(puts, deletes);

    expect(sent.map((command: SentCommand) => requestsOf(command).length)).toEqual(sizes);
    const all: WriteRequest[] = sent.flatMap((command: SentCommand) => requestsOf(command));
    expect(all).toEqual([...puts.map((_, i: number) => putRequest(i)), ...deletes.map((_, i: number) => deleteRequest(i))]);
  });

  it("treats an UnprocessedItems map without the table, or an empty list, as all processed", async () => {
    const { table, sent } = batchTable([{ UnprocessedItems: {} }, { UnprocessedItems: { [TABLE]: [] } }]);

    await table.batchWrite(range(30).map(putOf), []);

    expect(sent).toHaveLength(2);
  });

  it("R3.3 resends exactly the unprocessed requests after a jittered, doubling wait", async () => {
    const { table, sent, delays } = batchTable([
      unprocessed([putRequest(1), putRequest(2)]),
      unprocessed([putRequest(2)]),
      {},
    ]);

    await table.batchWrite([putOf(0), putOf(1), putOf(2)], []);

    expect(sent.map((command: SentCommand) => requestsOf(command))).toEqual([
      [putRequest(0), putRequest(1), putRequest(2)],
      [putRequest(1), putRequest(2)],
      [putRequest(2)],
    ]);
    // random() = 0.5: 0.5 × 50 and 0.5 × 100.
    expect(delays).toEqual([25, 50]);
  });

  // The 1 s cap is never reached within 6 attempts (the 5th wait is 800 ms before jitter); it bounds the formula
  // only if MAX_ATTEMPTS grows.
  it("R3.3 multiplies each doubling wait by random()", async () => {
    const replies: Reply[] = [...range(5).map(() => unprocessed([putRequest(0)])), {}];
    const { table, delays } = batchTable(replies, 0.999);

    await table.batchWrite([putOf(0)], []);

    // Rounded to 0.01 ms, because 0.999 × 50 isn't exact in floating point.
    expect(delays.map((ms: number) => Math.round(ms * 100) / 100)).toEqual([49.95, 99.9, 199.8, 399.6, 799.2]);
  });

  it("R3.3 succeeds when the 6th request clears the chunk", async () => {
    const replies: Reply[] = [...range(5).map(() => unprocessed([putRequest(0)])), {}];
    const { table, sent, delays } = batchTable(replies);

    await expect(table.batchWrite([putOf(0)], [])).resolves.toBeUndefined();

    expect(sent).toHaveLength(6);
    expect(delays).toEqual([25, 50, 100, 200, 400]);
  });

  it("R3.4 rejects after 6 requests, naming the table, the count left and the attempts, and stops", async () => {
    const replies: Reply[] = range(6).map(() => unprocessed([putRequest(3), putRequest(4)]));
    const { table, sent, delays } = batchTable(replies);

    // 30 requests: the first chunk of 25 never clears, so the second chunk is never sent.
    const write: Promise<void> = table.batchWrite(range(30).map(putOf), []);

    await expect(write).rejects.toThrow(
      `BatchWriteItem on ${TABLE} left 2 of 25 requests unprocessed after 6 attempts`,
    );
    expect(sent).toHaveLength(6);
    expect(delays).toHaveLength(5);
  });

  it("R3.4 later chunks start their own attempt count", async () => {
    const replies: Reply[] = [unprocessed([putRequest(0)]), {}, unprocessed([putRequest(25)]), {}];
    const { table, delays } = batchTable(replies);

    await table.batchWrite(range(26).map(putOf), []);

    expect(delays).toEqual([25, 25]);
  });

  it("R3.5 lets a client error propagate unchanged and sends nothing more", async () => {
    const failure: Error = new Error("ProvisionedThroughputExceededException");
    const { table, sent } = batchTable([failure, {}]);

    await expect(table.batchWrite(range(30).map(putOf), [])).rejects.toBe(failure);
    expect(sent).toHaveLength(1);
  });

  it("R3.6 waits with a real timer when no sleep is given", async () => {
    const { client, sent } = recordingClient([unprocessed([putRequest(0)]), {}]);
    // random() = 0 makes the real wait 0 ms, so the default timer runs without slowing the test.
    const table: DynamoTable = new DynamoTable(client, TABLE, { random: (): number => 0 });

    await table.batchWrite([putOf(0)], []);

    expect(sent).toHaveLength(2);
  });

  it("R3.6 defaults random to Math.random", async () => {
    const { client } = recordingClient([unprocessed([putRequest(0)]), {}]);
    const delays: number[] = [];
    const spy = jest.spyOn(Math, "random").mockReturnValue(0.2);
    try {
      const table: DynamoTable = new DynamoTable(client, TABLE, {
        sleep: async (ms: number): Promise<void> => {
          delays.push(ms);
        },
      });
      await table.batchWrite([putOf(0)], []);
    } finally {
      spy.mockRestore();
    }
    expect(delays).toEqual([10]);
  });
});
