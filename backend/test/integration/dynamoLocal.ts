// DynamoDB Local harness for the integration project (design D17): the container lifecycle used by globalSetup and
// globalTeardown, and the client and table helpers the test files use. Not a test file itself.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  ListTablesCommand,
  ProjectionType,
  StreamViewType,
} from "@aws-sdk/client-dynamodb";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { createDocumentClient, type StaticCredentials } from "../../src/adapters/dynamodb/documentClient";

const run: (file: string, args: readonly string[]) => Promise<{ stdout: string; stderr: string }> =
  promisify(execFile);

/** Pinned so every run (and CI later) tests against the same emulator. Latest release on Docker Hub, 2026-10-15. */
export const DYNAMODB_LOCAL_IMAGE: string = "amazon/dynamodb-local:3.3.2";

/** Set by globalSetup and inherited by the Jest workers, which start after it. */
export const ENDPOINT_VARIABLE: string = "TENNIS_DYNAMODB_LOCAL_ENDPOINT";
/** Set by globalSetup and read by globalTeardown, which runs in the same process. */
export const CONTAINER_VARIABLE: string = "TENNIS_DYNAMODB_LOCAL_CONTAINER";

// Every container this harness starts carries these labels, so one left behind by a killed run can be found.
const LABEL: string = "tennis-app.test=dynamodb-local";
const PID_LABEL: string = "tennis-app.test.pid";

/**
 * Fixed fake credentials and region: with both given, the SDK never walks its credential or region chain, so an
 * integration test can't pick up the shell's real AWS credentials (R15.1, R15.3).
 */
export const FAKE_CREDENTIALS: StaticCredentials = { accessKeyId: "fake", secretAccessKey: "fake" };
export const LOCAL_REGION: string = "eu-west-2";

const READY_TIMEOUT_MS: number = 60_000;
const READY_POLL_MS: number = 250;

/**
 * Removes containers left by earlier runs whose Jest process no longer exists. Jest doesn't run globalTeardown when
 * it is killed (Ctrl-C), and `--rm` only removes a container once it stops, so this is what stops leaks piling up.
 * Containers of a live process, such as a second `npm run verify`, are left alone.
 */
export async function removeStaleContainers(): Promise<void> {
  const { stdout } = await run("docker", [
    "ps",
    "--all",
    "--filter",
    `label=${LABEL}`,
    "--format",
    `{{.ID}} {{.Label "${PID_LABEL}"}}`,
  ]);
  const stale: string[] = stdout
    .split("\n")
    .map((line: string) => line.trim().split(" "))
    .filter(([id, pid]: string[]) => id !== undefined && id !== "" && !isAlive(Number(pid)))
    .map(([id]: string[]) => id as string);
  if (stale.length > 0) await run("docker", ["rm", "--force", ...stale]);
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0); // signal 0 checks existence without sending anything
    return true;
  } catch (error: unknown) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface DynamoLocal {
  readonly containerId: string;
  readonly endpoint: string;
}

/**
 * Starts DynamoDB Local on a random free port bound to 127.0.0.1 only (R15.2) and waits until it answers. If
 * anything after `docker run` fails, the container is removed before the error propagates, because Jest doesn't
 * call globalTeardown when globalSetup throws.
 */
export async function startDynamoLocal(): Promise<DynamoLocal> {
  const { stdout } = await run("docker", [
    "run",
    "--detach",
    "--rm",
    "--publish",
    "127.0.0.1::8000",
    "--label",
    LABEL,
    "--label",
    `${PID_LABEL}=${process.pid}`,
    DYNAMODB_LOCAL_IMAGE,
    "-jar",
    "DynamoDBLocal.jar",
    "-inMemory",
  ]);
  const containerId: string = stdout.trim();
  try {
    const endpoint: string = await publishedEndpoint(containerId);
    await waitUntilReady(endpoint);
    return { containerId, endpoint };
  } catch (error: unknown) {
    await removeContainer(containerId);
    throw error;
  }
}

/** Removes the container whether or not it is still running. A container that is already gone is not an error. */
export async function removeContainer(containerId: string): Promise<void> {
  try {
    await run("docker", ["rm", "--force", containerId]);
  } catch (error: unknown) {
    const stderr: string = String((error as { stderr?: unknown }).stderr ?? "");
    if (!/No such container/i.test(stderr)) throw error;
  }
}

async function publishedEndpoint(containerId: string): Promise<string> {
  // Prints "127.0.0.1:55012"; with an IPv6 binding Docker would print more lines, so take the first.
  const { stdout } = await run("docker", ["port", containerId, "8000/tcp"]);
  const binding: string = stdout.trim().split("\n")[0] ?? "";
  const port: string = binding.slice(binding.lastIndexOf(":") + 1);
  if (!/^\d+$/.test(port)) throw new Error(`Unexpected docker port output for DynamoDB Local: ${stdout}`);
  return `http://127.0.0.1:${port}`;
}

