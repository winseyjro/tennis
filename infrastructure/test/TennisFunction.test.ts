// Tests for the TennisFunction construct: Requirements 10.1–10.10 (design "TennisFunction", D15, D16;
// INFRASTRUCTURE.md §5 is the authoritative defaults table).
//
// Property 6: TennisFunction always applies the shared defaults.
// **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9**
// Each construction runs a real esbuild bundle, so the property is checked over two prop sets (design Testing
// Strategy): defaults only, and every optional prop overridden. Each prop set is built twice:
// - a plain app, for the template, the bundle on disk and the esbuild command line;
// - an app with cdk-nag and RequireRetention registered, for R10.10 and the D16 acknowledgements.
//
// Bundling must use local esbuild (INFRASTRUCTURE.md §12 item 2). CDK_DOCKER points at a binary that doesn't exist
// while the tests run, so any fallback to Docker bundling fails construction instead of quietly getting slow.
//
// The esbuild command line is read by spying on child_process.spawnSync, which aws-cdk-lib uses to run esbuild. The
// spy calls through to the real function; it only records the arguments.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  type App,
  AspectPriority,
  Aspects,
  AssetStaging,
  type CfnElement,
  Duration,
  Stack,
  Validations,
} from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { CfnLogGroup, LogGroup } from "aws-cdk-lib/aws-logs";
import { AwsSolutionsChecks } from "cdk-nag";
import type { IConstruct } from "constructs";
import { RequireRetention } from "../lib/aspects/RequireRetention";
import { REPO_ROOT, TennisFunction, type TennisFunctionProps } from "../lib/constructs/TennisFunction";
import { newCliLikeApp, type ReportedViolation, synthViolations } from "./helpers/cdkApp";

const STACK_ID = "FnStack";
const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const ENTRY: string = path.join(__dirname, "fixtures", "handler.ts");
const EXPECTED_REPO_ROOT: string = path.resolve(__dirname, "..", "..");
const MISSING_DOCKER = "/nonexistent/docker-for-tennis-function-tests";

// D16: the only findings TennisFunction may acknowledge, with the exact IDs cdk-nag 3.1.0 reports for a
// NodejsFunction with tracing on.
const IAM4_BASIC_EXECUTION =
  "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]";
const IAM5_XRAY_RESOURCE = "AwsSolutions-IAM5[Resource::*]";

const childProcess = process.getBuiltinModule("node:child_process");

interface PropSet {
  readonly name: string;
  readonly id: string;
  readonly props: TennisFunctionProps;
  readonly expectedMemory: number;
  readonly expectedTimeoutSeconds: number;
  readonly expectedEnvironment: Readonly<Record<string, string>>;
}

const PROP_SETS: readonly PropSet[] = [
  {
    name: "defaults only",
    id: "Checker",
    props: { entry: ENTRY, timeout: Duration.seconds(10) },
    expectedMemory: 256,
    expectedTimeoutSeconds: 10,
    expectedEnvironment: { POWERTOOLS_SERVICE_NAME: "Checker", NODE_OPTIONS: "--enable-source-maps" },
  },
  {
    name: "every optional prop overridden",
    id: "Worker",
    props: {
      entry: ENTRY,
      timeout: Duration.seconds(180),
      memorySize: 1024,
      environment: { TABLE_NAME: "court-slots", STAGE: "dev" },
    },
    expectedMemory: 1024,
    expectedTimeoutSeconds: 180,
    expectedEnvironment: {
      POWERTOOLS_SERVICE_NAME: "Worker",
      NODE_OPTIONS: "--enable-source-maps",
      TABLE_NAME: "court-slots",
      STAGE: "dev",
    },
  },
];

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string | undefined;
}

interface PlainBuild {
  readonly app: App;
  readonly stack: Stack;
  readonly construct: TennisFunction;
  readonly template: Template;
  readonly spawnCalls: readonly SpawnCall[];
}

interface CheckedBuild {
  readonly app: App;
  readonly stack: Stack;
  readonly construct: TennisFunction;
  readonly threw: boolean;
  readonly violations: readonly ReportedViolation[];
  readonly messages: readonly { readonly level: string; readonly id: string; readonly entry: unknown }[];
}

