import { SQSClient } from "@aws-sdk/client-sqs";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import * as clientsModule from "../../../src/composition/clients";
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

// sesClient and @aws-sdk/client-sesv2 are looked up by name rather than imported, so that before they exist only
// this case fails and the cases above still compile and run.
describe("S06 D19 composition SES client", () => {
  it("sesClient returns the same SESv2Client on every call", () => {
    const sesClient: unknown = (clientsModule as Record<string, unknown>)["sesClient"];
    if (typeof sesClient !== "function") throw new Error("composition/clients.ts exports no function named sesClient");
    const { SESv2Client } = jest.requireActual<{ SESv2Client: new (...args: never[]) => object }>(
      "@aws-sdk/client-sesv2",
    );
    const client: unknown = sesClient();
    expect(client).toBeInstanceOf(SESv2Client);
    expect(sesClient()).toBe(client);
  });
});
