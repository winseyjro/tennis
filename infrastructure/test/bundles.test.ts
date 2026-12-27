// Bundle load test: Requirements 14.1, 14.2, 14.4 (design D24; INFRASTRUCTURE.md §5 and §12 item 2).
//
// S01 deferred the question of whether the ESM bundles need a `createRequire` banner: esbuild's ESM output throws
// "Dynamic require of … is not supported" when a bundled CommonJS module requires a Node built-in. Only loading the
// real bundles answers it, so this test synthesises the NotificationEngine once with local esbuild and imports each
// function's `index.mjs` in a child Node process. Jest's module system is not used for the import: it would load the
// bundle through its own CommonJS runtime, which is not what Lambda does.
//
// The child process gets only the function's own environment (CloudFormation tokens replaced by dummy values), a
// region and a credential-free AWS setup, and runs under Node's permission model without --allow-net. Any network
// call, to AWS or anywhere else, therefore fails with ERR_ACCESS_DENIED instead of leaving the machine.
import { readFileSync } from "node:fs";
import path from "node:path";
import { AssetStaging, type CfnElement, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { NotificationEngine } from "../lib/constructs/NotificationEngine";
import { REPO_ROOT, TennisFunction } from "../lib/constructs/TennisFunction";
import type { StageConfig } from "../lib/config";
import { StatefulStack } from "../lib/stacks/StatefulStack";
import { newCliLikeApp } from "./helpers/cdkApp";

// Read through getBuiltinModule (as TennisFunction.test.ts does) so jest.spyOn can wrap the function aws-cdk-lib
// calls to run esbuild.
const childProcess = process.getBuiltinModule("node:child_process");

const MISSING_DOCKER = "/nonexistent/docker-for-bundle-tests";
const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const CONFIG: StageConfig = { stage: "dev", env: ENV, alarms: false, retainData: false };
// Stack names follow the app's `<Prefix>-<Stack>` form, as in NotificationEngine.test.ts.
const STATEFUL_ID = "BundleTest-Stateful";
const ENGINE_STACK_ID = "BundleTest-App";
const STREAM_INSERT_FIXTURE: string = path.join(
  REPO_ROOT,
  "backend",
  "test",
  "fixtures",
  "events",
  "stream-insert-open.json",
);
/** The child prints its report on one line after this marker, so Powertools' JSON log lines can't be mistaken for it. */
const REPORT_MARKER = "BUNDLE_TEST_REPORT ";
const CHILD_TIMEOUT_MS = 30_000;

type FunctionId = "Orchestrator" | "Worker" | "StreamHandler";
const FUNCTION_IDS: readonly FunctionId[] = ["Orchestrator", "Worker", "StreamHandler"];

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
}

interface ChildRun {
  readonly status: number | null;
  readonly signal: string | null;
  readonly stderr: string;
  readonly stdout: string;
  readonly report: ChildReport | undefined;
  /** stdout lines that parse as JSON objects: the Powertools log lines. */
  readonly logLines: readonly Record<string, unknown>[];
}

interface CfnFunction {
  readonly Properties: {
    readonly Code: { readonly S3Key: string };
    readonly Environment?: { readonly Variables?: Readonly<Record<string, unknown>> };
  };
}

/**
 * Script run by `node --input-type=module -e`. argv[1] is the bundle file, argv[2] an optional event fixture: when
 * given, the handler is invoked with it and a Lambda-shaped context, and the result is reported.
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
  report.result = await mod.handler(event, context);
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
    });
    const spawnCalls: SpawnCall[] = (spy.mock.calls as unknown as ReadonlyArray<readonly unknown[]>).map(toSpawnCall);
    const resources = (Template.fromStack(stack).toJSON() as { Resources: Record<string, CfnFunction> }).Resources;

    const bundles: Bundle[] = FUNCTION_IDS.map((id: FunctionId) => {
      const construct = engine.node.tryFindChild(id);
      if (!(construct instanceof TennisFunction)) throw new Error(`NotificationEngine has no TennisFunction ${id}`);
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
  const logLines = lines.flatMap((l: string): Record<string, unknown>[] => {
    if (!l.startsWith("{")) return [];
    try {
      return [JSON.parse(l) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
  return {
    status: result.status,
    signal: result.signal,
    stderr: result.stderr,
    stdout: result.stdout,
    report:
      reportLine === undefined ? undefined : (JSON.parse(reportLine.slice(REPORT_MARKER.length)) as ChildReport),
    logLines,
  };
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
