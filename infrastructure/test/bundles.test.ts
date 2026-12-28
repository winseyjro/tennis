// Bundle load test: Requirements 14.1, 14.2, 14.4 (design D24; INFRASTRUCTURE.md §5 and §12 item 2); S07 R14.4
// and D30 for the subscription-sync and API bundles.
//
// S01 deferred the question of whether the ESM bundles need a `createRequire` banner: esbuild's ESM output throws
// "Dynamic require of … is not supported" when a bundled CommonJS module requires a Node built-in. Only loading the
// real bundles answers it, so this test synthesises the NotificationEngine and the PreferencesApi once with local
// esbuild and imports each function's `index.mjs` in a child Node process. Jest's module system is not used for the
// import: it would load the bundle through its own CommonJS runtime, which is not what Lambda does.
//
// The child process gets only the function's own environment (CloudFormation tokens replaced by dummy values), a
// region and a credential-free AWS setup, and runs under Node's permission model without --allow-net. Any network
// call, to AWS or anywhere else, therefore fails with ERR_ACCESS_DENIED instead of leaving the machine.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AssetStaging, type CfnElement, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { NotificationEngine } from "../lib/constructs/NotificationEngine";
import { PreferencesApi } from "../lib/constructs/PreferencesApi";
import { REPO_ROOT, TennisFunction } from "../lib/constructs/TennisFunction";
import type { StageConfig } from "../lib/config";
import { StatefulStack } from "../lib/stacks/StatefulStack";
import { newCliLikeApp } from "./helpers/cdkApp";

// Read through getBuiltinModule (as TennisFunction.test.ts does) so jest.spyOn can wrap the function aws-cdk-lib
// calls to run esbuild.
const childProcess = process.getBuiltinModule("node:child_process");

const MISSING_DOCKER = "/nonexistent/docker-for-bundle-tests";
const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const CONFIG: StageConfig = {
  stage: "dev",
  env: ENV,
  alarms: false,
  retainData: false,
  siteOrigins: ["http://localhost:5173"],
  adminPasswordAuth: true,
};
// Stack names follow the app's `<Prefix>-<Stack>` form, as in NotificationEngine.test.ts.
const STATEFUL_ID = "BundleTest-Stateful";
const ENGINE_STACK_ID = "BundleTest-App";
const FIXTURES_DIR: string = path.join(REPO_ROOT, "backend", "test", "fixtures", "events");
const STREAM_INSERT_FIXTURE: string = path.join(FIXTURES_DIR, "stream-insert-open.json");
const HTTP_GET_PREFERENCES_FIXTURE: string = path.join(FIXTURES_DIR, "http-get-preferences.json");
const PREFERENCES_INSERT_FIXTURE: string = path.join(FIXTURES_DIR, "preferences-insert.json");
/** The child prints its report on one line after this marker, so Powertools' JSON log lines can't be mistaken for it. */
const REPORT_MARKER = "BUNDLE_TEST_REPORT ";
const CHILD_TIMEOUT_MS = 30_000;

type EngineFunctionId = "Orchestrator" | "Worker" | "StreamHandler" | "SubscriptionSync";
type ApiFunctionId = "GetPreferences" | "PutPreferences" | "ListNotifications";
type FunctionId = EngineFunctionId | ApiFunctionId;
const ENGINE_FUNCTION_IDS: readonly EngineFunctionId[] = ["Orchestrator", "Worker", "StreamHandler", "SubscriptionSync"];
const API_FUNCTION_IDS: readonly ApiFunctionId[] = ["GetPreferences", "PutPreferences", "ListNotifications"];
// Every function in the app: the esbuild count below checks that no function is left out of this list.
const FUNCTION_IDS: readonly FunctionId[] = [...ENGINE_FUNCTION_IDS, ...API_FUNCTION_IDS];

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
}

interface Bundle {
  readonly id: FunctionId;
  readonly dir: string;
  readonly file: string;
  /** The function's environment as Lambda would set it, with CloudFormation tokens replaced by dummy values. */
  readonly environment: Readonly<Record<string, string>>;
}

