import { S3Client } from "@aws-sdk/client-s3";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { SQSClient } from "@aws-sdk/client-sqs";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { createDocumentClient } from "../adapters/dynamodb/documentClient";

// SDK clients are created once per execution environment and reused across invocations (rule 9), so connections
// and resolved credentials survive warm starts. Created on first use, not at import, so a function only builds the
// clients it needs. With no options the SDK reads region and credentials from the Lambda environment.

let sharedDocumentClient: DynamoDBDocumentClient | undefined;
let sharedSqsClient: SQSClient | undefined;
let sharedSesClient: SESv2Client | undefined;
let sharedS3Client: S3Client | undefined;

export function documentClient(): DynamoDBDocumentClient {
  sharedDocumentClient ??= createDocumentClient();
  return sharedDocumentClient;
}

export function sqsClient(): SQSClient {
  sharedSqsClient ??= new SQSClient({});
  return sharedSqsClient;
}
// The SDK's default standard retry is kept, so a throttled send is retried inside the invocation (D19).
export function sesClient(): SESv2Client {
  sharedSesClient ??= new SESv2Client({});
  return sharedSesClient;
}

export function s3Client(): S3Client {
  sharedS3Client ??= new S3Client({});
  return sharedS3Client;
}