interface Acknowledgement {
  readonly path: string;
  readonly id: string;
  readonly reason: string;
}

type CfnResource = {
  readonly Type: string;
  readonly Properties?: Record<string, unknown>;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
};

function buildPlain(set: PropSet): PlainBuild {
  // The asset cache is static, so without clearing it a second build with the same bundling options would skip
  // esbuild and leave nothing to inspect.
  AssetStaging.clearAssetHashCache();
  const spy = jest.spyOn(childProcess, "spawnSync");
  try {
    const app = newCliLikeApp();
    const stack = new Stack(app, STACK_ID, { env: ENV });
    const construct = new TennisFunction(stack, set.id, set.props);
    const spawnCalls: SpawnCall[] = (spy.mock.calls as unknown as ReadonlyArray<readonly unknown[]>).map(toSpawnCall);
    return { app, stack, construct, template: Template.fromStack(stack), spawnCalls };
  } finally {
    spy.mockRestore();
  }
}

function toSpawnCall(call: readonly unknown[]): SpawnCall {
  const [command, maybeArgs, maybeOptions] = call;
  const args: readonly string[] = Array.isArray(maybeArgs) ? (maybeArgs as string[]) : [];
  const options = (Array.isArray(maybeArgs) ? maybeOptions : maybeArgs) as { readonly cwd?: unknown } | undefined;
  const cwd = typeof options?.cwd === "string" ? options.cwd : undefined;
  return { command: String(command), args, cwd };
}

function buildChecked(set: PropSet): CheckedBuild {
  const app = newCliLikeApp();
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
  const stack = new Stack(app, STACK_ID, { env: ENV });
  Aspects.of(stack).add(new RequireRetention({ requireRetainedTables: true }), { priority: AspectPriority.READONLY });
  const construct = new TennisFunction(stack, set.id, set.props);
  const { threw, violations } = synthViolations(app);
  const messages = threw
    ? []
    : app
        .synth()
        .getStackArtifact(stack.artifactId)
        .messages.map((m) => ({ level: m.level, id: m.id, entry: m.entry.data }));
  return { app, stack, construct, threw, violations, messages };
}

/** Every acknowledgement recorded anywhere in the app, with the namespace prefix CDK adds removed. */
function acknowledgements(root: IConstruct): Acknowledgement[] {
  return root.node.findAll().flatMap((c: IConstruct) =>
    c.node.metadata
      .filter((m) => m.type === Validations.ACKNOWLEDGED_RULES_METADATA_KEY)
      .flatMap((m) =>
        Object.entries(m.data as Record<string, string>).map(([id, reason]) => ({
          path: c.node.path,
          id: id.replace(/^(annotation|AwsSolutions)::/i, ""),
          reason,
        })),
      ),
  );
}

function onlyResource(template: Template, type: string): [string, CfnResource] {
  const found = Object.entries(template.findResources(type)) as Array<[string, CfnResource]>;
  expect(found).toHaveLength(1);
  return found[0] as [string, CfnResource];
}

const savedCdkDocker: string | undefined = process.env.CDK_DOCKER;
beforeAll(() => {
  process.env.CDK_DOCKER = MISSING_DOCKER;
});
afterAll(() => {
  if (savedCdkDocker === undefined) delete process.env.CDK_DOCKER;
  else process.env.CDK_DOCKER = savedCdkDocker;
});

describe("REPO_ROOT", () => {
  it("is the repository root, which holds the one committed package-lock.json", () => {
    expect(REPO_ROOT).toBe(EXPECTED_REPO_ROOT);
    expect(existsSync(path.join(REPO_ROOT, "package-lock.json"))).toBe(true);
  });
});

describe("R10.3 timeout is a required prop", () => {
  it("does not type-check without a timeout", () => {
    // @ts-expect-error timeout is required, so the 3 s Lambda default is never used
    const props: TennisFunctionProps = { entry: ENTRY };
    expect(props.entry).toBe(ENTRY);
  });
});

