import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

import { createDocumentClient } from "../../../../src/adapters/dynamodb/documentClient";

// No request is sent: these read the resolved client configuration only (R15.1).
describe("createDocumentClient (rule 9, D14)", () => {
  it("removes undefined values when marshalling", () => {
    const client: DynamoDBDocumentClient = createDocumentClient();
    expect(client.config.translateConfig?.marshallOptions?.removeUndefinedValues).toBe(true);
  });

  // The integration tests point the client at DynamoDB Local with fixed fake credentials (D17).
  it("uses the endpoint, credentials and region it is given", async () => {
    const client: DynamoDBDocumentClient = createDocumentClient({
      endpoint: "http://127.0.0.1:8000",
      credentials: { accessKeyId: "fake-key", secretAccessKey: "fake-secret" },
      region: "eu-west-2",
    });

    expect(client.config.translateConfig?.marshallOptions?.removeUndefinedValues).toBe(true);
    await expect(client.config.region()).resolves.toBe("eu-west-2");
    await expect(client.config.endpoint?.()).resolves.toMatchObject({
      protocol: "http:",
      hostname: "127.0.0.1",
      port: 8000,
    });
    await expect(client.config.credentials()).resolves.toMatchObject({
      accessKeyId: "fake-key",
      secretAccessKey: "fake-secret",
    });
  });
});
