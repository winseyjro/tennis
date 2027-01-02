// Tests for the DataTables construct and its wiring through StatefulStack: S02 Requirements 11.1–11.6, 13.2, 13.3
// (design D17, D21, D23; INFRASTRUCTURE.md §2 "Removal and deletion protection", §6.1, §8, §9), and S04
// Requirements 17.1–17.7 and 18.1–18.6 for UserPreferences, CourtSubscription and NotificationHistory (S04 D10).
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
import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { CloudAssembly } from "aws-cdk-lib/cx-api";
import { AwsSolutionsChecks } from "cdk-nag";
import { buildApp, type BuiltApp } from "../lib/app";
import { RequireRetention } from "../lib/aspects/RequireRetention";
import { BUDGET_ALERT_EMAIL, FORWARDING_ADDRESS, SUPPORT_ADDRESS, SUPPORT_FORWARD_TO, stages, type StageConfig, type StageName } from "../lib/config";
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

/**
 * The S04 tables' logical IDs, captured from their first synthesis at `DataTables/<construct ID>` (S04 task 10.2,
 * aws-cdk-lib 2.279.0). The same rule applies as for CourtAvailability: never update these to make a test pass.
 */
const USER_PREFERENCES_LOGICAL_ID = "DataTablesUserPreferencesE5A02176";
const COURT_SUBSCRIPTION_LOGICAL_ID = "DataTablesCourtSubscriptionC9E73F90";
const NOTIFICATION_HISTORY_LOGICAL_ID = "DataTablesNotificationHistory5A18C1D8";

/** TableV2 synthesises a global table (INFRASTRUCTURE.md §12 item 10), not AWS::DynamoDB::Table. */
const GLOBAL_TABLE = "AWS::DynamoDB::GlobalTable";
const LEGACY_TABLE = "AWS::DynamoDB::Table";

const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const STACK_ID = "DataTablesTest";

type KeySchema = ReadonlyArray<{ readonly AttributeName: string; readonly KeyType: string }>;

interface FixtureIndex {
  readonly IndexName: string;
  readonly KeySchema: KeySchema;
  readonly Projection: { readonly ProjectionType: string };
}

/** The shape of backend/test/fixtures/tables/*.json (S04 task 3.2: stream and indexes optional). */
interface AnyTableFixture {
  readonly KeySchema: KeySchema;
  readonly AttributeDefinitions: ReadonlyArray<{ readonly AttributeName: string; readonly AttributeType: string }>;
  readonly StreamViewType?: string;
  readonly GlobalSecondaryIndexes?: readonly FixtureIndex[];
}

/** CourtAvailability's fixture always names a stream view type, which the S02 cases below rely on. */
interface TableFixture extends AnyTableFixture {
  readonly StreamViewType: string;
}

const FIXTURE_DIR: string = path.resolve(__dirname, "..", "..", "backend", "test", "fixtures", "tables");

function loadAnyFixture(fileName: string): AnyTableFixture {
  const parsed = JSON.parse(readFileSync(path.join(FIXTURE_DIR, fileName), "utf8")) as AnyTableFixture;
  // Guards against an empty or reshaped fixture making the comparisons below vacuous.
  if (!Array.isArray(parsed.KeySchema) || parsed.KeySchema.length === 0) {
    throw new Error(`${fileName} has no KeySchema`);
  }
  if (!Array.isArray(parsed.AttributeDefinitions) || parsed.AttributeDefinitions.length === 0) {
    throw new Error(`${fileName} has no AttributeDefinitions`);
  }
  if (parsed.StreamViewType !== undefined && typeof parsed.StreamViewType !== "string") {
    throw new Error(`${fileName} has a non-string StreamViewType`);
  }
  if (parsed.GlobalSecondaryIndexes !== undefined) {
    if (!Array.isArray(parsed.GlobalSecondaryIndexes) || parsed.GlobalSecondaryIndexes.length === 0) {
      throw new Error(`${fileName} has an empty GlobalSecondaryIndexes`);
    }
  }
  return parsed;
}

function loadFixture(): TableFixture {
  const parsed = loadAnyFixture("court-availability.json");
  if (typeof parsed.StreamViewType !== "string") throw new Error("fixture has no StreamViewType");
  return parsed as TableFixture;
}