interface ChildReport {
  readonly handlerType: string;
  readonly result?: unknown;
  /** Set instead of `result` when the handler rejects. */
  readonly error?: { readonly name: string; readonly message: string };
}

interface ChildRun {
  readonly status: number | null;
  readonly signal: string | null;
  readonly stderr: string;
  readonly stdout: string;
  readonly report: ChildReport | undefined;
  /** stdout and stderr lines that parse as JSON objects: the Powertools log lines. */
  readonly logLines: readonly Record<string, unknown>[];
  /** Non-empty stderr lines that aren't log lines, such as an uncaught error or a Node warning. */
  readonly stderrOther: readonly string[];
}

interface CfnFunction {
  readonly Properties: {
    readonly Code: { readonly S3Key: string };
    readonly Environment?: { readonly Variables?: Readonly<Record<string, unknown>> };
  };
}

/**
 * Script run by `node --input-type=module -e`. argv[1] is the bundle file, argv[2] an optional event fixture: when
 * given, the handler is invoked with it and a Lambda-shaped context, and the result, or the name and message of the
 * error it rejects with, is reported.
 */
const CHILD_SCRIPT = `
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [bundle, fixture] = process.argv.slice(1);
const mod = await import(pathToFileURL(bundle).href);
const report = { handlerType: typeof mod.handler };
if (fixture !== undefined) {
  const event = JSON.parse(readFileSync(fixture, "utf8"));
  const context = {
    callbackWaitsForEmptyEventLoop: true,
    functionName: "bundle-test",
    functionVersion: "$LATEST",
    invokedFunctionArn: "arn:aws:lambda:eu-west-2:111111111111:function:bundle-test",
    memoryLimitInMB: "256",
    awsRequestId: "00000000-0000-4000-8000-000000000000",
    logGroupName: "/aws/lambda/bundle-test",
    logStreamName: "bundle-test",
    getRemainingTimeInMillis: () => 10000,
    done: () => { throw new Error("callback API not used"); },
    fail: () => { throw new Error("callback API not used"); },
    succeed: () => { throw new Error("callback API not used"); },
  };
  try {
    report.result = await mod.handler(event, context);
  } catch (error) {
    report.error = { name: error.name, message: error.message };
  }
}
process.stdout.write("\\n" + ${JSON.stringify(REPORT_MARKER)} + JSON.stringify(report) + "\\n");
`;

/** A placeholder for a value CloudFormation resolves at deploy time (a queue URL, a table name). */
function dummyFor(name: string): string {
  return `bundle-test-dummy-${name.toLowerCase().replace(/_/g, "-")}`;
}

function toSpawnCall(args: readonly unknown[]): SpawnCall {
  const [command, argv] = args;
  return { command: String(command), args: Array.isArray(argv) ? argv.map(String) : [] };
}

