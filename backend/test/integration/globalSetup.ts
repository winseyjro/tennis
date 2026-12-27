// Jest globalSetup for the integration project only (D17): one DynamoDB Local container for the whole run. It runs
// in the main Jest process before the workers start, so the workers inherit the endpoint through process.env.
import { CONTAINER_VARIABLE, type DynamoLocal, ENDPOINT_VARIABLE, removeStaleContainers, startDynamoLocal } from "./dynamoLocal";

export default async function globalSetup(): Promise<void> {
  await removeStaleContainers();
  const local: DynamoLocal = await startDynamoLocal();
  process.env[ENDPOINT_VARIABLE] = local.endpoint;
  process.env[CONTAINER_VARIABLE] = local.containerId;
}
