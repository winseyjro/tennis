// Jest globalTeardown for the integration project (D17). Jest calls it after every run that reached globalSetup's
// end, whether tests passed or failed; a killed run is cleaned up by the next run's removeStaleContainers.
import { CONTAINER_VARIABLE, removeContainer } from "./dynamoLocal";

export default async function globalTeardown(): Promise<void> {
  const containerId: string | undefined = process.env[CONTAINER_VARIABLE];
  if (containerId === undefined) return;
  await removeContainer(containerId);
  delete process.env[CONTAINER_VARIABLE];
}
