// Tests for the DataTables construct and its wiring through StatefulStack: Requirements 11.1–11.6, 13.2, 13.3
// (design D17, D21, D23; INFRASTRUCTURE.md §2 "Removal and deletion protection", §6.1, §8, §9).
//
// Two levels:
// - The construct alone in a bare stack, for every table setting. Four stage configs are used, including two with
//   `retainData` swapped relative to the stage name, so a construct that keys off `stage` instead of `retainData`
//   fails.
// - The real buildApp output, for what only the app shows: the locked logical ID in both Stateful stacks, the typed
//   `tables` prop, and that RequireRetention and cdk-nag pass on the finished stacks.
//
// The key schema, attribute definitions and stream view type are compared with the fixture the backend integration
// tests create their DynamoDB Local tables from, so the deployed table and the tested table can't drift (D17).
import { readFileSync } from "node:fs";
import path from "node:path";
import { App, AspectPriority, Aspects, Stack, Validations } from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import type { CloudAssembly } from "aws-cdk-lib/cx-api";
import { AwsSolutionsChecks } from "cdk-nag";
import { buildApp, type BuiltApp } from "../lib/app";
import { RequireRetention } from "../lib/aspects/RequireRetention";
import { stages, type StageConfig, type StageName } from "../lib/config";
import { DataTables } from "../lib/constructs/DataTables";
import { AppStack } from "../lib/stacks/AppStack";
import { type Acknowledgement, acknowledgements, newCliLikeApp, synthViolations } from "./helpers/cdkApp";

/**
 * The CourtAvailability logical ID. Captured from the first synthesis of a TableV2 at `DataTables/CourtAvailability`
 * (aws-cdk-lib 2.279.0); the stack name isn't part of it, so both Stateful stacks share it. Changing it would make
 * CloudFormation replace the table, which in prod means a new stream ARN and an orphaned event source mapping
 * (INFRASTRUCTURE.md §2 "Logical ID stability"). Never update this value to make the test pass.
 */
const COURT_AVAILABILITY_LOGICAL_ID = "DataTablesCourtAvailabilityDAB38167";

/** TableV2 synthesises a global table (INFRASTRUCTURE.md §12 item 10), not AWS::DynamoDB::Table. */
const GLOBAL_TABLE = "AWS::DynamoDB::GlobalTable";
const LEGACY_TABLE = "AWS::DynamoDB::Table";

const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const STACK_ID = "DataTablesTest";

interface TableFixture {
  readonly KeySchema: ReadonlyArray<{ readonly AttributeName: string; readonly KeyType: string }>;
  readonly AttributeDefinitions: ReadonlyArray<{ readonly AttributeName: string; readonly AttributeType: string }>;
  readonly StreamViewType: string;
}

const FIXTURE_PATH: string = path.resolve(
  __dirname,
  "..",
  "..",
  "backend",
  "test",
  "fixtures",
  "tables",
  "court-availability.json",
);

function loadFixture(): TableFixture {
  const parsed = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as TableFixture;
  // Guards against an empty or reshaped fixture making the comparisons below vacuous.
  if (!Array.isArray(parsed.KeySchema) || parsed.KeySchema.length === 0) throw new Error("fixture has no KeySchema");
  if (!Array.isArray(parsed.AttributeDefinitions) || parsed.AttributeDefinitions.length === 0) {
    throw new Error("fixture has no AttributeDefinitions");
  }
  if (typeof parsed.StreamViewType !== "string") throw new Error("fixture has no StreamViewType");
  return parsed;
}

const FIXTURE: TableFixture = loadFixture();

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

// Expected values below come from `retainData` only; the stage names and alarm flags are deliberately mixed.
const CONFIGS: readonly ConfigCase[] = [
  { name: "prod, retainData true", config: { stage: "prod", env: ENV, alarms: true, retainData: true } },
  { name: "dev, retainData false", config: { stage: "dev", env: ENV, alarms: false, retainData: false } },
  { name: "prod, retainData false", config: { stage: "prod", env: ENV, alarms: true, retainData: false } },
  { name: "dev, retainData true", config: { stage: "dev", env: ENV, alarms: false, retainData: true } },
];