function buildBundles(): { readonly bundles: readonly Bundle[]; readonly spawnCalls: readonly SpawnCall[] } {
  // Bundles are staged while the functions are constructed, so the spy has to be in place before `new`. The asset
  // hash cache is static; clearing it makes sure esbuild really runs here instead of reusing an earlier result.
  AssetStaging.clearAssetHashCache();
  const spy = jest.spyOn(childProcess, "spawnSync");
  try {
    const app = newCliLikeApp();
    const stateful = new StatefulStack(app, STATEFUL_ID, { env: ENV, config: CONFIG });
    const stack = new Stack(app, ENGINE_STACK_ID, { env: ENV });
    const engine = new NotificationEngine(stack, "NotificationEngine", {
      config: CONFIG,
      courtAvailability: stateful.tables.courtAvailability,
      userPreferences: stateful.tables.userPreferences,
      courtSubscription: stateful.tables.courtSubscription,
    });
    // The construct IDs AppStack uses, so the functions sit at the same paths as in the app.
    const api = new PreferencesApi(stack, "PreferencesApi", {
      config: CONFIG,
      userPool: stateful.auth.userPool,
      spaClient: stateful.auth.spaClient,
      userPreferences: stateful.tables.userPreferences,
      notificationHistory: stateful.tables.notificationHistory,
    });
    const spawnCalls: SpawnCall[] = (spy.mock.calls as unknown as ReadonlyArray<readonly unknown[]>).map(toSpawnCall);
    const resources = (Template.fromStack(stack).toJSON() as { Resources: Record<string, CfnFunction> }).Resources;

    const bundles: Bundle[] = FUNCTION_IDS.map((id: FunctionId) => {
      const parent = (ENGINE_FUNCTION_IDS as readonly FunctionId[]).includes(id) ? engine : api;
      const construct = parent.node.tryFindChild(id);
      if (!(construct instanceof TennisFunction)) throw new Error(`${parent.node.id} has no TennisFunction ${id}`);
      const logicalId = stack.getLogicalId(construct.fn.node.defaultChild as CfnElement);
      const props = (resources[logicalId] as CfnFunction).Properties;
      const dir = path.join(app.outdir, `asset.${props.Code.S3Key.replace(/\.zip$/, "")}`);
      const variables = props.Environment?.Variables ?? {};
      const environment = Object.fromEntries(
        Object.entries(variables).map(([name, value]: [string, unknown]) => [
          name,
          typeof value === "string" ? value : dummyFor(name),
        ]),
      );
      return { id, dir, file: path.join(dir, "index.mjs"), environment };
    });
    return { bundles, spawnCalls };
  } finally {
    spy.mockRestore();
  }
}

/**
 * Imports `bundle` in a fresh Node process, optionally invoking its handler with `fixture`. The environment is built
 * from scratch, so nothing from the developer's shell (credentials, profiles, NODE_OPTIONS) reaches the bundle.
 */
function runBundle(bundle: Bundle, fixture?: string): ChildRun {
  const readable: string[] = [bundle.dir, ...(fixture === undefined ? [] : [fixture])];
  const missing = path.join(bundle.dir, "no-such-aws-config");
  const env: Record<string, string> = {
    ...bundle.environment,
    // What Lambda sets; the SDK clients read the region when they are created at cold start.
    AWS_REGION: ENV.region,
    AWS_DEFAULT_REGION: ENV.region,
    TZ: ":UTC",
    // Credential-free (as defined in 01-foundation): no key variables, no config or credentials file, no IMDS.
    AWS_CONFIG_FILE: missing,
    AWS_SHARED_CREDENTIALS_FILE: missing,
    AWS_EC2_METADATA_DISABLED: "true",
  };
  const args: string[] = [
    // Permission model on, network not allowed: a network call fails with ERR_ACCESS_DENIED.
    "--permission",
    ...readable.map((p: string) => `--allow-fs-read=${p}`),
    "--input-type=module",
    "-e",
    CHILD_SCRIPT,
    bundle.file,
    ...(fixture === undefined ? [] : [fixture]),
  ];
  const result = childProcess.spawnSync(process.execPath, args, {
    encoding: "utf8",
    env,
    timeout: CHILD_TIMEOUT_MS,
  });
  const lines: string[] = result.stdout.split("\n");
  const reportLine = lines.find((l: string) => l.startsWith(REPORT_MARKER));
  const stderrLines: string[] = result.stderr.split("\n").filter((l: string) => l !== "");
  return {
    status: result.status,
    signal: result.signal,
    stderr: result.stderr,
    stdout: result.stdout,
    report:
      reportLine === undefined ? undefined : (JSON.parse(reportLine.slice(REPORT_MARKER.length)) as ChildReport),
    // The Powertools Logger writes WARN and ERROR lines to stderr and the rest to stdout.
    logLines: [...lines, ...stderrLines].flatMap(parseLogLine),
    stderrOther: stderrLines.filter((l: string) => parseLogLine(l).length === 0),
  };
}

