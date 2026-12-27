import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  type BatchWriteCommandOutput,
  type DynamoDBDocumentClient,
  GetCommand,
  type GetCommandOutput,
  paginateQuery,
  PutCommand,
  type PutCommandInput,
  QueryCommand,
  type QueryCommandInput,
  type QueryCommandOutput,
  UpdateCommand,
  type UpdateCommandInput,
} from "@aws-sdk/lib-dynamodb";

/** A write guard for `put` (rule 4). AP-02 has none; AP-08 passes `attribute_not_exists(sentAt)`. */
export type PutCondition = Pick<
  PutCommandInput,
  "ConditionExpression" | "ExpressionAttributeNames" | "ExpressionAttributeValues"
> & { readonly ConditionExpression: string };

export interface DynamoTableOptions {
  /** Waits between batch retries. Only tests pass it, so retries run instantly. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** A number in [0, 1) for the retry jitter. Only tests pass it, so delays are exact. */
  readonly random?: () => number;
}

/** One page of a query (AP-07, AP-11). */
export interface QueryPage {
  readonly items: Record<string, unknown>[];
  /** Present whenever DynamoDB stopped at the limit, even when nothing follows. */
  readonly lastEvaluatedKey: Record<string, unknown> | undefined;
}

export interface QueryPageRequest {
  readonly limit: number;
  readonly startKey?: Record<string, unknown>;
}

// BatchWriteItem accepts at most 25 requests per call.
const BATCH_SIZE: number = 25;
// Design D3: 6 requests per chunk, full-jitter backoff from 50 ms doubling to a 1 s cap, so a chunk waits at most
// 50 + 100 + 200 + 400 + 800 ms = 1.55 s before giving up.
const MAX_ATTEMPTS: number = 6;
const BASE_DELAY_MS: number = 50;
const MAX_DELAY_MS: number = 1000;

type WriteRequest = NonNullable<BatchWriteCommandOutput["UnprocessedItems"]>[string][number];

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The shared DynamoDB behaviour every repository builds on (SOFTWARE_ARCHITECTURE.md §6.1). It knows the table name
 * and the SDK calls, and nothing about any table's attributes. Every read is eventually consistent (DATA_MODEL.md §6).
 */
export class DynamoTable {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(
    private readonly client: DynamoDBDocumentClient,
    readonly tableName: string,
    options: DynamoTableOptions = {},
  ) {
    this.sleep = options.sleep ?? realSleep;
    this.random = options.random ?? Math.random;
  }

  /** GetItem. undefined when there is no item. */
  async get(key: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    const output: GetCommandOutput = await this.client.send(new GetCommand({ TableName: this.tableName, Key: key }));
    return output.Item;
  }

  /** Every item over every result page (rule 5), in page order. For bounded patterns only. */
  async queryAll(input: Omit<QueryCommandInput, "TableName">): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    for await (const page of paginateQuery({ client: this.client }, { ...input, TableName: this.tableName })) {
      items.push(...(page.Items ?? []));
    }
    return items;
  }

  /**
   * Exactly one Query request. Unlike queryAll it never follows LastEvaluatedKey, so a `Limit` bounds what is read
   * (AP-07 reads one item, AP-11 one page).
   */
  async queryPage(
    input: Omit<QueryCommandInput, "TableName" | "Limit" | "ExclusiveStartKey">,
    page: QueryPageRequest,
  ): Promise<QueryPage> {
    const output: QueryCommandOutput = await this.client.send(
      new QueryCommand({
        ...input,
        TableName: this.tableName,
        Limit: page.limit,
        ...(page.startKey !== undefined && { ExclusiveStartKey: page.startKey }),
      }),
    );
    return { items: output.Items ?? [], lastEvaluatedKey: output.LastEvaluatedKey };
  }

  /** PutItem. Resolves false when `condition` fails, so a guard becomes a result (rule 4); other errors propagate. */
  async put(item: Record<string, unknown>, condition?: PutCondition): Promise<boolean> {
    try {
      await this.client.send(new PutCommand({ TableName: this.tableName, Item: item, ...condition }));
      return true;
    } catch (error: unknown) {
      if (condition !== undefined && error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  /**
   * UpdateItem. Resolves false only when `input` has a ConditionExpression and it failed (rule 4); without one, a
   * ConditionalCheckFailedException would be unexpected, so it propagates like any other error.
   */
  async update(input: Omit<UpdateCommandInput, "TableName">): Promise<boolean> {
    try {
      await this.client.send(new UpdateCommand({ ...input, TableName: this.tableName }));
      return true;
    } catch (error: unknown) {
      if (input.ConditionExpression !== undefined && error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  /**
   * BatchWriteItem: puts, then deletes, in chunks of 25 sent one after another (rule 7, design D3). A 200 reply can
   * still leave UnprocessedItems, which the SDK's own retries don't cover, so those are resent here with full-jitter
   * backoff. Rejects when a chunk is still unprocessed after 6 requests; later chunks are then not sent, and earlier
   * ones stay written, which is safe because every caller's writes are idempotent (DATA_MODEL.md AP-13).
   */
  async batchWrite(puts: readonly Record<string, unknown>[], deletes: readonly Record<string, unknown>[]): Promise<void> {
    const requests: WriteRequest[] = [
      ...puts.map((item: Record<string, unknown>): WriteRequest => ({ PutRequest: { Item: item } })),
      ...deletes.map((key: Record<string, unknown>): WriteRequest => ({ DeleteRequest: { Key: key } })),
    ];
    for (let start = 0; start < requests.length; start += BATCH_SIZE) {
      await this.writeChunk(requests.slice(start, start + BATCH_SIZE));
    }
  }

  private async writeChunk(chunk: WriteRequest[]): Promise<void> {
    let pending: WriteRequest[] = chunk;
    for (let attempt = 1; ; attempt += 1) {
      const output: BatchWriteCommandOutput = await this.client.send(
        new BatchWriteCommand({ RequestItems: { [this.tableName]: pending } }),
      );
      pending = output.UnprocessedItems?.[this.tableName] ?? [];
      if (pending.length === 0) return;
      if (attempt === MAX_ATTEMPTS) {
        throw new Error(
          `BatchWriteItem on ${this.tableName} left ${pending.length} of ${chunk.length} requests unprocessed after ` +
          `${MAX_ATTEMPTS} attempts`,
        );
      }
      await this.sleep(this.random() * Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1)));
    }
  }
}