interface CfnResource {
  readonly Type: string;
  readonly Properties: Record<string, unknown>;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
}

interface Replica {
  readonly Region?: unknown;
  readonly DeletionProtectionEnabled?: unknown;
  readonly [key: string]: unknown;
}

interface ConstructBuild {
  readonly stack: Stack;
  readonly dataTables: DataTables;
  readonly template: Template;
}

function buildConstruct(config: StageConfig): ConstructBuild {
  const app: App = newCliLikeApp();
  const stack = new Stack(app, STACK_ID, { env: ENV });
  const dataTables = new DataTables(stack, "DataTables", { config });
  return { stack, dataTables, template: Template.fromStack(stack) };
}

function onlyTable(template: Template): [string, CfnResource] {
  const found = Object.entries(template.findResources(GLOBAL_TABLE)) as Array<[string, CfnResource]>;
  expect(found).toHaveLength(1);
  return found[0] as [string, CfnResource];
}

function onlyReplica(table: CfnResource): Replica {
  const replicas = table.Properties["Replicas"];
  expect(Array.isArray(replicas)).toBe(true);
  expect(replicas).toHaveLength(1);
  return (replicas as Replica[])[0] as Replica;
}

function sortedByName<T extends { readonly AttributeName: string }>(items: readonly T[]): T[] {
  return [...items].sort((a: T, b: T) => a.AttributeName.localeCompare(b.AttributeName));
}