function parseLogLine(line: string): Record<string, unknown>[] {
  if (!line.startsWith("{")) return [];
  try {
    return [JSON.parse(line) as Record<string, unknown>];
  } catch {
    return [];
  }
}

const savedCdkDocker: string | undefined = process.env.CDK_DOCKER;
let bundles: readonly Bundle[];
let spawnCalls: readonly SpawnCall[];

beforeAll(() => {
  // R14.4: CDK falls back to Docker when local esbuild can't bundle. Pointing CDK_DOCKER at a missing binary turns
  // that fallback into a construction error instead of a slow Docker build.
  process.env.CDK_DOCKER = MISSING_DOCKER;
  ({ bundles, spawnCalls } = buildBundles());
}, 120_000);

afterAll(() => {
  if (savedCdkDocker === undefined) delete process.env.CDK_DOCKER;
  else process.env.CDK_DOCKER = savedCdkDocker;
});

function bundleFor(id: FunctionId): Bundle {
  const found = bundles.find((b: Bundle) => b.id === id);
  if (found === undefined) throw new Error(`no bundle for ${id}`);
  return found;
}

describe("R14.4 bundles are built with local esbuild", () => {
  it("runs esbuild once per function and never Docker", () => {
    const esbuild = spawnCalls.filter((c: SpawnCall) => c.args.includes("--platform=node"));
    expect(esbuild).toHaveLength(FUNCTION_IDS.length);
    const docker = spawnCalls.filter(
      (c: SpawnCall) => c.command === MISSING_DOCKER || path.basename(c.command) === "docker",
    );
    expect(docker).toEqual([]);
  });

  it.each(FUNCTION_IDS)("%s has an index.mjs bundle in its asset", (id: FunctionId) => {
    expect(readFileSync(bundleFor(id).file, "utf8").length).toBeGreaterThan(0);
  });
});

describe("R14.1 each bundle loads in Node and exports a handler function", () => {
  it.each(FUNCTION_IDS)("%s", (id: FunctionId) => {
    const run = runBundle(bundleFor(id));
    // Compared as one object so a failure shows the exit code and stderr together (for example esbuild's "Dynamic
    // require of … is not supported", which 11.4 answers with the createRequire banner).
    expect({ status: run.status, signal: run.signal, stderr: run.stderr, report: run.report }).toEqual({
      status: 0,
      signal: null,
      stderr: "",
      report: { handlerType: "function" },
    });
  });

  it("gives each function only its own variables plus the TennisFunction defaults", () => {
    // Guards the test itself: the loads above must use the env the construct sets, not a hand-written copy.
    expect(Object.keys(bundleFor("Orchestrator").environment).sort()).toEqual([
      "COURT_CHECK_QUEUE_URL",
      "NODE_OPTIONS",
      "POWERTOOLS_SERVICE_NAME",
    ]);
    expect(Object.keys(bundleFor("Worker").environment).sort()).toEqual([
      "COURT_AVAILABILITY_TABLE",
      "NODE_OPTIONS",
      "POWERTOOLS_SERVICE_NAME",
    ]);
    expect(Object.keys(bundleFor("StreamHandler").environment).sort()).toEqual([
      "NODE_OPTIONS",
      "POWERTOOLS_SERVICE_NAME",
    ]);
  });
});

describe("R14.2 the StreamHandler bundle handles the INSERT fixture without calling AWS", () => {
  let run: ChildRun;

  beforeAll(() => {
    run = runBundle(bundleFor("StreamHandler"), STREAM_INSERT_FIXTURE);
  });

  it('returns { "batchItemFailures": [] }', () => {
    expect({ status: run.status, signal: run.signal, stderr: run.stderr, report: run.report }).toEqual({
      status: 0,
      signal: null,
      stderr: "",
      report: { handlerType: "function", result: { batchItemFailures: [] } },
    });
  });

  it("logs exactly one `slot opened` line for the fixture's slot (R9.1, R9.2)", () => {
    const opened = run.logLines.filter((l: Record<string, unknown>) => l["message"] === "slot opened");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      level: "INFO",
      service: "StreamHandler",
      courtId: "highbury-tennis",
      date: "2026-12-27",
      startTime: "10:00",
      spaces: 2,
      costPence: 1285,
      eventName: "INSERT",
    });
  });

  it("writes no error-level log line", () => {
    expect(run.logLines.filter((l: Record<string, unknown>) => l["level"] === "ERROR")).toEqual([]);
  });
});

