import { DynamoDBClient, type DynamoDBClientConfig } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

/**
 * Static credentials. Declared here, structurally matching @smithy/types' AwsCredentialIdentity, because that package
 * is only a transitive dependency and the backend declares exactly the D16 packages (R10.7).
 */
export interface StaticCredentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
}

export interface DocumentClientOptions {
  /** Only set by tests, which point the client at DynamoDB Local (D17). */
  readonly endpoint?: string;
  /** Only set by tests, with fixed fake credentials so no real credentials are ever resolved (D17). */
  readonly credentials?: StaticCredentials;
  readonly region?: string;
}

/**
 * One per execution environment, created by the composition root and shared by every repository (rule 9). With no
 * options the SDK resolves region and credentials from the Lambda environment itself.
 */
export function createDocumentClient(options: DocumentClientOptions = {}): DynamoDBDocumentClient {
  // Only the options that were given, so the SDK's own defaults apply to the rest.
  const config: DynamoDBClientConfig = {
    ...(options.endpoint !== undefined && { endpoint: options.endpoint }),
    ...(options.credentials !== undefined && { credentials: options.credentials }),
    ...(options.region !== undefined && { region: options.region }),
  };
  return DynamoDBDocumentClient.from(new DynamoDBClient(config), {
    // An optional domain field left undefined is dropped instead of failing the whole write (rule 9).
    marshallOptions: { removeUndefinedValues: true },
  });
}