describe.each(CONFIGS)("DataTables ($name)", ({ config }: ConfigCase) => {
  let build: ConstructBuild;
  let logicalId: string;
  let table: CfnResource;

  beforeAll(() => {
    build = buildConstruct(config);
    [logicalId, table] = onlyTable(build.template);
  });

  describe("R11.1 CourtAvailability table definition", () => {
    it("creates exactly one table, as a TableV2 (AWS::DynamoDB::GlobalTable), and no AWS::DynamoDB::Table", () => {
      expect(Object.keys(build.template.findResources(GLOBAL_TABLE))).toHaveLength(1);
      expect(build.template.findResources(LEGACY_TABLE)).toEqual({});
    });

    it("R11.6 has the fixture's key schema: courtDate HASH, startTime RANGE", () => {
      expect(table.Properties["KeySchema"]).toEqual(FIXTURE.KeySchema);
    });

    it("R11.6 has the fixture's attribute definitions (both strings), and no others", () => {
      const definitions = table.Properties["AttributeDefinitions"] as TableFixture["AttributeDefinitions"];
      expect(sortedByName(definitions)).toEqual(sortedByName(FIXTURE.AttributeDefinitions));
    });

    it("R11.6 streams NEW_AND_OLD_IMAGES, the fixture's stream view type", () => {
      expect(FIXTURE.StreamViewType).toBe("NEW_AND_OLD_IMAGES");
      expect(table.Properties["StreamSpecification"]).toEqual({ StreamViewType: FIXTURE.StreamViewType });
    });

    it("uses TTL attribute `ttl`, enabled", () => {
      expect(table.Properties["TimeToLiveSpecification"]).toEqual({ AttributeName: "ttl", Enabled: true });
    });

    it("bills on demand", () => {
      // Provisioned capacity settings are ruled out by the exact property list below.
      expect(table.Properties["BillingMode"]).toBe("PAY_PER_REQUEST");
    });

    it("uses the AWS-owned encryption key: no customer or AWS-managed KMS key on the table or its replica", () => {
      // GlobalTable with SSESpecification absent, or SSEEnabled false, is encrypted with the AWS-owned key at no cost
      // (INFRASTRUCTURE.md §6.1). SSEEnabled true would mean a KMS key.
      const sse = table.Properties["SSESpecification"];
      if (sse !== undefined) expect(sse).toEqual({ SSEEnabled: false });
      expect(onlyReplica(table)["SSESpecification"]).toBeUndefined();
    });

    it("leaves point-in-time recovery off, in every stage (INFRASTRUCTURE.md §2: rebuilt by the next poll)", () => {
      const pitr = onlyReplica(table)["PointInTimeRecoverySpecification"];
      if (pitr !== undefined) expect(pitr).toEqual({ PointInTimeRecoveryEnabled: false });
    });

    it("has one replica, in the stack's region", () => {
      expect(onlyReplica(table)["Region"]).toBe(ENV.region);
    });

    it("sets no physical name (R12.7: no TableName)", () => {
      expect(table.Properties["TableName"]).toBeUndefined();
    });

    it("sets nothing else: no index, table class, contributor insights or other extra property", () => {
      // An exact key list makes any new property a visible, reviewed change instead of a silent one.
      const allowed = new Set([
        "AttributeDefinitions",
        "BillingMode",
        "KeySchema",
        "Replicas",
        "SSESpecification",
        "StreamSpecification",
        "TimeToLiveSpecification",
      ]);
      expect(Object.keys(table.Properties).filter((k: string) => !allowed.has(k))).toEqual([]);
      const replicaAllowed = new Set(["Region", "DeletionProtectionEnabled", "PointInTimeRecoverySpecification"]);
      expect(Object.keys(onlyReplica(table)).filter((k: string) => !replicaAllowed.has(k))).toEqual([]);
    });

    it("has construct ID CourtAvailability under DataTables, so its logical ID is the locked one", () => {
      expect(logicalId).toBe(COURT_AVAILABILITY_LOGICAL_ID);
    });
  });

  describe("R11.2 / R11.3 removal and deletion protection follow retainData", () => {
    const policy: string = config.retainData ? "Retain" : "Delete";

    it(`has DeletionPolicy and UpdateReplacePolicy ${policy}`, () => {
      expect(table.DeletionPolicy).toBe(policy);
      expect(table.UpdateReplacePolicy).toBe(policy);
    });

    it(`has deletion protection ${config.retainData ? "on" : "off"}`, () => {
      // Off may be written as false or left out; both leave the table deletable.
      expect(onlyReplica(table)["DeletionProtectionEnabled"] ?? false).toBe(config.retainData);
    });
  });

  describe("exposes the table for AppStack (R11.5)", () => {
    it("courtAvailability is the synthesised table, with its stream", () => {
      expect(build.stack.resolve(build.dataTables.courtAvailability.tableName)).toEqual({ Ref: logicalId });
      // The stream-handler's DynamoEventSource (task 11) needs the stream ARN from this reference.
      expect(build.dataTables.courtAvailability.tableStreamArn).toBeDefined();
    });
  });

  describe("R13.3 RequireRetention", () => {
    it("adds no error annotation with requireRetainedTables = retainData, as buildApp registers it", () => {
      const app: App = newCliLikeApp();
      const stack = new Stack(app, STACK_ID, { env: ENV });
      Aspects.of(stack).add(new RequireRetention({ requireRetainedTables: config.retainData }), {
        priority: AspectPriority.READONLY,
      });
      new DataTables(stack, "DataTables", { config });
      expect(Annotations.fromStack(stack).findError("*", Match.anyValue())).toEqual([]);
    });
  });

  describe("R13.2 cdk-nag", () => {
    it("synthesises with cdk-nag registered and reports no violation of any severity", () => {
      const app: App = newCliLikeApp();
      Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
      const stack = new Stack(app, STACK_ID, { env: ENV });
      new DataTables(stack, "DataTables", { config });
      const { threw, violations } = synthViolations(app);
      expect(violations).toEqual([]);
      expect(threw).toBe(false);
    });

    it("acknowledges exactly AwsSolutions-DDB3 (D23), on the CourtAvailability table, with a reason", () => {
      const acks: Acknowledgement[] = acknowledgements(build.stack);
      expect(acks.map((a: Acknowledgement) => a.id)).toEqual(["AwsSolutions-DDB3"]);
      const [ack] = acks;
      if (ack === undefined) throw new Error("no acknowledgement");
      // The table L2 or its CfnGlobalTable: the narrowest constructs that can carry the finding (INFRASTRUCTURE.md §8).
      expect(ack.path).toMatch(new RegExp(`^${STACK_ID}/DataTables/CourtAvailability(/Resource)?$`));
      expect(ack.reason.trim().length).toBeGreaterThan(0);
    });
  });
});