const FIXTURE: TableFixture = loadFixture();

/** The StatefulTables / DataTables property each table is exposed as (R17.7). */
type TableProp = "courtAvailability" | "userPreferences" | "courtSubscription" | "notificationHistory";

/**
 * One of the three tables S04 adds (DATA_MODEL.md §3.1, §3.2, §3.4; S04 design "DataTables (extended)"). Every
 * expectation in the S04 cases below comes from these values and the fixture, so the cases are the same for each
 * table.
 */
interface NewTableSpec {
  readonly constructId: "UserPreferences" | "CourtSubscription" | "NotificationHistory";
  readonly prop: TableProp;
  /** The locked logical ID (R18.4). */
  readonly logicalId: string;
  readonly fixtureFile: string;
  readonly fixture: AnyTableFixture;
  readonly ttlAttribute: string | undefined;
  readonly pitr: boolean;
}

function newTable(spec: Omit<NewTableSpec, "fixture">): NewTableSpec {
  return { ...spec, fixture: loadAnyFixture(spec.fixtureFile) };
}

const NEW_TABLES: readonly NewTableSpec[] = [
  newTable({
    constructId: "UserPreferences",
    prop: "userPreferences",
    logicalId: USER_PREFERENCES_LOGICAL_ID,
    fixtureFile: "user-preferences.json",
    ttlAttribute: undefined,
    pitr: true,
  }),
  newTable({
    constructId: "CourtSubscription",
    prop: "courtSubscription",
    logicalId: COURT_SUBSCRIPTION_LOGICAL_ID,
    fixtureFile: "court-subscription.json",
    ttlAttribute: undefined,
    pitr: false,
  }),
  newTable({
    constructId: "NotificationHistory",
    prop: "notificationHistory",
    logicalId: NOTIFICATION_HISTORY_LOGICAL_ID,
    fixtureFile: "notification-history.json",
    ttlAttribute: "ttl",
    pitr: false,
  }),
];

/** Every table's construct ID, in the order DataTables creates them. */
const ALL_TABLE_IDS: readonly string[] = ["CourtAvailability", ...NEW_TABLES.map((t: NewTableSpec) => t.constructId)];

/** The tables with PITR off, each of which carries one AwsSolutions-DDB3 acknowledgement (R18.5). */
const PITR_OFF_TABLE_IDS: readonly string[] = [
  "CourtAvailability",
  ...NEW_TABLES.filter((t: NewTableSpec) => !t.pitr).map((t: NewTableSpec) => t.constructId),
];

/**
 * A table's logical ID is `DataTables<ConstructId>` plus an 8-digit hash of its construct path (INFRASTRUCTURE.md §2
 * "Logical ID stability"). Used to find a table in a template; the S04 cases then compare it with the pinned ID.
 */
function logicalIdPattern(constructId: string): RegExp {
  return new RegExp(`^DataTables${constructId}[0-9A-F]{8}$`);
}

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

