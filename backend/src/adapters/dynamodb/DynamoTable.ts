import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  type DynamoDBDocumentClient,
  paginateQuery,
  PutCommand,
  type PutCommandInput,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";

/** A write guard for `put` (rule 4). S02's AP-02 has none; later access patterns pass one. */
export type PutCondition = Pick<
  PutCommandInput,
  "ConditionExpression" | "ExpressionAttributeNames" | "ExpressionAttributeValues"
> & { readonly ConditionExpression: string };

/**
 * The shared DynamoDB behaviour every repository builds on (SOFTWARE_ARCHITECTURE.md §6.1). It knows the table name
 * and the SDK calls, and nothing about any table's attributes. S02 needs only `queryAll` and `put` (D14).
 */
export class DynamoTable {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    readonly tableName: string,
  ) {}

  /** Every item over every result page (rule 5), in page order. */
  async queryAll(input: Omit<QueryCommandInput, "TableName">): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    for await (const page of paginateQuery({ client: this.client }, { ...input, TableName: this.tableName })) {
      items.push(...(page.Items ?? []));
    }
    return items;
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
}