describe("R13.3 control: RequireRetention sees the CourtAvailability table", () => {
  it("reports an error for a DESTROY table in a stack that requires retained tables", () => {
    // Without this control, the no-error checks above would also pass if the aspect never visited the table type
    // that TableV2 emits. A plain App, as in RequireRetention.test.ts: cdk.json's
    // @aws-cdk/core:annotationsInValidationReport makes the expected error fail synthesis in a CLI-like app.
    const app: App = new App();
    const stack = new Stack(app, STACK_ID, { env: ENV });
    Aspects.of(stack).add(new RequireRetention({ requireRetainedTables: true }), { priority: AspectPriority.READONLY });
    new DataTables(stack, "DataTables", { config: { stage: "dev", env: ENV, alarms: false, retainData: false } });
    const errors = Annotations.fromStack(stack).findError("*", Match.anyValue());
    expect(errors.map((e) => e.id)).toEqual([`/${STACK_ID}/DataTables/CourtAvailability/Resource`]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The real app (buildApp with config.ts stages): the table in both Stateful stacks, through typed props.
// ---------------------------------------------------------------------------------------------------------------

const STATEFUL_IDS: ReadonlyArray<readonly [StageName, string]> = [
  ["prod", "TennisProd-Stateful"],
  ["dev", "TennisDev-Stateful"],
];

describe("buildApp(config.ts stages): CourtAvailability in StatefulStack", () => {
  let built: BuiltApp;
  let assembly: CloudAssembly;

  beforeAll(() => {
    const app: App = newCliLikeApp();
    built = buildApp(app, stages);
    assembly = app.synth();
  });

  function template(stackId: string): Template {
    return Template.fromJSON(assembly.getStackByName(stackId).template as Record<string, unknown>);
  }

  it.each(STATEFUL_IDS)("R11.4 %s: the table keeps the locked logical ID", (_stage: StageName, stackId: string) => {
    expect(Object.keys(template(stackId).findResources(GLOBAL_TABLE))).toEqual([COURT_AVAILABILITY_LOGICAL_ID]);
    expect(template(stackId).findResources(LEGACY_TABLE)).toEqual({});
  });

  it.each(STATEFUL_IDS)("R11.2 / R11.3 %s: retention follows the stage's retainData", (stage: StageName, stackId) => {
    const retainData = (stages.find((s: StageConfig) => s.stage === stage) as StageConfig).retainData;
    const policy = retainData ? "Retain" : "Delete";
    template(stackId).hasResource(GLOBAL_TABLE, {
      DeletionPolicy: policy,
      UpdateReplacePolicy: policy,
    });
  });

  it("R11.2 config.ts keeps prod retained and dev disposable (the expectations above depend on it)", () => {
    expect(stages.map((s: StageConfig) => [s.stage, s.retainData])).toEqual([
      ["prod", true],
      ["dev", false],
    ]);
  });

  it.each(STATEFUL_IDS)("R11.5 %s exposes tables.courtAvailability, the table it synthesises", (stage: StageName) => {
    const stateful = built.stages[stage].stateful;
    expect(stateful.resolve(stateful.tables.courtAvailability.tableName)).toEqual({
      Ref: COURT_AVAILABILITY_LOGICAL_ID,
    });
  });

  it("R11.5 AppStackProps takes the StatefulStack's tables as a typed prop", () => {
    // Compile-time check as much as a run-time one: `tables` must be part of AppStackProps with the StatefulTables
    // type. A scratch app keeps the app under test unchanged.
    const scratch: App = newCliLikeApp();
    const prod = stages.find((s: StageConfig) => s.stage === "prod") as StageConfig;
    const stateful = buildApp(scratch, stages).stages.prod.stateful;
    const appStack = new AppStack(scratch, "AppProbe", { env: prod.env, config: prod, tables: stateful.tables });
    expect(appStack).toBeInstanceOf(AppStack);
  });

  it.each(STATEFUL_IDS)("R13.3 %s has no RequireRetention (or other) error annotation", (_stage, stackId: string) => {
    const errors = assembly.getStackByName(stackId).messages.filter((m) => m.level === "error");
    expect(errors).toEqual([]);
  });
});