async function waitUntilReady(endpoint: string): Promise<void> {
  const client: DynamoDBClient = new DynamoDBClient({
    endpoint,
    region: LOCAL_REGION,
    credentials: FAKE_CREDENTIALS,
    maxAttempts: 1, // the loop below retries; SDK backoff would only slow detection
  });
  const deadline: number = Date.now() + READY_TIMEOUT_MS;
  try {
    for (; ;) {
      try {
        await client.send(new ListTablesCommand({}));
        return;
      } catch (error: unknown) {
        if (Date.now() > deadline) {
          throw new Error(`DynamoDB Local at ${endpoint} did not answer within ${READY_TIMEOUT_MS} ms`, {
            cause: error,
          });
        }
        await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
      }
    }
  } finally {
    client.destroy();
  }
}

/**
 * The DynamoDB Local endpoint from globalSetup. Throws unless it is a loopback address, so a stray value in the
 * shell can't point the tests at a real AWS endpoint (R15.1).
 */
export function localEndpoint(): string {
  const endpoint: string | undefined = process.env[ENDPOINT_VARIABLE];
  if (endpoint === undefined || !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) {
    throw new Error(
      `${ENDPOINT_VARIABLE} is ${JSON.stringify(endpoint)}; run the integration project, whose globalSetup starts ` +
      "DynamoDB Local",
    );
  }
  return endpoint;
}

/** A document client built exactly as production builds it, but on DynamoDB Local with fake credentials. */
export function localDocumentClient(): DynamoDBDocumentClient {
  return createDocumentClient({ endpoint: localEndpoint(), credentials: FAKE_CREDENTIALS, region: LOCAL_REGION });
}

// The table fixtures (D17): the integration tables are created from them here and DataTables.test.ts asserts each
// synthesised table matches its fixture, so the two definitions can't drift. Only the fields a deployed table's
// identity depends on are allowed, so a fixture can't quietly carry a setting DataTables doesn't check.
const KeySchema = z
  .array(z.object({ AttributeName: z.string(), KeyType: z.enum(["HASH", "RANGE"]) }).strict())
  .min(1);
const TableFixture = z
  .object({
    KeySchema,
    AttributeDefinitions: z
      .array(z.object({ AttributeName: z.string(), AttributeType: z.enum(["S", "N", "B"]) }).strict())
      .min(1),
    // Absent means the table has no stream.
    StreamViewType: z.enum(StreamViewType).optional(),
    GlobalSecondaryIndexes: z
      .array(
        z
          .object({
            IndexName: z.string(),
            KeySchema,
            Projection: z.object({ ProjectionType: z.enum(ProjectionType) }).strict(),
          })
          .strict(),
      )
      .min(1)
      .optional(),
  })
  .strict();
export type TableFixture = z.infer<typeof TableFixture>;

export const COURT_AVAILABILITY_FIXTURE: string = path.join(__dirname, "../fixtures/tables/court-availability.json");
export const USER_PREFERENCES_FIXTURE: string = path.join(__dirname, "../fixtures/tables/user-preferences.json");
export const COURT_SUBSCRIPTION_FIXTURE: string = path.join(__dirname, "../fixtures/tables/court-subscription.json");
export const NOTIFICATION_HISTORY_FIXTURE: string = path.join(
  __dirname,
  "../fixtures/tables/notification-history.json",
);

export function readTableFixture(file: string): TableFixture {
  return TableFixture.parse(JSON.parse(readFileSync(file, "utf8")));
}

/**
 * Creates a table from `fixture` with a name unique to this call, so each test file has its own table (R15.3), and
 * returns the name. DynamoDB Local creates tables synchronously, so the table is usable on return.
 */
export async function createTable(client: DynamoDBDocumentClient, prefix: string, fixture: TableFixture): Promise<string> {
  const tableName: string = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await client.send(
    new CreateTableCommand({
      TableName: tableName,
      KeySchema: fixture.KeySchema,
      AttributeDefinitions: fixture.AttributeDefinitions,
      BillingMode: "PAY_PER_REQUEST",
      ...(fixture.StreamViewType === undefined
        ? {}
        : { StreamSpecification: { StreamEnabled: true, StreamViewType: fixture.StreamViewType } }),
      ...(fixture.GlobalSecondaryIndexes === undefined ? {} : { GlobalSecondaryIndexes: fixture.GlobalSecondaryIndexes }),
    }),
  );
  return tableName;
}

export async function deleteTable(client: DynamoDBDocumentClient, tableName: string): Promise<void> {
  await client.send(new DeleteTableCommand({ TableName: tableName }));
}