describe.each(PROP_SETS)("Property 6: TennisFunction defaults ($name)", (set: PropSet) => {
  let built: PlainBuild;
  let fnLogicalId: string;
  let fnProps: Record<string, unknown>;

  beforeAll(() => {
    built = buildPlain(set);
    const [id, resource] = onlyResource(built.template, "AWS::Lambda::Function");
    fnLogicalId = id;
    fnProps = resource.Properties ?? {};
  });

  describe("construct shape", () => {
    it("exposes the NodejsFunction as `fn` with the fixed child ID `Function`", () => {
      expect(built.construct.fn).toBeInstanceOf(NodejsFunction);
      expect(built.construct.fn.node.id).toBe("Function");
      expect(built.construct.fn.node.scope).toBe(built.construct);
      expect(built.stack.getLogicalId(built.construct.fn.node.defaultChild as CfnElement)).toBe(fnLogicalId);
    });

    it("exposes the dedicated LogGroup as `logGroup` with the fixed child ID `Logs`", () => {
      expect(built.construct.logGroup).toBeInstanceOf(LogGroup);
      expect(built.construct.logGroup.node.id).toBe("Logs");
      expect(built.construct.logGroup.node.scope).toBe(built.construct);
    });
  });

  it("R10.1 uses runtime nodejs26.x on arm64", () => {
    expect(fnProps.Runtime).toBe("nodejs26.x");
    expect(fnProps.Architectures).toEqual(["arm64"]);
  });

  it(`R10.2 sets memory to ${set.expectedMemory} MB`, () => {
    expect(fnProps.MemorySize).toBe(set.expectedMemory);
  });

  it(`R10.3 sets the timeout to ${set.expectedTimeoutSeconds} s`, () => {
    expect(fnProps.Timeout).toBe(set.expectedTimeoutSeconds);
  });

  it("R10.4 logs JSON at application level INFO and system level WARN", () => {
    expect(fnProps.LoggingConfig).toEqual(
      expect.objectContaining({ LogFormat: "JSON", ApplicationLogLevel: "INFO", SystemLogLevel: "WARN" }),
    );
  });

  it("R10.5 creates one dedicated log group with 30-day retention and Delete policies, attached to the function", () => {
    const [logGroupId, logGroup] = onlyResource(built.template, "AWS::Logs::LogGroup");
    const cfnLogGroup = built.construct.logGroup.node.defaultChild as CfnLogGroup;
    expect(built.stack.getLogicalId(cfnLogGroup)).toBe(logGroupId);
    expect(logGroup.Properties?.RetentionInDays).toBe(30);
    expect(logGroup.DeletionPolicy).toBe("Delete");
    expect(logGroup.UpdateReplacePolicy).toBe("Delete");
    expect(fnProps.LoggingConfig).toEqual(expect.objectContaining({ LogGroup: { Ref: logGroupId } }));
  });

  it("R10.6 sets X-Ray tracing to Active", () => {
    expect(fnProps.TracingConfig).toEqual({ Mode: "Active" });
  });

  it("R10.8 sets exactly POWERTOOLS_SERVICE_NAME (the construct ID), NODE_OPTIONS and the given variables", () => {
    expect(fnProps.Environment).toEqual({ Variables: set.expectedEnvironment });
  });

  it("R10.9 sets no function name and no reserved concurrency", () => {
    expect(fnProps).not.toHaveProperty("FunctionName");
    expect(fnProps).not.toHaveProperty("ReservedConcurrentExecutions");
  });

  describe("R10.7 bundling", () => {
    let esbuild: SpawnCall;
    let bundleDir: string;

    beforeAll(() => {
      const esbuildCalls = built.spawnCalls.filter((c: SpawnCall) => c.args.includes("--platform=node"));
      expect(esbuildCalls).toHaveLength(1);
      esbuild = esbuildCalls[0] as SpawnCall;
      const code = fnProps.Code as { readonly S3Key?: unknown };
      const assetHash = String(code.S3Key).replace(/\.zip$/, "");
      bundleDir = path.join(built.app.outdir, `asset.${assetHash}`);
    });

    it("runs local esbuild once from the repository root, never Docker", () => {
      expect(esbuild.cwd).toBe(REPO_ROOT);
      expect(esbuild.args).toContain(ENTRY);
      const dockerCalls = built.spawnCalls.filter(
        (c: SpawnCall) => c.command === MISSING_DOCKER || path.basename(c.command) === "docker",
      );
      expect(dockerCalls).toEqual([]);
    });

    it("bundles as minified ESM with source maps and mainFields module,main", () => {
      expect(esbuild.args).toEqual(
        expect.arrayContaining(["--format=esm", "--minify", "--sourcemap", "--main-fields=module,main"]),
      );
      expect(esbuild.args.find((a: string) => a.startsWith("--outfile="))).toMatch(/index\.mjs$/);
    });

    it("bundles the AWS SDK: no module is marked external", () => {
      expect(esbuild.args.filter((a: string) => a.startsWith("--external:"))).toEqual([]);
    });

    it("writes index.mjs and its source map into the function's asset", () => {
      expect(readdirSync(bundleDir).sort()).toEqual(["index.mjs", "index.mjs.map"]);
      const code = readFileSync(path.join(bundleDir, "index.mjs"), "utf8");
      expect(code).toMatch(/export\s*\{[^}]*\bhandler\b[^}]*\}/);
      expect(code.trimEnd().endsWith("//# sourceMappingURL=index.mjs.map")).toBe(true);
      const map = JSON.parse(readFileSync(path.join(bundleDir, "index.mjs.map"), "utf8")) as {
        readonly sources: readonly string[];
      };
      expect(map.sources.some((s: string) => s.endsWith("fixtures/handler.ts"))).toBe(true);
    });

    it("produces a bundle Node can import and run as ESM", () => {
      const url = pathToFileURL(path.join(bundleDir, "index.mjs")).href;
      const script = `const { handler } = await import(${JSON.stringify(url)});
process.stdout.write(JSON.stringify(await handler({ name: "court" })));`;
      const result = childProcess.spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        encoding: "utf8",
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        statusCode: 200,
        body: JSON.stringify({ greeting: "hello court" }),
      });
    });
  });
});