// D30: both events are derived from the backend fixtures and written to a temporary directory, which the child is
// allowed to read. Each takes a path that ends before any DynamoDB call, so neither invoke needs the network.
let eventsDir: string;

beforeAll(() => {
  eventsDir = mkdtempSync(path.join(os.tmpdir(), "bundle-test-events-"));
});

afterAll(() => {
  rmSync(eventsDir, { recursive: true, force: true });
});

function writeEvent(name: string, event: unknown): string {
  const file = path.join(eventsDir, name);
  writeFileSync(file, JSON.stringify(event));
  return file;
}

describe("S07 R14.4 the GetPreferences bundle answers a request without claims with 401", () => {
  let run: ChildRun;

  beforeAll(() => {
    const event = JSON.parse(readFileSync(HTTP_GET_PREFERENCES_FIXTURE, "utf8")) as {
      requestContext: { authorizer: { jwt: { claims?: unknown } } };
    };
    delete event.requestContext.authorizer.jwt.claims;
    run = runBundle(bundleFor("GetPreferences"), writeEvent("http-get-preferences-no-claims.json", event));
  });

  it("returns status 401 with the no-claims message", () => {
    // stderr holds the handler's `request rejected` WARN line, so only non-log output there counts as a failure.
    expect({ status: run.status, signal: run.signal, stderrOther: run.stderrOther }).toEqual({
      status: 0,
      signal: null,
      stderrOther: [],
    });
    const result = run.report?.result as { statusCode: number; body: string } | undefined;
    expect(result?.statusCode).toBe(401);
    expect(JSON.parse(result?.body ?? "null")).toEqual({ message: "the request carries no token claims" });
  });
});

describe("S07 R14.4 the SubscriptionSync bundle rejects a batch whose only record fails to decode", () => {
  const SEQUENCE_NUMBER = "200000000000000000001";
  let run: ChildRun;

  beforeAll(() => {
    const fixture = JSON.parse(readFileSync(PREFERENCES_INSERT_FIXTURE, "utf8")) as {
      Records: readonly Record<string, unknown>[];
    };
    // No keys or images, but the SequenceNumber stays, so Powertools can name the record. A record that decodes
    // would reach DynamoDB, so the batch holds only this one, and every record failing makes Powertools throw.
    const record = { ...fixture.Records[0], dynamodb: { SequenceNumber: SEQUENCE_NUMBER, StreamViewType: "NEW_AND_OLD_IMAGES" } };
    run = runBundle(bundleFor("SubscriptionSync"), writeEvent("preferences-undecodable.json", { Records: [record] }));
  });

  it("rejects with FullBatchFailureError", () => {
    // stderr holds the handler's `subscription sync failed` ERROR line, checked below.
    expect({ status: run.status, signal: run.signal, stderrOther: run.stderrOther, report: run.report }).toEqual({
      status: 0,
      signal: null,
      stderrOther: [],
      report: {
        handlerType: "function",
        error: {
          name: "FullBatchFailureError",
          message: "All records failed processing. See individual errors below.",
        },
      },
    });
  });

  it("logs the decode failure for that record, so the batch failed before any DynamoDB call", () => {
    const failed = run.logLines.filter((l: Record<string, unknown>) => l["message"] === "subscription sync failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      level: "ERROR",
      service: "SubscriptionSync",
      sequenceNumber: SEQUENCE_NUMBER,
      error: { name: "ValidationError" },
    });
  });
});
