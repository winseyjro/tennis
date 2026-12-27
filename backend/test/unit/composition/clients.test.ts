import { SQSClient } from "@aws-sdk/client-sqs";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { documentClient, sqsClient } from "../../../src/composition/clients";

// Constructing an SDK client sends nothing and resolves no credentials, so these cases make no request (R15.1).

describe("composition clients, one per execution environment (rule 9)", () => {
  it("documentClient returns the same DynamoDBDocumentClient on every call", () => {
    const client: DynamoDBDocumentClient = documentClient();
    expect(client).toBeInstanceOf(DynamoDBDocumentClient);
    expect(documentClient()).toBe(client);
  });

  // The production client comes from the adapter's factory, so it keeps rule 9's marshalling option.
  it("documentClient removes undefined values when marshalling", () => {
    expect(documentClient().config.translateConfig?.marshallOptions?.removeUndefinedValues).toBe(true);
  });

  it("sqsClient returns the same SQSClient on every call", () => {
    const client: SQSClient = sqsClient();
    expect(client).toBeInstanceOf(SQSClient);
    expect(sqsClient()).toBe(client);
  });
});