describe.each(PROP_SETS)("R10.10 cdk-nag and RequireRetention ($name)", (set: PropSet) => {
  let built: CheckedBuild;

  beforeAll(() => {
    built = buildChecked(set);
  });

  it("synthesises with cdk-nag and RequireRetention registered, with no violation of any severity", () => {
    expect(built.violations).toEqual([]);
    expect(built.threw).toBe(false);
  });

  it("adds no warning or error annotations, so `cdk synth --strict` passes", () => {
    expect(built.threw).toBe(false);
    expect(built.messages.filter((m) => m.level === "warning" || m.level === "error")).toEqual([]);
  });

  it("acknowledges exactly the two D16 findings, each on the narrowest construct that produces it", () => {
    const role = built.construct.fn.role;
    expect(role).toBeDefined();
    const rolePath = role?.node.path ?? "";
    const policyPath = `${rolePath}/DefaultPolicy`;

    const acks = acknowledgements(built.app);
    expect(acks.map((a: Acknowledgement) => a.id).sort()).toEqual([IAM4_BASIC_EXECUTION, IAM5_XRAY_RESOURCE].sort());

    const iam4 = acks.find((a: Acknowledgement) => a.id === IAM4_BASIC_EXECUTION);
    const iam5 = acks.find((a: Acknowledgement) => a.id === IAM5_XRAY_RESOURCE);
    expect([rolePath, `${rolePath}/Resource`]).toContain(iam4?.path);
    expect([policyPath, `${policyPath}/Resource`]).toContain(iam5?.path);
  });

  it("R9.6 gives every acknowledgement a non-empty reason", () => {
    const acks = acknowledgements(built.app);
    expect(acks.length).toBeGreaterThan(0);
    for (const ack of acks) expect(ack.reason.trim()).not.toBe("");
  });
});