// Expected values below come from `retainData` only; the stage names and alarm flags are deliberately mixed.
// S07 added siteOrigins and adminPasswordAuth to StageConfig; DataTables reads neither (mechanical, S07 R15.8).
const PROD_S07 = { siteOrigins: [], adminPasswordAuth: false } as const;
const DEV_S07 = { siteOrigins: ["http://localhost:5173"], adminPasswordAuth: true } as const;
// S06 added hostedZone, sesIdentity, senderAddress and opsEmail; DataTables reads none (mechanical, S06 R15.10, D40).
const S06 = {
  hostedZone: { hostedZoneId: "Z0TABLESTEST", zoneName: "tables-test.test" },
  sesIdentity: "mail.tables-test.test",
  senderAddress: "notify@mail.tables-test.test",
  opsEmail: null,
  sandboxRecipients: [],
} as const;
// S09 added siteDomain and siteWwwRedirect; DataTables reads neither (mechanical, S09 R15.6).
// S13 added authSenderAddress and allowedRecipients; DataTables reads neither (mechanical).
const S09 = {
  siteDomain: "site.tables-test.test",
  siteWwwRedirect: false,
  authSenderAddress: null,
  allowedRecipients: null,
} as const;
const CONFIGS: readonly ConfigCase[] = [
  {
    name: "prod, retainData true",
    config: { stage: "prod", env: ENV, alarms: true, retainData: true, ...PROD_S07, ...S06, ...S09 },
  },
  {
    name: "dev, retainData false",
    config: { stage: "dev", env: ENV, alarms: false, retainData: false, ...DEV_S07, ...S06, ...S09 },
  },
  {
    name: "prod, retainData false",
    config: { stage: "prod", env: ENV, alarms: true, retainData: false, ...PROD_S07, ...S06, ...S09 },
  },
  {
    name: "dev, retainData true",
    config: { stage: "dev", env: ENV, alarms: false, retainData: true, ...DEV_S07, ...S06, ...S09 },
  },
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

/**
 * The one global table whose logical ID has the form `DataTables<constructId><hash>`. Found by logical ID rather than
 * by position, because from S04 the construct holds four tables.
 */
function tableFor(template: Template, constructId: string): [string, CfnResource] {
  const pattern: RegExp = logicalIdPattern(constructId);
  const found = (Object.entries(template.findResources(GLOBAL_TABLE)) as Array<[string, CfnResource]>).filter(
    ([id]: [string, CfnResource]) => pattern.test(id),
  );
  if (found.length !== 1) {
    throw new Error(`expected one ${GLOBAL_TABLE} matching ${pattern.source}, found ${found.length}`);
  }
  return found[0] as [string, CfnResource];
}

/** `source[prop]`, typed: DataTables and StatefulTables both declare every TableProp. */
function exposedTable(source: Readonly<Record<TableProp, ITableV2>>, prop: TableProp): ITableV2 {
  return source[prop];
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
    [logicalId, table] = tableFor(build.template, "CourtAvailability");
  });

  describe("R11.1 CourtAvailability table definition", () => {
    // S04 R17.1 widened this table list from one table to four (S04 R19.7).
    it("R17.1 creates exactly four TableV2s (AWS::DynamoDB::GlobalTable) and no AWS::DynamoDB::Table", () => {
      const ids: string[] = Object.keys(build.template.findResources(GLOBAL_TABLE));
      expect(ids).toHaveLength(4);
      for (const constructId of ALL_TABLE_IDS) {
        expect(ids.filter((id: string) => logicalIdPattern(constructId).test(id))).toHaveLength(1);
      }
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

    // S04 R18.5 widened this acknowledgement list from CourtAvailability's one to one per PITR-off table (S04 R19.7).
    it("R18.5 acknowledges AwsSolutions-DDB3 (D23) on each PITR-off table, with reasons; not UserPreferences", () => {
      const acks: Acknowledgement[] = acknowledgements(build.stack);
      expect(acks.map((a: Acknowledgement) => a.id)).toEqual(PITR_OFF_TABLE_IDS.map(() => "AwsSolutions-DDB3"));
      // The table L2 or its CfnGlobalTable: the narrowest constructs that can carry the finding
      // (INFRASTRUCTURE.md §8).
      const pathPattern = new RegExp(`^${STACK_ID}/DataTables/([A-Za-z]+)(/Resource)?$`);
      const tableIds: string[] = acks.map((ack: Acknowledgement) => {
        const match: RegExpExecArray | null = pathPattern.exec(ack.path);
        if (match === null) throw new Error(`acknowledgement on ${ack.path}, not on a table`);
        expect(ack.reason.trim().length).toBeGreaterThan(0);
        return match[1] as string;
      });
      expect([...tableIds].sort()).toEqual([...PITR_OFF_TABLE_IDS].sort());
      expect(tableIds).not.toContain("UserPreferences");
    });
  });

  describe.each(NEW_TABLES)("S04 $constructId table", (spec: NewTableSpec) => {
    let newLogicalId: string;
    let newTableResource: CfnResource;

    beforeAll(() => {
      [newLogicalId, newTableResource] = tableFor(build.template, spec.constructId);
    });

    it(`R17.1 / R18.4 is a TableV2 at DataTables/${spec.constructId}, so its logical ID is ${spec.logicalId}`, () => {
      expect(newTableResource.Type).toBe(GLOBAL_TABLE);
      expect(newLogicalId).toBe(spec.logicalId);
    });

    it(`R17.6 has the key schema of ${spec.fixtureFile}`, () => {
      expect(newTableResource.Properties["KeySchema"]).toEqual(spec.fixture.KeySchema);
    });

    it(`R17.6 has the attribute definitions of ${spec.fixtureFile}, and no others`, () => {
      const definitions = newTableResource.Properties[
        "AttributeDefinitions"
      ] as AnyTableFixture["AttributeDefinitions"];
      expect(sortedByName(definitions)).toEqual(sortedByName(spec.fixture.AttributeDefinitions));
    });

    const viewType: string | undefined = spec.fixture.StreamViewType;
    it(`R17.2–R17.4 / R17.6 has the stream of ${spec.fixtureFile}: ${viewType ?? "no stream"}`, () => {
      const expected = viewType === undefined ? undefined : { StreamViewType: viewType };
      expect(newTableResource.Properties["StreamSpecification"]).toEqual(expected);
    });

    const indexes: string =
      spec.fixture.GlobalSecondaryIndexes?.map((i: FixtureIndex) => i.IndexName).join(", ") ?? "no index";
    it(`R17.2–R17.4 / R17.6 has the global secondary indexes of ${spec.fixtureFile}: ${indexes}`, () => {
      expect(newTableResource.Properties["GlobalSecondaryIndexes"]).toEqual(spec.fixture.GlobalSecondaryIndexes);
      // The replica lists each index by name only: no per-replica capacity, contributor insights or table class.
      const replicaIndexes = spec.fixture.GlobalSecondaryIndexes?.map((i: FixtureIndex) => ({
        IndexName: i.IndexName,
      }));
      expect(onlyReplica(newTableResource)["GlobalSecondaryIndexes"]).toEqual(replicaIndexes);
    });

    if (spec.constructId === "CourtSubscription") {
      it("R17.3 the index is SubscriptionsByUser: userId HASH, courtDayHour RANGE, KEYS_ONLY", () => {
        // Spelled out as well as compared with the fixture, so an edit to both can't change the index unnoticed.
        expect(newTableResource.Properties["GlobalSecondaryIndexes"]).toEqual([
          {
            IndexName: "SubscriptionsByUser",
            KeySchema: [
              { AttributeName: "userId", KeyType: "HASH" },
              { AttributeName: "courtDayHour", KeyType: "RANGE" },
            ],
            Projection: { ProjectionType: "KEYS_ONLY" },
          },
        ]);
      });
    }

    const ttl: string | undefined = spec.ttlAttribute;
    it(`R17.2–R17.4 ${ttl === undefined ? "has no TTL" : `uses TTL attribute \`${ttl}\`, enabled`}`, () => {
      const expected = ttl === undefined ? undefined : { AttributeName: ttl, Enabled: true };
      expect(newTableResource.Properties["TimeToLiveSpecification"]).toEqual(expected);
    });

    it("R17.5 bills on demand", () => {
      expect(newTableResource.Properties["BillingMode"]).toBe("PAY_PER_REQUEST");
    });

    it("R17.5 uses the AWS-owned encryption key: no customer or AWS-managed KMS key on table or replica", () => {
      const sse = newTableResource.Properties["SSESpecification"];
      if (sse !== undefined) expect(sse).toEqual({ SSEEnabled: false });
      expect(onlyReplica(newTableResource)["SSESpecification"]).toBeUndefined();
    });

    it("R17.5 has one replica, in the stack's region", () => {
      expect(onlyReplica(newTableResource)["Region"]).toBe(ENV.region);
    });

    it("R17.5 sets no physical name (no TableName)", () => {
      expect(newTableResource.Properties["TableName"]).toBeUndefined();
    });

    it(`R18.3 has point-in-time recovery ${spec.pitr ? "on" : "off"}, whatever the stage`, () => {
      const pitr = onlyReplica(newTableResource)["PointInTimeRecoverySpecification"];
      if (spec.pitr) {
        expect(pitr).toEqual({ PointInTimeRecoveryEnabled: true });
      } else if (pitr !== undefined) {
        expect(pitr).toEqual({ PointInTimeRecoveryEnabled: false });
      }
    });

    it("R17.2–R17.5 sets exactly the properties its definition needs, and nothing else", () => {
      // As for CourtAvailability: an exact key list makes any new property a visible, reviewed change.
      const required: string[] = ["AttributeDefinitions", "BillingMode", "KeySchema", "Replicas"];
      if (spec.fixture.StreamViewType !== undefined) required.push("StreamSpecification");
      if (spec.fixture.GlobalSecondaryIndexes !== undefined) required.push("GlobalSecondaryIndexes");
      if (spec.ttlAttribute !== undefined) required.push("TimeToLiveSpecification");
      // SSESpecification may be written as SSEEnabled false (checked above) or left out.
      const allowed = new Set([...required, "SSESpecification"]);
      const keys: string[] = Object.keys(newTableResource.Properties);
      expect(keys.filter((k: string) => !allowed.has(k))).toEqual([]);
      expect(required.filter((k: string) => !keys.includes(k))).toEqual([]);

      const replicaAllowed = new Set(["Region", "DeletionProtectionEnabled", "PointInTimeRecoverySpecification"]);
      if (spec.fixture.GlobalSecondaryIndexes !== undefined) replicaAllowed.add("GlobalSecondaryIndexes");
      expect(Object.keys(onlyReplica(newTableResource)).filter((k: string) => !replicaAllowed.has(k))).toEqual([]);
    });

    const policy: string = config.retainData ? "Retain" : "Delete";

    it(`R18.1 / R18.2 has DeletionPolicy and UpdateReplacePolicy ${policy}`, () => {
      expect(newTableResource.DeletionPolicy).toBe(policy);
      expect(newTableResource.UpdateReplacePolicy).toBe(policy);
    });

    it(`R18.1 / R18.2 has deletion protection ${config.retainData ? "on" : "off"}`, () => {
      expect(onlyReplica(newTableResource)["DeletionProtectionEnabled"] ?? false).toBe(config.retainData);
    });

    it(`R17.7 DataTables exposes ${spec.prop} as the synthesised table`, () => {
      const exposed: ITableV2 = exposedTable(build.dataTables, spec.prop);
      expect(build.stack.resolve(exposed.tableName)).toEqual({ Ref: newLogicalId });
      if (spec.fixture.StreamViewType !== undefined) {
        // S07's subscription-sync event source mapping needs the stream ARN from this reference.
        expect(exposed.tableStreamArn).toBeDefined();
      }
    });
  });
});

describe("R13.3 control: RequireRetention sees the CourtAvailability table", () => {
  // Without this control, the no-error checks above would also pass if the aspect never visited the table type
  // that TableV2 emits. A plain App, as in RequireRetention.test.ts: cdk.json's
  // @aws-cdk/core:annotationsInValidationReport makes the expected error fail synthesis in a CLI-like app.
  function destroyTableErrors(): string[] {
    const app: App = new App();
    const stack = new Stack(app, STACK_ID, { env: ENV });
    Aspects.of(stack).add(new RequireRetention({ requireRetainedTables: true }), { priority: AspectPriority.READONLY });
    new DataTables(stack, "DataTables", {
      config: { stage: "dev", env: ENV, alarms: false, retainData: false, ...DEV_S07, ...S06, ...S09 },
    });
    return Annotations.fromStack(stack)
      .findError("*", Match.anyValue())
      .map((e) => e.id);
  }

  // S04 R18.6 widened this table list from CourtAvailability alone to all four tables (S04 R19.7).
  it("reports an error for a DESTROY table in a stack that requires retained tables", () => {
    expect(destroyTableErrors().sort()).toEqual(
      ALL_TABLE_IDS.map((id: string) => `/${STACK_ID}/DataTables/${id}/Resource`).sort(),
    );
  });

  it.each(NEW_TABLES.map((t: NewTableSpec) => t.constructId))(
    "R18.6 control: reports an error for the DESTROY %s table",
    (constructId: string) => {
      expect(destroyTableErrors()).toContain(`/${STACK_ID}/DataTables/${constructId}/Resource`);
    },
  );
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
    built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });
    assembly = app.synth();
  });

  function template(stackId: string): Template {
    return Template.fromJSON(assembly.getStackByName(stackId).template as Record<string, unknown>);
  }

  // S04 R17.1 widened this table list from CourtAvailability alone to four tables (S04 R19.7).
  it.each(STATEFUL_IDS)("R11.4 %s: the table keeps the locked logical ID", (_stage: StageName, stackId: string) => {
    const ids: string[] = Object.keys(template(stackId).findResources(GLOBAL_TABLE));
    expect(ids).toContain(COURT_AVAILABILITY_LOGICAL_ID);
    expect(ids).toHaveLength(4);
    expect(template(stackId).findResources(LEGACY_TABLE)).toEqual({});
  });

  // [stack ID, construct ID, prop, stage, spec]: the leading strings fill the case titles.
  type StatefulNewTable = readonly [string, string, TableProp, StageName, NewTableSpec];
  const STATEFUL_NEW_TABLES: readonly StatefulNewTable[] = STATEFUL_IDS.flatMap(
    ([stage, stackId]: readonly [StageName, string]) =>
      NEW_TABLES.map((spec: NewTableSpec): StatefulNewTable => [stackId, spec.constructId, spec.prop, stage, spec]),
  );

  it.each(STATEFUL_NEW_TABLES)(
    "R17.1 / R18.4 %s: one %s table, with its locked logical ID",
    (stackId: string, _constructId: string, _prop: TableProp, _stage: StageName, spec: NewTableSpec) => {
      const [id] = tableFor(template(stackId), spec.constructId);
      expect(id).toBe(spec.logicalId);
    },
  );

  it.each(NEW_TABLES)("R18.4 $constructId has the same logical ID in both Stateful stacks", (spec: NewTableSpec) => {
    const [prodId] = tableFor(template("TennisProd-Stateful"), spec.constructId);
    const [devId] = tableFor(template("TennisDev-Stateful"), spec.constructId);
    expect(devId).toBe(prodId);
  });

  it.each(STATEFUL_IDS)("R18.1 / R18.2 %s: every table's retention follows retainData", (stage: StageName, stackId) => {
    const retainData = (stages.find((s: StageConfig) => s.stage === stage) as StageConfig).retainData;
    const policy = retainData ? "Retain" : "Delete";
    const tables = Object.values(template(stackId).findResources(GLOBAL_TABLE)) as CfnResource[];
    expect(tables).toHaveLength(4);
    for (const t of tables) {
      expect([t.DeletionPolicy, t.UpdateReplacePolicy]).toEqual([policy, policy]);
      expect(onlyReplica(t)["DeletionProtectionEnabled"] ?? false).toBe(retainData);
    }
  });

  it.each(STATEFUL_NEW_TABLES)(
    "R17.7 %s exposes the %s table it synthesises as tables.%s",
    (stackId: string, _constructId: string, _prop: TableProp, stage: StageName, spec: NewTableSpec) => {
      const stateful = built.stages[stage].stateful;
      const [id] = tableFor(template(stackId), spec.constructId);
      expect(stateful.resolve(exposedTable(stateful.tables, spec.prop).tableName)).toEqual({ Ref: id });
    },
  );

  it.each(STATEFUL_IDS)("R17.7 %s: StatefulTables exposes exactly the four tables", (stage: StageName) => {
    expect(Object.keys(built.stages[stage].stateful.tables).sort()).toEqual(
      ["courtAvailability", ...NEW_TABLES.map((t: NewTableSpec) => t.prop)].sort(),
    );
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
    const { stateful, edge } = buildApp(scratch, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    }).stages.prod;
    const appStack = new AppStack(scratch, "AppProbe", {
      env: prod.env,
      config: prod,
      tables: stateful.tables,
      auth: stateful.auth,
      edge: edge.edge,
    });
    expect(appStack).toBeInstanceOf(AppStack);
  });

  it.each(STATEFUL_IDS)("R13.3 %s has no RequireRetention (or other) error annotation", (_stage, stackId: string) => {
    const errors = assembly.getStackByName(stackId).messages.filter((m) => m.level === "error");
    expect(errors).toEqual([]);
  });
});
