// Tests for the NotificationEngine construct and its place in AppStack: Requirements 1.1–1.5, 12.1–12.8, 13.2, 13.3
// (design D2, D22, D23, D29; INFRASTRUCTURE.md §6.4, §7, §8, §9). Blocks prefixed S05 use 05-court-polling's
// requirement numbers (R1, R9, R10; S05 design D1, D16, D19). Blocks prefixed S07 use 07-auth-and-preferences-api's
// (R12, R13.4–R13.6, R15.5; S07 design D15–D19, D26): the SubscriptionSync function, its UserPreferences stream
// mapping and the SyncFailures queue. Blocks prefixed S06 use 06-matching-and-notification's (R4.10, R11, R12; S06
// design D24–D26): the user-notification queues, the stream handler's AP-04 lookup and enqueue, and the Notifier with
// its mapping and permissions.
//
// Two builds keep the number of bundling synths small (each build runs esbuild for the engine's functions):
// - The construct in a plain app: a real StatefulStack for the table and a bare stack holding the NotificationEngine
//   and, from S06, the Monitoring and EmailSending it takes its sending settings from (as AppStack builds them).
//   Neither adds a function, queue, mapping, role or IAM policy, so every one of those in that template belongs to
//   the engine. No cdk-nag, so a finding can't hide a setting failure behind ValidationFailed. Every setting is
//   asserted here.
// - buildApp with the config.ts stages, for what only the finished app shows: AppStack creates the engine, cdk-nag
//   and RequireRetention pass with exactly the D23 acknowledgements, and references stay weak.
//
// Expected values are written from INFRASTRUCTURE.md §6.4 and §7, not read from the implementation. Values that cross
// the stack boundary appear as Fn::GetStackOutput (weak references, cdk.json); they are resolved through the Stateful
// template's outputs so the checks name the locked table logical ID.
//
// Bundling must use local esbuild (INFRASTRUCTURE.md §12 item 2): CDK_DOCKER points at a missing binary, as in
// TennisFunction.test.ts, so a fallback to Docker fails instead of making the suite slow.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as ts from "typescript";
import { type App, CfnElement, Stack } from "aws-cdk-lib";
import { Capture, Match, Template } from "aws-cdk-lib/assertions";
import { Schedule } from "aws-cdk-lib/aws-scheduler";
import { Queue } from "aws-cdk-lib/aws-sqs";
import type { CloudAssembly } from "aws-cdk-lib/cx-api";
import type { IConstruct } from "constructs";
import { buildApp, type BuiltApp } from "../lib/app";
import { BUDGET_ALERT_EMAIL, FORWARDING_ADDRESS, SUPPORT_ADDRESS, SUPPORT_FORWARD_TO, stages, type StageConfig, type StageName } from "../lib/config";
import { EmailSending } from "../lib/constructs/EmailSending";
import { Monitoring } from "../lib/constructs/Monitoring";
import { entry, NotificationEngine } from "../lib/constructs/NotificationEngine";
import { REPO_ROOT, TennisFunction } from "../lib/constructs/TennisFunction";
import { StatefulStack } from "../lib/stacks/StatefulStack";
import { type Acknowledgement, acknowledgements, newCliLikeApp, synthViolations } from "./helpers/cdkApp";

const MISSING_DOCKER = "/nonexistent/docker-for-notification-engine-tests";
const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const CONFIG: StageConfig = {
  stage: "dev",
  env: ENV,
  alarms: false,
  retainData: false,
  siteOrigins: ["http://localhost:5173"],
  adminPasswordAuth: true,
  // S06 StageConfig fields (mechanical, S06 R15.10, D40); values unlike config.ts.
  hostedZone: { hostedZoneId: "Z0ENGINETEST", zoneName: "engine-test.test" },
  sesIdentity: "mail.engine-test.test",
  senderAddress: "notify@mail.engine-test.test",
  opsEmail: null,
  // On `.test`, so the R12.2 case checks a recipient identity ARN without naming a real mailbox (S06 R10.4, D41).
  sandboxRecipients: ["sandbox@engine-test.test"],
  // S09 StageConfig fields (mechanical, S09 R15.6); the engine reads neither.
  siteDomain: "site.engine-test.test",
  siteWwwRedirect: false,
  // S13 StageConfig fields (mechanical): no sender for the pool, no allow-list.
  authSenderAddress: null,
  allowedRecipients: null,
};
const STATEFUL_ID = "EngineTest-Stateful";
const ENGINE_STACK_ID = "EngineTest-App";

/** Locked in DataTables.test.ts (R11.4); the engine's grants and stream mapping must point at this table. */
const TABLE_ID = "DataTablesCourtAvailabilityDAB38167";
/** Locked in DataTables.test.ts (S04 R18.4): the sync mapping reads this table's stream and may touch nothing else. */
const USER_PREFERENCES_TABLE_ID = "DataTablesUserPreferencesE5A02176";
/** Locked in DataTables.test.ts (S04 R18.4): the table the sync writes (AP-13) and queries by user (AP-12). */
const COURT_SUBSCRIPTION_TABLE_ID = "DataTablesCourtSubscriptionC9E73F90";
/** Locked in DataTables.test.ts (S04 R18.4): the table the Notifier reads (AP-07) and writes (AP-08). */
const NOTIFICATION_HISTORY_TABLE_ID = "DataTablesNotificationHistory5A18C1D8";

const ENTRYPOINTS_DIR: string = path.join(REPO_ROOT, "backend", "src", "entrypoints");
const ENV_MODULE: string = path.join(REPO_ROOT, "backend", "src", "config", "env.ts");
const WORKER_HANDLER_MODULE: string = path.join(ENTRYPOINTS_DIR, "engine", "createWorkerHandler.ts");
const SUBSCRIPTION_KEYS_MODULE: string = path.join(
  REPO_ROOT,
  "backend",
  "src",
  "adapters",
  "dynamodb",
  "court-subscription",
  "courtSubscriptionKeys.ts",
);

/**
 * The engine's resources on `main` before S07, by logical ID (read from the S05 snapshot; S07 R15.5). The two event
 * source mappings are left out because their IDs hold the stack name; S05_MAPPING_IDS has them per App stack. A
 * changed ID means CloudFormation replaces the resource, and for the stream mapping restarts it at LATEST (D2).
 */
const S05_ENGINE_RESOURCES: ReadonlyArray<readonly [string, string]> = [
  ["NotificationEngineCourtCheckDlqC4171974", "AWS::SQS::Queue"],
  ["NotificationEngineCourtCheckDlqPolicy4C9C1615", "AWS::SQS::QueuePolicy"],
  ["NotificationEngineCourtCheckQueue2DD4A8C0", "AWS::SQS::Queue"],
  ["NotificationEngineCourtCheckQueuePolicy0585CF21", "AWS::SQS::QueuePolicy"],
  ["NotificationEngineEvery15MinutesC2537D46", "AWS::Scheduler::Schedule"],
  ["NotificationEngineOrchestratorFunction83206A75", "AWS::Lambda::Function"],
  ["NotificationEngineOrchestratorFunctionEventInvokeConfigE938DD0E", "AWS::Lambda::EventInvokeConfig"],
  ["NotificationEngineOrchestratorFunctionServiceRole3B9D000E", "AWS::IAM::Role"],
  ["NotificationEngineOrchestratorFunctionServiceRoleDefaultPolicyAC04CD10", "AWS::IAM::Policy"],
  ["NotificationEngineOrchestratorLogs5A80596A", "AWS::Logs::LogGroup"],
  ["NotificationEngineReleaseWindowB28FDEA5", "AWS::Scheduler::Schedule"],
  ["NotificationEngineScheduleDlqA011E84D", "AWS::SQS::Queue"],
  ["NotificationEngineScheduleDlqPolicy8A5FD2FC", "AWS::SQS::QueuePolicy"],
  ["NotificationEngineSchedulerRole8359D6D4", "AWS::IAM::Role"],
  ["NotificationEngineSchedulerRoleDefaultPolicy29E32E71", "AWS::IAM::Policy"],
  ["NotificationEngineStreamHandlerFailures9A0F4E99", "AWS::SQS::Queue"],
  ["NotificationEngineStreamHandlerFailuresPolicy80599707", "AWS::SQS::QueuePolicy"],
  ["NotificationEngineStreamHandlerFunctionBC2EBAD3", "AWS::Lambda::Function"],
  ["NotificationEngineStreamHandlerFunctionServiceRole7EC50092", "AWS::IAM::Role"],
  ["NotificationEngineStreamHandlerFunctionServiceRoleDefaultPolicyD8B3A621", "AWS::IAM::Policy"],
  ["NotificationEngineStreamHandlerLogs406CD058", "AWS::Logs::LogGroup"],
  ["NotificationEngineWorkerFunction868CD230", "AWS::Lambda::Function"],
  ["NotificationEngineWorkerFunctionServiceRole136E3E1A", "AWS::IAM::Role"],
  ["NotificationEngineWorkerFunctionServiceRoleDefaultPolicyA78E775E", "AWS::IAM::Policy"],
  ["NotificationEngineWorkerLogs6E10BD93", "AWS::Logs::LogGroup"],
];

/**
 * The engine resources S07 added, by their `main` logical ID (read from the `main` snapshot; S06 R11.9). The sync
 * mapping is left out for the same reason as S05's; S07_MAPPING_IDS has it per App stack.
 */
const S07_ENGINE_RESOURCES: ReadonlyArray<readonly [string, string]> = [
  ["NotificationEngineSubscriptionSyncFunction7C108AC1", "AWS::Lambda::Function"],
  ["NotificationEngineSubscriptionSyncFunctionServiceRole9A7E395E", "AWS::IAM::Role"],
  ["NotificationEngineSubscriptionSyncFunctionServiceRoleDefaultPolicy16823E9F", "AWS::IAM::Policy"],
  ["NotificationEngineSubscriptionSyncLogsEFB4A0B1", "AWS::Logs::LogGroup"],
  ["NotificationEngineSyncFailuresF0DD6F3D", "AWS::SQS::Queue"],
  ["NotificationEngineSyncFailuresPolicy728BEFF2", "AWS::SQS::QueuePolicy"],
];

const XRAY_STATEMENT: Statement = {
  Action: ["xray:PutTelemetryRecords", "xray:PutTraceSegments"],
  Effect: "Allow",
  Resource: "*",
};

// DATA_MODEL.md §5: INSERT or MODIFY whose new image is open. REMOVE (TTL) and "slot closed" never invoke the handler.
const STREAM_FILTER_PATTERN = {
  eventName: ["INSERT", "MODIFY"],
  dynamodb: { NewImage: { available: { BOOL: [true] } } },
};

type Json = Record<string, unknown>;

interface CfnResource {
  readonly Type: string;
  readonly Properties: Json;
}

interface Statement {
  readonly Action: string | readonly string[];
  readonly Effect: string;
  readonly Resource: unknown;
  readonly Condition?: unknown;
  readonly Principal?: unknown;
}

interface PolicyDocument {
  readonly Statement: readonly Statement[];
  readonly Version?: string;
}

interface FunctionCase {
  readonly id: "Orchestrator" | "Worker" | "StreamHandler" | "SubscriptionSync" | "Notifier";
  readonly entryName: string;
  readonly timeout: number;
  /** Backend env schema that the function's composition builder parses (backend/src/config/env.ts), if any. */
  readonly envSchema:
  | "OrchestratorEnv"
  | "WorkerEnv"
  | "StreamHandlerEnv"
  | "SubscriptionSyncEnv"
  | "NotifierEnv"
  | undefined;
}

const FUNCTIONS: readonly FunctionCase[] = [
  { id: "Orchestrator", entryName: "engine/orchestrator", timeout: 10, envSchema: "OrchestratorEnv" },
  { id: "Worker", entryName: "engine/worker", timeout: 30, envSchema: "WorkerEnv" },
  // S06 R11.7, D21: the AP-04 lookup and the enqueue read COURT_SUBSCRIPTION_TABLE and USER_NOTIFICATION_QUEUE_URL.
  { id: "StreamHandler", entryName: "engine/stream-handler", timeout: 10, envSchema: "StreamHandlerEnv" },
  // S07 R12.1, D17: a full replacement at the row cap, with batchWrite's worst-case backoff, can take about 60 s.
  { id: "SubscriptionSync", entryName: "engine/subscription-sync", timeout: 60, envSchema: "SubscriptionSyncEnv" },
  // S06 R11.1, D24: a batch of 10 sends paced 1 s apart takes about 10 s.
  { id: "Notifier", entryName: "engine/notifier", timeout: 30, envSchema: "NotifierEnv" },
];

const QUEUE_IDS = [
  "CourtCheckQueue",
  "CourtCheckDlq",
  "ScheduleDlq",
  "StreamHandlerFailures",
  "SyncFailures",
  // S06 R11.2, R11.3.
  "UserNotificationQueue",
  "UserNotificationDlq",
] as const;
type QueueId = (typeof QUEUE_IDS)[number];

interface EngineBuild {
  readonly app: App;
  readonly stack: Stack;
  readonly engine: NotificationEngine;
  readonly template: Template;
  readonly resources: Readonly<Record<string, CfnResource>>;
  readonly statefulOutputs: Readonly<Record<string, { readonly Value: unknown }>>;
}

function buildEngine(): EngineBuild {
  const app: App = newCliLikeApp();
  const stateful = new StatefulStack(app, STATEFUL_ID, { env: ENV, config: CONFIG });
  const stack = new Stack(app, ENGINE_STACK_ID, { env: ENV });
  // S06: built as AppStack builds them, under the same construct IDs (D23).
  const monitoring = new Monitoring(stack, "Monitoring", { config: CONFIG });
  const email = new EmailSending(stack, "EmailSending", { config: CONFIG, opsTopic: monitoring.opsTopic });
  const engine = new NotificationEngine(stack, "NotificationEngine", {
    config: CONFIG,
    courtAvailability: stateful.tables.courtAvailability,
    userPreferences: stateful.tables.userPreferences,
    courtSubscription: stateful.tables.courtSubscription,
    notificationHistory: stateful.tables.notificationHistory,
    email,
    allowedRecipients: CONFIG.allowedRecipients,
    // S13 R7.1: as AppStack passes it, from the stage's siteDomain.
    siteUrl: `https://${CONFIG.siteDomain}`,
  });
  const template = Template.fromStack(stack);
  const statefulJson = Template.fromStack(stateful).toJSON() as { Outputs?: Record<string, { Value: unknown }> };
  return {
    app,
    stack,
    engine,
    template,
    resources: (template.toJSON() as { Resources: Record<string, CfnResource> }).Resources,
    statefulOutputs: statefulJson.Outputs ?? {},
  };
}

function logicalId(construct: IConstruct): string {
  const child = construct.node.defaultChild as CfnElement | undefined;
  if (child === undefined) throw new Error(`${construct.node.path} has no default child`);
  return Stack.of(construct).getLogicalId(child);
}

function child<T>(engine: NotificationEngine, id: string, type: abstract new (...args: never[]) => T): T {
  const found = engine.node.tryFindChild(id);
  expect(found).toBeInstanceOf(type);
  return found as T;
}

function fnLogicalId(engine: NotificationEngine, id: FunctionCase["id"]): string {
  return logicalId(child(engine, id, TennisFunction).fn);
}

function queueLogicalId(engine: NotificationEngine, id: QueueId): string {
  return logicalId(child(engine, id, Queue));
}

function ofType(build: EngineBuild, type: string): Array<[string, CfnResource]> {
  return Object.entries(build.resources).filter(([, r]: [string, CfnResource]) => r.Type === type);
}

/** A schedule's properties, found by construct ID, so the checks don't depend on how many schedules exist. */
function scheduleProps(build: EngineBuild, id: "Every15Minutes" | "ReleaseWindow"): Json {
  const found = build.resources[logicalId(child(build.engine, id, Schedule))] as CfnResource;
  expect(found.Type).toBe("AWS::Scheduler::Schedule");
  return found.Properties;
}

/** Replaces each Fn::GetStackOutput (a weak reference) with the Stateful output's value, checking the stack name. */
function resolveWeakRefs(value: unknown, outputs: EngineBuild["statefulOutputs"]): unknown {
  if (Array.isArray(value)) return value.map((v: unknown) => resolveWeakRefs(v, outputs));
  if (value === null || typeof value !== "object") return value;
  const ref = (value as Json)["Fn::GetStackOutput"] as { StackName?: unknown; OutputName?: unknown } | undefined;
  if (ref !== undefined) {
    expect(ref.StackName).toBe(STATEFUL_ID);
    const output = outputs[String(ref.OutputName)];
    if (output === undefined) throw new Error(`no Stateful output ${String(ref.OutputName)}`);
    return output.Value;
  }
  return Object.fromEntries(
    Object.entries(value as Json).map(([k, v]: [string, unknown]) => [k, resolveWeakRefs(v, outputs)]),
  );
}

/** Actions as sorted arrays and statements in a fixed order, so the comparison doesn't depend on grant order. */
function normalise(statements: readonly Statement[]): Statement[] {
  return statements
    .map((s: Statement) => ({ ...s, Action: (typeof s.Action === "string" ? [s.Action] : [...s.Action]).sort() }))
    .sort((a: Statement, b: Statement) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

/** Fails with CDK's rendered mismatch unless `actual` equals `pattern` exactly (Match.objectEquals), as in S07. */
function expectObjectEquals(actual: unknown, pattern: Json): void {
  const result = Match.objectEquals(pattern).test(actual);
  expect(result.hasFailed() ? result.renderMismatch() : "").toBe("");
}

/** The one AWS::IAM::Policy attached to a role (CDK's DefaultPolicy), as a resolved statement list. */
function rolePolicyStatements(build: EngineBuild, roleId: string): Statement[] {
  const attached = ofType(build, "AWS::IAM::Policy").filter(([, p]: [string, CfnResource]) =>
    JSON.stringify(p.Properties["Roles"]).includes(JSON.stringify({ Ref: roleId })),
  );
  expect(attached).toHaveLength(1);
  const document = (attached[0] as [string, CfnResource])[1].Properties["PolicyDocument"] as PolicyDocument;
  return normalise(resolveWeakRefs(document.Statement, build.statefulOutputs) as Statement[]);
}

function functionRoleId(build: EngineBuild, fnId: string): string {
  const role = (build.resources[fnId] as CfnResource).Properties["Role"] as { "Fn::GetAtt": [string, string] };
  return role["Fn::GetAtt"][0];
}

function getAtt(id: string, attribute: string): Json {
  return { "Fn::GetAtt": [id, attribute] };
}

/**
 * Keys of a `z.object({ … })` schema in backend/src/config/env.ts, read with the TypeScript parser. Importing the
 * backend module would pull zod and the backend compiler settings into the infrastructure workspace; parsing keeps
 * the check that the construct sets exactly the variables the composition builder reads, without that coupling.
 */
function envSchemaKeys(schemaName: string): string[] {
  const source = ts.createSourceFile(ENV_MODULE, readFileSync(ENV_MODULE, "utf8"), ts.ScriptTarget.ES2022, true);
  let keys: string[] | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === schemaName) {
      const init = node.initializer;
      const [arg] = init !== undefined && ts.isCallExpression(init) ? init.arguments : [];
      if (arg !== undefined && ts.isObjectLiteralExpression(arg)) {
        keys = arg.properties.map((p: ts.ObjectLiteralElementLike) => (p.name as ts.Identifier).text).sort();
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (keys === undefined || keys.length === 0) throw new Error(`${schemaName} not found in ${ENV_MODULE}`);
  return keys;
}

/**
 * The numeric value of `export const <name> = <literal>;` in a backend file, read with the TypeScript parser for the
 * same reason as envSchemaKeys (S05 D16): a change to the backend constant or to the queue values fails this suite.
 */
function exportedNumber(file: string, name: string): number {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
  let value: number | undefined;
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const exported = statement.modifiers?.some((m: ts.ModifierLike) => m.kind === ts.SyntaxKind.ExportKeyword);
    for (const d of statement.declarationList.declarations) {
      if (exported === true && ts.isIdentifier(d.name) && d.name.text === name && d.initializer !== undefined) {
        if (ts.isNumericLiteral(d.initializer)) value = Number(d.initializer.text.replace(/_/g, ""));
      }
    }
  }
  if (value === undefined || !Number.isInteger(value) || value <= 0) {
    throw new Error(`no exported positive integer ${name} in ${file}`);
  }
  return value;
}

/** The value of `export const <name>[: string] = "<literal>";` in a backend file, read as exportedNumber does. */
function exportedString(file: string, name: string): string {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
  let value: string | undefined;
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const exported = statement.modifiers?.some((m: ts.ModifierLike) => m.kind === ts.SyntaxKind.ExportKeyword);
    for (const d of statement.declarationList.declarations) {
      if (exported === true && ts.isIdentifier(d.name) && d.name.text === name && d.initializer !== undefined) {
        if (ts.isStringLiteral(d.initializer)) value = d.initializer.text;
      }
    }
  }
  if (value === undefined || value === "") throw new Error(`no exported string ${name} in ${file}`);
  return value;
}

/**
 * A resolved Resource as plain text: `{ "Fn::GetAtt": [id, attr] }` as `<id.attr>`, Fn::Join joined. The S07 index
 * ARN is built by string interpolation, so this compares it however CDK splits the join.
 */
function flattenArn(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(flattenArn);
  if (typeof value === "string") return value;
  const v = (value ?? {}) as Json;
  const att = v["Fn::GetAtt"] as [string, string] | undefined;
  if (att !== undefined) return `<${att[0]}.${att[1]}>`;
  const join = v["Fn::Join"] as [string, unknown[]] | undefined;
  if (join !== undefined) return join[1].map((p: unknown) => String(flattenArn(p))).join(join[0]);
  throw new Error(`can't flatten ${JSON.stringify(value)}`);
}

/**
 * A resolved Resource as plain text, for the S06 Notifier checks: flattenArn's forms, plus `{ Ref: AWS::Partition }`
 * as `aws` and any other `{ Ref: X }` as `<Ref X>`, with a list sorted, so the SES statement's identity and
 * configuration-set ARNs compare however CDK splits or orders them (as EmailSending.test.ts compares them).
 */
function flattenResource(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v: unknown) => String(flattenResource(v))).sort();
  if (typeof value === "string") return value;
  const v = (value ?? {}) as Json;
  if (v["Ref"] === "AWS::Partition") return "aws";
  if (typeof v["Ref"] === "string") return `<Ref ${v["Ref"]}>`;
  const att = v["Fn::GetAtt"] as [string, string] | undefined;
  if (att !== undefined) return `<${att[0]}.${att[1]}>`;
  const join = v["Fn::Join"] as [string, unknown[]] | undefined;
  if (join !== undefined) return join[1].map((p: unknown) => String(flattenResource(p))).join(join[0]);
  throw new Error(`can't flatten ${JSON.stringify(value)}`);
}

/** The logical ID of EmailSending's configuration set in the bare stack (path EmailSending/ConfigurationSet). */
function configurationSetLogicalId(build: EngineBuild): string {
  return logicalId(build.stack.node.findChild("EmailSending").node.findChild("ConfigurationSet"));
}

/** The one event source mapping of a function, with weak references resolved. */
function eventSourceMapping(build: EngineBuild, fnId: FunctionCase["id"]): Json {
  const fnRef = { Ref: fnLogicalId(build.engine, fnId) };
  const mappings = ofType(build, "AWS::Lambda::EventSourceMapping").filter(
    ([, m]: [string, CfnResource]) => JSON.stringify(m.Properties["FunctionName"]) === JSON.stringify(fnRef),
  );
  expect(mappings).toHaveLength(1);
  return resolveWeakRefs((mappings[0] as [string, CfnResource])[1].Properties, build.statefulOutputs) as Json;
}

/**
 * The values a cron field matches between min and max. Covers only the syntax this test needs (S05 R1.4): `*`, `n`,
 * `a-b`, `a/b` (from a to max), `*` or `a-b` with `/b`, and comma lists of those. Anything else throws, so an
 * expression the matcher can't read fails instead of matching nothing.
 */
function cronFieldValues(field: string, min: number, max: number): Set<number> {
  const int = (text: string): number => {
    if (!/^\d+$/.test(text)) throw new Error(`unsupported cron field "${field}"`);
    return Number(text);
  };
  const values = new Set<number>();
  for (const part of field.split(",")) {
    const [range = "", stepText, ...rest] = part.split("/");
    if (rest.length > 0) throw new Error(`unsupported cron field "${field}"`);
    const step = stepText === undefined ? 1 : int(stepText);
    if (step < 1) throw new Error(`unsupported cron field "${field}"`);
    let low: number;
    let high: number;
    if (range === "*") {
      [low, high] = [min, max];
    } else if (range.includes("-")) {
      const [a = "", b = ""] = range.split("-");
      [low, high] = [int(a), int(b)];
    } else {
      low = int(range);
      high = stepText === undefined ? low : max;
    }
    if (low < min || high > max || low > high) throw new Error(`cron field "${field}" is out of range`);
    for (let v = low; v <= high; v += step) values.add(v);
  }
  return values;
}

/** London times of day ("HH:MM") an EventBridge Scheduler cron expression fires at, for one that runs every day. */
function cronTimesOfDay(expression: string): Set<string> {
  const match = /^cron\((.+)\)$/.exec(expression);
  if (match === null) throw new Error(`not a cron expression: ${expression}`);
  const [minute = "", hour = "", ...dayFields] = (match[1] as string).split(" ");
  // Day of month, month, day of week, year: every day, so the minute and hour fields decide every run.
  expect(dayFields).toEqual(["*", "*", "?", "*"]);
  const minutes = cronFieldValues(minute, 0, 59);
  const hours = cronFieldValues(hour, 0, 23);
  const times = new Set<string>();
  for (let m = 0; m < 24 * 60; m += 1) {
    const [h, mm] = [Math.floor(m / 60), m % 60];
    if (hours.has(h) && minutes.has(mm)) times.add(`${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`);
  }
  return times;
}

const savedCdkDocker: string | undefined = process.env.CDK_DOCKER;
beforeAll(() => {
  process.env.CDK_DOCKER = MISSING_DOCKER;
});
afterAll(() => {
  if (savedCdkDocker === undefined) delete process.env.CDK_DOCKER;
  else process.env.CDK_DOCKER = savedCdkDocker;
});

describe("entry()", () => {
  it.each(FUNCTIONS)("R12.1 $entryName resolves to the backend entry file, which exists", (f: FunctionCase) => {
    const expected = path.join(ENTRYPOINTS_DIR, `${f.entryName}.ts`);
    expect(entry(f.entryName)).toBe(expected);
    expect(path.isAbsolute(entry(f.entryName))).toBe(true);
    expect(existsSync(expected)).toBe(true);
  });
});

describe("NotificationEngine (construct in a bare stack)", () => {
  let build: EngineBuild;

  beforeAll(() => {
    build = buildEngine();
  });

  describe("R12.8 construct IDs", () => {
    // These IDs are part of every logical ID; S05 and S06 add to the engine without moving any of them (D2, D22).
    it.each(FUNCTIONS)("$id is a TennisFunction", (f: FunctionCase) => {
      child(build.engine, f.id, TennisFunction);
    });

    it.each(QUEUE_IDS)("%s is a Queue", (id: QueueId) => {
      child(build.engine, id, Queue);
    });

    it("Every15Minutes is a Schedule (the final ID, so S05 only adds ReleaseWindow)", () => {
      child(build.engine, "Every15Minutes", Schedule);
    });
  });

  describe("R12.1 functions", () => {
    it("creates exactly five functions", () => {
      // S07 adds SubscriptionSync (S07 R12.1, D15); S06 adds the Notifier (S06 R11.1).
      expect(ofType(build, "AWS::Lambda::Function")).toHaveLength(5);
    });

    it.each(FUNCTIONS)("$id has a $timeout s timeout", (f: FunctionCase) => {
      const props = (build.resources[fnLogicalId(build.engine, f.id)] as CfnResource).Properties;
      expect(props["Timeout"]).toBe(f.timeout);
    });

    it("Orchestrator's environment is the TennisFunction defaults plus COURT_CHECK_QUEUE_URL (the queue's URL)", () => {
      const props = (build.resources[fnLogicalId(build.engine, "Orchestrator")] as CfnResource).Properties;
      expect(props["Environment"]).toEqual({
        Variables: {
          POWERTOOLS_SERVICE_NAME: "Orchestrator",
          NODE_OPTIONS: "--enable-source-maps",
          COURT_CHECK_QUEUE_URL: { Ref: queueLogicalId(build.engine, "CourtCheckQueue") },
        },
      });
    });

    it("Worker's environment is the TennisFunction defaults plus COURT_AVAILABILITY_TABLE (the table's name)", () => {
      const props = (build.resources[fnLogicalId(build.engine, "Worker")] as CfnResource).Properties;
      expect(resolveWeakRefs(props["Environment"], build.statefulOutputs)).toEqual({
        Variables: {
          POWERTOOLS_SERVICE_NAME: "Worker",
          NODE_OPTIONS: "--enable-source-maps",
          COURT_AVAILABILITY_TABLE: { Ref: TABLE_ID },
        },
      });
    });

    it("StreamHandler's environment is the TennisFunction defaults plus COURT_SUBSCRIPTION_TABLE (the CourtSubscription table's name) and USER_NOTIFICATION_QUEUE_URL (the queue's URL)", () => {
      // S06 R11.7: before S06 the handler only logged, so it had the defaults only.
      const props = (build.resources[fnLogicalId(build.engine, "StreamHandler")] as CfnResource).Properties;
      expect(resolveWeakRefs(props["Environment"], build.statefulOutputs)).toEqual({
        Variables: {
          POWERTOOLS_SERVICE_NAME: "StreamHandler",
          NODE_OPTIONS: "--enable-source-maps",
          COURT_SUBSCRIPTION_TABLE: { Ref: COURT_SUBSCRIPTION_TABLE_ID },
          USER_NOTIFICATION_QUEUE_URL: { Ref: queueLogicalId(build.engine, "UserNotificationQueue") },
        },
      });
    });

    it.each(FUNCTIONS)("$id sets exactly the variables its backend env schema reads (R10.2)", (f: FunctionCase) => {
      const props = (build.resources[fnLogicalId(build.engine, f.id)] as CfnResource).Properties;
      const variables = Object.keys((props["Environment"] as { Variables: Json }).Variables)
        .filter((k: string) => k !== "POWERTOOLS_SERVICE_NAME" && k !== "NODE_OPTIONS")
        .sort();
      // S13 R6.2: ALLOWED_RECIPIENTS is optional in NotifierEnv and set only for a stage with an allow-list; CONFIG
      // has none, so the Notifier must not set it.
      const unsetOptional: readonly string[] = CONFIG.allowedRecipients === null ? ["ALLOWED_RECIPIENTS"] : [];
      expect(variables).toEqual(
        f.envSchema === undefined
          ? []
          : envSchemaKeys(f.envSchema).filter((k: string) => !unsetOptional.includes(k)),
      );
    });

    it.each(FUNCTIONS)("$id bundles its own entry file and no other engine entry", (f: FunctionCase) => {
      // The source map is the bundle's record of what esbuild read, so it shows the entry without spying on esbuild.
      const code = (build.resources[fnLogicalId(build.engine, f.id)] as CfnResource).Properties["Code"] as {
        S3Key: string;
      };
      const mapFile = path.join(build.app.outdir, `asset.${code.S3Key.replace(/\.zip$/, "")}`, "index.mjs.map");
      const sources = (JSON.parse(readFileSync(mapFile, "utf8")) as { sources: string[] }).sources;
      const entries = FUNCTIONS.map((g: FunctionCase) => `backend/src/entrypoints/${g.entryName}.ts`);
      const bundled = entries.filter((e: string) => sources.some((s: string) => s.endsWith(e)));
      expect(bundled).toEqual([`backend/src/entrypoints/${f.entryName}.ts`]);
    });
  });

  describe("R1.4 orchestrator asynchronous invocation", () => {
    it("has exactly one EventInvokeConfig: the Orchestrator's, with 0 retry attempts", () => {
      // Scheduler invokes Lambda asynchronously, so Lambda's own retries would stack on Scheduler's 2 (D2, §12 item 4).
      const configs = ofType(build, "AWS::Lambda::EventInvokeConfig");
      expect(configs).toHaveLength(1);
      expect((configs[0] as [string, CfnResource])[1].Properties).toEqual({
        FunctionName: { Ref: fnLogicalId(build.engine, "Orchestrator") },
        MaximumRetryAttempts: 0,
        Qualifier: "$LATEST",
      });
    });
  });

  describe("R1.1–R1.3 Every15Minutes schedule", () => {
    let schedule: Json;
    let roleId: string;

    beforeAll(() => {
      // Found by construct ID: S05 adds ReleaseWindow next to it (S05 R13.9).
      const found = build.resources[logicalId(child(build.engine, "Every15Minutes", Schedule))] as CfnResource;
      expect(found.Type).toBe("AWS::Scheduler::Schedule");
      schedule = found.Properties;
      const target = schedule["Target"] as { RoleArn: { "Fn::GetAtt": [string, string] } };
      roleId = target.RoleArn["Fn::GetAtt"][0];
    });

    it("is the Every15Minutes schedule", () => {
      expect(ofType(build, "AWS::Scheduler::Schedule").map(([id]: [string, CfnResource]) => id).sort()).toEqual(
        [
          logicalId(child(build.engine, "Every15Minutes", Schedule)),
          logicalId(child(build.engine, "ReleaseWindow", Schedule)),
        ].sort(),
      );
    });

    it("R1.1 fires every 15 minutes 07:00–21:45 and 23:00–23:45 London time, on time, in the default group", () => {
      // An exact property list also rules out a schedule Name (R12.7) and a GroupName, which the role's trust
      // condition (the default group) depends on.
      expect(schedule).toEqual({
        FlexibleTimeWindow: { Mode: "OFF" },
        ScheduleExpression: "cron(0/15 7-21,23 * * ? *)",
        ScheduleExpressionTimezone: "Europe/London",
        State: "ENABLED",
        Target: expect.anything(), // checked in the next case
      });
    });

    it("R1.2 / R1.3 invokes the Orchestrator with { scheduledTime }, 2 retries within 600 s, then ScheduleDlq", () => {
      const { Input, ...target } = schedule["Target"] as Json;
      expect(JSON.parse(String(Input))).toEqual({ scheduledTime: "<aws.scheduler.scheduled-time>" });
      expect(target).toEqual({
        Arn: getAtt(fnLogicalId(build.engine, "Orchestrator"), "Arn"),
        DeadLetterConfig: { Arn: getAtt(queueLogicalId(build.engine, "ScheduleDlq"), "Arn") },
        RetryPolicy: { MaximumEventAgeInSeconds: 600, MaximumRetryAttempts: 2 },
        RoleArn: getAtt(roleId, "Arn"),
      });
    });

    it("R1.5 the role trusts only scheduler.amazonaws.com, for this account's default schedule group", () => {
      // Confused-deputy protection (INFRASTRUCTURE.md §7, §12 item 5): both conditions, not just the principal.
      const role = build.resources[roleId] as CfnResource;
      expect(role.Type).toBe("AWS::IAM::Role");
      expect(role.Properties).toEqual({
        AssumeRolePolicyDocument: {
          Statement: [
            {
              Action: "sts:AssumeRole",
              Condition: {
                StringEquals: {
                  "aws:SourceAccount": ENV.account,
                  "aws:SourceArn": `arn:aws:scheduler:${ENV.region}:${ENV.account}:schedule-group/default`,
                },
              },
              Effect: "Allow",
              Principal: { Service: "scheduler.amazonaws.com" },
            },
          ],
          Version: "2012-10-17",
        },
      });
    });

    it("R1.5 the role may only invoke the Orchestrator and send to ScheduleDlq", () => {
      // `:*` covers versions and aliases of the same function; LambdaInvoke always adds it (D23).
      const orchestratorArn = getAtt(fnLogicalId(build.engine, "Orchestrator"), "Arn");
      expect(rolePolicyStatements(build, roleId)).toEqual(
        normalise([
          {
            Action: "lambda:InvokeFunction",
            Effect: "Allow",
            Resource: [orchestratorArn, { "Fn::Join": ["", [orchestratorArn, ":*"]] }],
          },
          {
            Action: "sqs:SendMessage",
            Effect: "Allow",
            Resource: getAtt(queueLogicalId(build.engine, "ScheduleDlq"), "Arn"),
          },
        ]),
      );
    });
  });

  describe("S05 R1.2 / R1.3 ReleaseWindow schedule", () => {
    let every15RoleArn: unknown;

    beforeAll(() => {
      every15RoleArn = (scheduleProps(build, "Every15Minutes")["Target"] as Json)["RoleArn"];
    });

    it("the engine has exactly two schedules", () => {
      expect(ofType(build, "AWS::Scheduler::Schedule")).toHaveLength(2);
    });

    it("R1.2 fires at minutes 0, 5, 15, 30 and 45 of 22:00 London time, on time, in the default group", () => {
      // An exact property list rules out a Name and a GroupName, as for Every15Minutes.
      expect(scheduleProps(build, "ReleaseWindow")).toEqual({
        FlexibleTimeWindow: { Mode: "OFF" },
        ScheduleExpression: "cron(0,5,15,30,45 22 * * ? *)",
        ScheduleExpressionTimezone: "Europe/London",
        State: "ENABLED",
        Target: expect.anything(), // checked in the next case
      });
    });

    it("R1.3 invokes the Orchestrator with { scheduledTime }, 2 retries within 600 s, then ScheduleDlq, with Every15Minutes's role", () => {
      const { Input, ...target } = scheduleProps(build, "ReleaseWindow")["Target"] as Json;
      expect(JSON.parse(String(Input))).toEqual({ scheduledTime: "<aws.scheduler.scheduled-time>" });
      expect(target).toEqual({
        Arn: getAtt(fnLogicalId(build.engine, "Orchestrator"), "Arn"),
        DeadLetterConfig: { Arn: getAtt(queueLogicalId(build.engine, "ScheduleDlq"), "Arn") },
        RetryPolicy: { MaximumEventAgeInSeconds: 600, MaximumRetryAttempts: 2 },
        RoleArn: every15RoleArn,
      });
    });

    it("R1.3 the shared scheduler role keeps exactly two statements (both targets' grants merge, D19)", () => {
      const roleArn = (scheduleProps(build, "ReleaseWindow")["Target"] as Json)["RoleArn"] as {
        "Fn::GetAtt": [string, string];
      };
      expect(roleArn).toEqual(every15RoleArn);
      expect(rolePolicyStatements(build, roleArn["Fn::GetAtt"][0])).toHaveLength(2);
    });
  });

  describe("S05 R1.4 the two schedules' London times", () => {
    // Every quarter hour 07:00–21:45 and 23:00–23:45, plus 22:00, 22:05, 22:15, 22:30 and 22:45.
    const EXPECTED: readonly string[] = [
      ...[7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23].flatMap((h: number) =>
        ["00", "15", "30", "45"].map((m: string) => `${String(h).padStart(2, "0")}:${m}`),
      ),
      "22:00",
      "22:05",
      "22:15",
      "22:30",
      "22:45",
    ].sort();
    let every15: Set<string>;
    let releaseWindow: Set<string>;

    beforeAll(() => {
      every15 = cronTimesOfDay(String(scheduleProps(build, "Every15Minutes")["ScheduleExpression"]));
      releaseWindow = cronTimesOfDay(String(scheduleProps(build, "ReleaseWindow")["ScheduleExpression"]));
    });

    it("together fire at exactly the 69 expected times of day", () => {
      expect(EXPECTED).toHaveLength(69);
      expect([...new Set([...every15, ...releaseWindow])].sort()).toEqual(EXPECTED);
    });

    it("never fire in the same minute", () => {
      expect([...every15].filter((t: string) => releaseWindow.has(t))).toEqual([]);
    });
  });

  describe("S05 R1.6 ScheduleDlq's AwsSolutions-SQS3 acknowledgement", () => {
    it("names both schedules in its reason", () => {
      const acks = acknowledgements(build.engine).filter(
        (a: Acknowledgement) => a.id === "AwsSolutions-SQS3" && withoutResource(a.path).endsWith("/ScheduleDlq"),
      );
      expect(acks).toHaveLength(1);
      const reason = (acks[0] as Acknowledgement).reason;
      expect(reason).toContain("Every15Minutes");
      expect(reason).toContain("ReleaseWindow");
    });
  });

  describe("R12.2 / R12.3 queues (D29: §6.4 values kept)", () => {
    it("creates exactly seven queues", () => {
      // S07 adds SyncFailures (S07 R12.3, D15); S06 adds UserNotificationQueue and UserNotificationDlq (S06 R11.2, R11.3).
      expect(ofType(build, "AWS::SQS::Queue")).toHaveLength(7);
    });

    it("CourtCheckQueue: visibility 180 s, retention 1 h, redrive to CourtCheckDlq after 5 receives, SSE", () => {
      const queue = build.resources[queueLogicalId(build.engine, "CourtCheckQueue")] as CfnResource;
      expect(queue.Properties).toEqual({
        MessageRetentionPeriod: 3600,
        RedrivePolicy: {
          deadLetterTargetArn: getAtt(queueLogicalId(build.engine, "CourtCheckDlq"), "Arn"),
          maxReceiveCount: 5,
        },
        SqsManagedSseEnabled: true,
        VisibilityTimeout: 180,
      });
    });

    it("CourtCheckQueue's visibility timeout is at least 6 × the Worker timeout", () => {
      // Lambda rejects a mapping whose queue visibility is shorter than the function timeout; AWS recommends 6×.
      const workerTimeout = new Capture();
      build.template.hasResourceProperties("AWS::Lambda::Function", {
        Environment: { Variables: Match.objectLike({ POWERTOOLS_SERVICE_NAME: "Worker" }) },
        Timeout: workerTimeout,
      });
      const visibility = new Capture();
      build.template.hasResourceProperties("AWS::SQS::Queue", {
        RedrivePolicy: Match.objectLike({ maxReceiveCount: 5 }),
        VisibilityTimeout: visibility,
      });
      expect(visibility.asNumber()).toBeGreaterThanOrEqual(6 * workerTimeout.asNumber());
    });

    it.each(["CourtCheckDlq", "ScheduleDlq", "StreamHandlerFailures"] as const)(
      "%s: retention 14 days, SSE, no redrive of its own",
      (id: QueueId) => {
        const queue = build.resources[queueLogicalId(build.engine, id)] as CfnResource;
        expect(queue.Properties).toEqual({ MessageRetentionPeriod: 1209600, SqsManagedSseEnabled: true });
      },
    );

    it.each(QUEUE_IDS)("%s has exactly one queue policy, which only denies requests without TLS", (id: QueueId) => {
      const queueId = queueLogicalId(build.engine, id);
      const policies = ofType(build, "AWS::SQS::QueuePolicy").filter(([, p]: [string, CfnResource]) =>
        JSON.stringify(p.Properties["Queues"]).includes(JSON.stringify({ Ref: queueId })),
      );
      expect(policies).toHaveLength(1);
      expect((policies[0] as [string, CfnResource])[1].Properties).toEqual({
        PolicyDocument: {
          Statement: [
            {
              Action: "sqs:*",
              Condition: { Bool: { "aws:SecureTransport": "false" } },
              Effect: "Deny",
              Principal: { AWS: "*" },
              Resource: getAtt(queueId, "Arn"),
            },
          ],
          Version: "2012-10-17",
        },
        Queues: [{ Ref: queueId }],
      });
    });
  });

  describe("S05 R9.1–R9.5 a court check that keeps failing reaches CourtCheckDlq (D1)", () => {
    let queue: Json;
    let redrive: { deadLetterTargetArn: unknown; maxReceiveCount: unknown };
    let visibilitySeconds: number;
    let workerTimeoutSeconds: number;

    beforeAll(() => {
      queue = (build.resources[queueLogicalId(build.engine, "CourtCheckQueue")] as CfnResource).Properties;
      redrive = queue["RedrivePolicy"] as typeof redrive;
      visibilitySeconds = queue["VisibilityTimeout"] as number;
      workerTimeoutSeconds = (build.resources[fnLogicalId(build.engine, "Worker")] as CfnResource).Properties[
        "Timeout"
      ] as number;
      expect(typeof visibilitySeconds).toBe("number");
      expect(typeof workerTimeoutSeconds).toBe("number");
    });

    it("R9.1 CourtCheckQueue's visibility timeout is at least 6 × the Worker's timeout", () => {
      expect(visibilitySeconds).toBeGreaterThanOrEqual(6 * workerTimeoutSeconds);
    });

    it("R9.2 CourtCheckQueue redrives to CourtCheckDlq with maxReceiveCount 5", () => {
      expect(redrive).toEqual({
        deadLetterTargetArn: getAtt(queueLogicalId(build.engine, "CourtCheckDlq"), "Arn"),
        maxReceiveCount: 5,
      });
    });

    it("R9.3 (maxReceiveCount − 1) × visibility is less than the worker's STALE_AGE_MS, so every receive is fresh", () => {
      // Read from createWorkerHandler.ts (D16): a skipped 5th receive would succeed and hide the failure.
      const staleAgeMs = exportedNumber(WORKER_HANDLER_MODULE, "STALE_AGE_MS");
      expect(((redrive.maxReceiveCount as number) - 1) * visibilitySeconds * 1000).toBeLessThan(staleAgeMs);
    });

    it("R9.4 CourtCheckQueue's retention is longer than maxReceiveCount × visibility", () => {
      const retentionSeconds = queue["MessageRetentionPeriod"] as number;
      expect(typeof retentionSeconds).toBe("number");
      expect(retentionSeconds).toBeGreaterThan((redrive.maxReceiveCount as number) * visibilitySeconds);
    });

    it("R9.5 CourtCheckDlq keeps its 14-day retention", () => {
      const dlq = (build.resources[queueLogicalId(build.engine, "CourtCheckDlq")] as CfnResource).Properties;
      expect(dlq["MessageRetentionPeriod"]).toBe(14 * 24 * 60 * 60);
    });
  });

  describe("R12.4 / R12.5 event source mappings", () => {
    function mappingFor(fnId: FunctionCase["id"]): Json {
      const fnRef = { Ref: fnLogicalId(build.engine, fnId) };
      const mappings = ofType(build, "AWS::Lambda::EventSourceMapping").filter(
        ([, m]: [string, CfnResource]) => JSON.stringify(m.Properties["FunctionName"]) === JSON.stringify(fnRef),
      );
      expect(mappings).toHaveLength(1);
      return resolveWeakRefs((mappings[0] as [string, CfnResource])[1].Properties, build.statefulOutputs) as Json;
    }

    it("creates exactly four mappings and none for the Orchestrator", () => {
      // S07 adds the SubscriptionSync mapping on the UserPreferences stream (S07 R12.2); S06 adds the Notifier's on
      // UserNotificationQueue (S06 R11.4).
      expect(ofType(build, "AWS::Lambda::EventSourceMapping")).toHaveLength(4);
    });

    it("R12.4 Worker consumes CourtCheckQueue one message at a time, with partial failures, at most 2 at once", () => {
      expect(mappingFor("Worker")).toEqual({
        BatchSize: 1,
        EventSourceArn: getAtt(queueLogicalId(build.engine, "CourtCheckQueue"), "Arn"),
        FunctionName: { Ref: fnLogicalId(build.engine, "Worker") },
        FunctionResponseTypes: ["ReportBatchItemFailures"],
        ScalingConfig: { MaximumConcurrency: 2 },
      });
    });

    it("R12.5 StreamHandler reads the CourtAvailability stream with the §6.4 limits and failure destination", () => {
      // Explicit retries and record age: the defaults (-1) let one bad record block the shard for 24 hours (§6.4).
      const { FilterCriteria, ...mapping } = mappingFor("StreamHandler");
      expect(mapping).toEqual({
        BatchSize: 100,
        BisectBatchOnFunctionError: true,
        DestinationConfig: {
          OnFailure: { Destination: getAtt(queueLogicalId(build.engine, "StreamHandlerFailures"), "Arn") },
        },
        EventSourceArn: getAtt(TABLE_ID, "StreamArn"),
        FunctionName: { Ref: fnLogicalId(build.engine, "StreamHandler") },
        FunctionResponseTypes: ["ReportBatchItemFailures"],
        // S06 R4.10, D4: one run's writes usually land in one batch, so AP-04 deduplicates across them.
        MaximumBatchingWindowInSeconds: 30,
        MaximumRecordAgeInSeconds: 3600,
        MaximumRetryAttempts: 2,
        ParallelizationFactor: 1,
        StartingPosition: "LATEST",
      });
      const filters = (FilterCriteria as { Filters: Array<{ Pattern: string }> }).Filters;
      expect(filters).toHaveLength(1);
      expect(JSON.parse((filters[0] as { Pattern: string }).Pattern)).toEqual(STREAM_FILTER_PATTERN);
    });
  });

  describe("R12.6 least privilege (INFRASTRUCTURE.md §7)", () => {
    it.each(FUNCTIONS)("$id's role trusts Lambda and has only AWSLambdaBasicExecutionRole managed", (f) => {
      const role = build.resources[functionRoleId(build, fnLogicalId(build.engine, f.id))] as CfnResource;
      expect(role.Properties).toEqual({
        AssumeRolePolicyDocument: {
          Statement: [{ Action: "sts:AssumeRole", Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" } }],
          Version: "2012-10-17",
        },
        ManagedPolicyArns: [
          {
            "Fn::Join": [
              "",
              ["arn:", { Ref: "AWS::Partition" }, ":iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"],
            ],
          },
        ],
      });
    });

    it("Orchestrator: X-Ray, and only sqs:SendMessage on CourtCheckQueue", () => {
      // SendMessageBatch is authorised by sqs:SendMessage, and the URL comes from env, so grantSendMessages's
      // GetQueueAttributes and GetQueueUrl aren't needed (user decision in task 11.1: strict here, R12.6).
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "Orchestrator"));
      expect(rolePolicyStatements(build, roleId)).toEqual(
        normalise([
          XRAY_STATEMENT,
          {
            Action: "sqs:SendMessage",
            Effect: "Allow",
            Resource: getAtt(queueLogicalId(build.engine, "CourtCheckQueue"), "Arn"),
          },
        ]),
      );
    });

    it("Worker: X-Ray, Query, PutItem and UpdateItem on the table ARN only (no index/*), and its event source's consume actions", () => {
      // UpdateItem is AP-03 (S05 R10.3). The table has no GSI, so table.grant adds no index ARN (§12 item 12).
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "Worker"));
      const statements = rolePolicyStatements(build, roleId);
      expect(statements).toEqual(
        normalise([
          XRAY_STATEMENT,
          {
            Action: ["dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem"],
            Effect: "Allow",
            Resource: getAtt(TABLE_ID, "Arn"),
          },
          {
            Action: [
              "sqs:ChangeMessageVisibility",
              "sqs:DeleteMessage",
              "sqs:GetQueueAttributes",
              "sqs:GetQueueUrl",
              "sqs:ReceiveMessage",
            ],
            Effect: "Allow",
            Resource: getAtt(queueLogicalId(build.engine, "CourtCheckQueue"), "Arn"),
          },
        ]),
      );
      expect(JSON.stringify(statements)).not.toContain("index/");
    });

    it("StreamHandler: X-Ray, stream read on the stream ARN, SqsDlq's send actions on StreamHandlerFailures, Query on the CourtSubscription table ARN and SendMessage on UserNotificationQueue; no CourtAvailability table access", () => {
      // SqsDlq always grants via grantSendMessages, so GetQueueAttributes and GetQueueUrl come with SendMessage;
      // accepted as CDK-generated (user decision in task 11.1). With the table in another stack, the weak reference
      // puts dynamodb:ListStreams on the stream ARN, not on `*`. S06 R12.1, D25: AP-04's Query on the table ARN only
      // (hand-written, no index/*), and sqs:SendMessage alone, which also authorises SendMessageBatch.
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "StreamHandler"));
      expect(rolePolicyStatements(build, roleId)).toEqual(
        normalise([
          XRAY_STATEMENT,
          {
            Action: ["sqs:GetQueueAttributes", "sqs:GetQueueUrl", "sqs:SendMessage"],
            Effect: "Allow",
            Resource: getAtt(queueLogicalId(build.engine, "StreamHandlerFailures"), "Arn"),
          },
          {
            Action: ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"],
            Effect: "Allow",
            Resource: getAtt(TABLE_ID, "StreamArn"),
          },
          { Action: "dynamodb:Query", Effect: "Allow", Resource: getAtt(COURT_SUBSCRIPTION_TABLE_ID, "Arn") },
          {
            Action: "sqs:SendMessage",
            Effect: "Allow",
            Resource: getAtt(queueLogicalId(build.engine, "UserNotificationQueue"), "Arn"),
          },
        ]),
      );
    });

    it("no statement in the stack allows a wildcard action, and only the X-Ray statements use Resource *", () => {
      const statements = ofType(build, "AWS::IAM::Policy").flatMap(
        ([, p]: [string, CfnResource]) => (p.Properties["PolicyDocument"] as PolicyDocument).Statement,
      );
      expect(statements.length).toBeGreaterThan(0);
      for (const s of normalise(statements)) {
        expect((s.Action as string[]).filter((a: string) => a.includes("*"))).toEqual([]);
        if (s.Resource === "*") expect(s).toEqual(normalise([XRAY_STATEMENT])[0]);
      }
    });

    it("adds no resource-based Lambda permission: Scheduler uses its role and the mappings use the function roles", () => {
      expect(ofType(build, "AWS::Lambda::Permission")).toEqual([]);
    });
  });

  describe("S05 R10.3 worker permissions", () => {
    it("the Worker's policy has exactly three statements, one of them DynamoDB PutItem, Query and UpdateItem on the table ARN, and no index/ resource", () => {
      const statements = rolePolicyStatements(build, functionRoleId(build, fnLogicalId(build.engine, "Worker")));
      expect(statements).toHaveLength(3);
      const dynamo = statements.filter((s: Statement) => (s.Action as string[]).some((a) => a.startsWith("dynamodb:")));
      expect(dynamo).toEqual([
        {
          Action: ["dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem"],
          Effect: "Allow",
          Resource: getAtt(TABLE_ID, "Arn"),
        },
      ]);
      expect(JSON.stringify(statements)).not.toContain("index/");
    });
  });

  describe("S05 R10.5 / S07 R12 / S06 R11 no new function, queue, table, event source mapping or role beyond S07's SubscriptionSync, its role, its mapping and SyncFailures, and S06's UserNotificationQueue, UserNotificationDlq, Notifier, its role and its mapping", () => {
    it.each([
      ["AWS::Lambda::Function", 5],
      ["AWS::SQS::Queue", 7],
      ["AWS::DynamoDB::GlobalTable", 0],
      ["AWS::DynamoDB::Table", 0],
      ["AWS::Lambda::EventSourceMapping", 4],
      // Five function roles and the scheduler role, which both schedules share.
      ["AWS::IAM::Role", 6],
    ] as const)("the engine holds %s × %d", (type: string, count: number) => {
      expect(ofType(build, type)).toHaveLength(count);
    });
  });

  describe("R12.7 no physical names", () => {
    it.each([
      ["AWS::Lambda::Function", "FunctionName"],
      ["AWS::SQS::Queue", "QueueName"],
      ["AWS::Scheduler::Schedule", "Name"],
      ["AWS::IAM::Role", "RoleName"],
      ["AWS::Logs::LogGroup", "LogGroupName"],
    ] as const)("no %s sets %s", (type: string, property: string) => {
      const found = ofType(build, type);
      expect(found.length).toBeGreaterThan(0);
      for (const [, r] of found) expect(r.Properties).not.toHaveProperty(property);
    });
  });

  describe("S07 R12.1 SubscriptionSync function", () => {
    // The timeout, the env-schema match, the entry file and the Lambda trust come from the FUNCTIONS cases above.
    it("is the TennisFunction defaults plus COURT_SUBSCRIPTION_TABLE (the CourtSubscription table's name), nothing else", () => {
      const props = (build.resources[fnLogicalId(build.engine, "SubscriptionSync")] as CfnResource).Properties;
      // S14 R9.1 adds USER_NOTIFICATION_QUEUE_URL; it has its own case below, so it's set aside here.
      const variables = Object.fromEntries(
        Object.entries(
          (resolveWeakRefs(props["Environment"], build.statefulOutputs) as { Variables: Record<string, unknown> })
            .Variables,
        ).filter(([name]) => name !== "USER_NOTIFICATION_QUEUE_URL"),
      );
      expect(variables).toEqual({
        POWERTOOLS_SERVICE_NAME: "SubscriptionSync",
        NODE_OPTIONS: "--enable-source-maps",
        COURT_SUBSCRIPTION_TABLE: { Ref: COURT_SUBSCRIPTION_TABLE_ID },
      });
    });
  });

  describe("S14 R9.1 SubscriptionSync's USER_NOTIFICATION_QUEUE_URL", () => {
    it("is the UserNotificationQueue's URL", () => {
      const props = (build.resources[fnLogicalId(build.engine, "SubscriptionSync")] as CfnResource).Properties;
      const { Variables } = resolveWeakRefs(props["Environment"], build.statefulOutputs) as {
        Variables: Record<string, unknown>;
      };
      expect(Variables["USER_NOTIFICATION_QUEUE_URL"]).toEqual({
        Ref: queueLogicalId(build.engine, "UserNotificationQueue"),
      });
    });
  });

  describe("S07 R12.2 subscription-sync event source mapping", () => {
    it("reads the UserPreferences stream from TRIM_HORIZON, unfiltered, 10 at a time, bisecting, 5 retries within 24 h, one batch per shard, then SyncFailures", () => {
      // An exact property list also rules out FilterCriteria: every INSERT, MODIFY and REMOVE must reach the sync.
      expect(eventSourceMapping(build, "SubscriptionSync")).toEqual({
        BatchSize: 10,
        BisectBatchOnFunctionError: true,
        DestinationConfig: {
          OnFailure: { Destination: getAtt(queueLogicalId(build.engine, "SyncFailures"), "Arn") },
        },
        EventSourceArn: getAtt(USER_PREFERENCES_TABLE_ID, "StreamArn"),
        FunctionName: { Ref: fnLogicalId(build.engine, "SubscriptionSync") },
        FunctionResponseTypes: ["ReportBatchItemFailures"],
        MaximumRecordAgeInSeconds: 86400,
        MaximumRetryAttempts: 5,
        ParallelizationFactor: 1,
        StartingPosition: "TRIM_HORIZON",
      });
    });
  });

  describe("S07 R12.3 SyncFailures queue", () => {
    let queueId: string;

    beforeAll(() => {
      queueId = queueLogicalId(build.engine, "SyncFailures");
    });

    it("keeps messages for 14 days with SQS-managed encryption and has no redrive of its own", () => {
      expect((build.resources[queueId] as CfnResource).Properties).toEqual({
        MessageRetentionPeriod: 14 * 24 * 60 * 60,
        SqsManagedSseEnabled: true,
      });
    });

    it("has exactly one queue policy, which only denies requests without TLS", () => {
      const policies = ofType(build, "AWS::SQS::QueuePolicy").filter(([, p]: [string, CfnResource]) =>
        JSON.stringify(p.Properties["Queues"]).includes(JSON.stringify({ Ref: queueId })),
      );
      expect(policies.map(([, p]: [string, CfnResource]) => p.Properties)).toEqual([
        {
          PolicyDocument: {
            Statement: [
              {
                Action: "sqs:*",
                Condition: { Bool: { "aws:SecureTransport": "false" } },
                Effect: "Deny",
                Principal: { AWS: "*" },
                Resource: getAtt(queueId, "Arn"),
              },
            ],
            Version: "2012-10-17",
          },
          Queues: [{ Ref: queueId }],
        },
      ]);
    });

    it("has no consumer: no mapping reads it and no role may receive or delete its messages", () => {
      const queueArn = JSON.stringify(getAtt(queueId, "Arn"));
      const consuming = ofType(build, "AWS::Lambda::EventSourceMapping").filter(([, m]: [string, CfnResource]) =>
        JSON.stringify(m.Properties["EventSourceArn"]).includes(queueArn),
      );
      expect(consuming).toEqual([]);
      const actionsOnQueue = ofType(build, "AWS::IAM::Policy")
        .flatMap(([, p]: [string, CfnResource]) => normalise((p.Properties["PolicyDocument"] as PolicyDocument).Statement))
        .filter((s: Statement) => JSON.stringify(s.Resource).includes(queueArn))
        .flatMap((s: Statement) => s.Action as string[]);
      // Only the on-failure destination's send grant to the sync role (SqsDlq always uses grantSendMessages).
      expect([...new Set(actionsOnQueue)].sort()).toEqual([
        "sqs:GetQueueAttributes",
        "sqs:GetQueueUrl",
        "sqs:SendMessage",
      ]);
    });
  });

  describe("S07 R12.4 SyncFailures' AwsSolutions-SQS3 acknowledgement", () => {
    it("is on SyncFailures once, and its reason names it as the subscription-sync mapping's on-failure destination", () => {
      const acks = acknowledgements(build.engine).filter(
        (a: Acknowledgement) => a.id === "AwsSolutions-SQS3" && withoutResource(a.path).endsWith("/SyncFailures"),
      );
      expect(acks).toHaveLength(1);
      const reason = (acks[0] as Acknowledgement).reason;
      expect(reason).toMatch(/subscription-sync|SubscriptionSync/);
      expect(reason).toMatch(/on-failure destination/);
    });
  });

  describe("S07 R13.4–R13.6 SubscriptionSync permissions", () => {
    let statements: Statement[];
    let indexName: string;

    beforeAll(() => {
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "SubscriptionSync"));
      // S14 R9.2 adds one SendMessage statement on UserNotificationQueue; it has its own case below, so it's set
      // aside here and these S07 cases keep describing the S07 grants.
      const s14Queue = `<${queueLogicalId(build.engine, "UserNotificationQueue")}.Arn>`;
      statements = normalise(
        rolePolicyStatements(build, roleId).map((s: Statement) => ({ ...s, Resource: flattenArn(s.Resource) })),
      ).filter((s: Statement) => JSON.stringify(s.Resource) !== JSON.stringify(s14Queue));
      // Read from the adapter that queries it (D18), so a renamed index fails here instead of at the first sync.
      indexName = exportedString(SUBSCRIPTION_KEYS_MODULE, "SUBSCRIPTIONS_BY_USER");
    });

    it("R13.4 X-Ray, BatchWriteItem on the table, Query on its SubscriptionsByUser index, the stream read and SyncFailures' send actions, exactly", () => {
      const tableArn = `<${COURT_SUBSCRIPTION_TABLE_ID}.Arn>`;
      expect(statements).toEqual(
        normalise([
          XRAY_STATEMENT,
          { Action: "dynamodb:BatchWriteItem", Effect: "Allow", Resource: tableArn },
          { Action: "dynamodb:Query", Effect: "Allow", Resource: `${tableArn}/index/${indexName}` },
          {
            Action: ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"],
            Effect: "Allow",
            Resource: `<${USER_PREFERENCES_TABLE_ID}.StreamArn>`,
          },
          {
            Action: ["sqs:GetQueueAttributes", "sqs:GetQueueUrl", "sqs:SendMessage"],
            Effect: "Allow",
            Resource: `<${queueLogicalId(build.engine, "SyncFailures")}.Arn>`,
          },
        ]),
      );
    });

    it("R13.5 the only UserPreferences resource is its stream, so the sync can't write back to what it reads", () => {
      const onUserPreferences = statements.filter((s: Statement) =>
        JSON.stringify(s.Resource).includes(USER_PREFERENCES_TABLE_ID),
      );
      expect(onUserPreferences.map((s: Statement) => s.Resource)).toEqual([`<${USER_PREFERENCES_TABLE_ID}.StreamArn>`]);
      expect((onUserPreferences[0] as Statement).Action).toEqual([
        "dynamodb:DescribeStream",
        "dynamodb:GetRecords",
        "dynamodb:GetShardIterator",
        "dynamodb:ListStreams",
      ]);
    });

    it("R13.6 no wildcard action, no index/* resource, and Resource * only for X-Ray", () => {
      expect(JSON.stringify(statements)).not.toContain("index/*");
      for (const s of statements) {
        expect((s.Action as string[]).filter((a: string) => a.includes("*"))).toEqual([]);
        const resources = Array.isArray(s.Resource) ? (s.Resource as unknown[]) : [s.Resource];
        if (resources.includes("*")) expect(s).toEqual(normalise([XRAY_STATEMENT])[0]);
      }
    });
  });

  describe("S14 R9.2 SubscriptionSync may send to UserNotificationQueue", () => {
    let statements: Statement[];

    beforeAll(() => {
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "SubscriptionSync"));
      statements = normalise(
        rolePolicyStatements(build, roleId).map((s: Statement) => ({ ...s, Resource: flattenArn(s.Resource) })),
      );
    });

    it("adds exactly one statement, sqs:SendMessage on the queue's ARN, to S07's five", () => {
      const queueArn = `<${queueLogicalId(build.engine, "UserNotificationQueue")}.Arn>`;
      const tableArn = `<${COURT_SUBSCRIPTION_TABLE_ID}.Arn>`;
      const indexName = exportedString(SUBSCRIPTION_KEYS_MODULE, "SUBSCRIPTIONS_BY_USER");
      expect(statements).toEqual(
        normalise([
          XRAY_STATEMENT,
          { Action: "dynamodb:BatchWriteItem", Effect: "Allow", Resource: tableArn },
          { Action: "dynamodb:Query", Effect: "Allow", Resource: `${tableArn}/index/${indexName}` },
          {
            Action: ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"],
            Effect: "Allow",
            Resource: `<${USER_PREFERENCES_TABLE_ID}.StreamArn>`,
          },
          {
            Action: ["sqs:GetQueueAttributes", "sqs:GetQueueUrl", "sqs:SendMessage"],
            Effect: "Allow",
            Resource: `<${queueLogicalId(build.engine, "SyncFailures")}.Arn>`,
          },
          // sqs:SendMessage alone, as the StreamHandler has it; it also authorises SendMessageBatch.
          { Action: "sqs:SendMessage", Effect: "Allow", Resource: queueArn },
        ]),
      );
    });

    it("still has nothing on the UserPreferences table but its stream's read actions", () => {
      const onUserPreferences = statements.filter((s: Statement) =>
        JSON.stringify(s.Resource).includes(USER_PREFERENCES_TABLE_ID),
      );
      expect(onUserPreferences.map((s: Statement) => s.Resource)).toEqual([`<${USER_PREFERENCES_TABLE_ID}.StreamArn>`]);
    });
  });

  describe("S14 R9.4 what the welcome email leaves alone", () => {
    it("the sync event source mapping has exactly S07's properties", () => {
      expect(eventSourceMapping(build, "SubscriptionSync")).toEqual({
        BatchSize: 10,
        BisectBatchOnFunctionError: true,
        DestinationConfig: {
          OnFailure: { Destination: getAtt(queueLogicalId(build.engine, "SyncFailures"), "Arn") },
        },
        EventSourceArn: getAtt(USER_PREFERENCES_TABLE_ID, "StreamArn"),
        FunctionName: { Ref: fnLogicalId(build.engine, "SubscriptionSync") },
        FunctionResponseTypes: ["ReportBatchItemFailures"],
        MaximumRecordAgeInSeconds: 86400,
        MaximumRetryAttempts: 5,
        ParallelizationFactor: 1,
        StartingPosition: "TRIM_HORIZON",
      });
    });

    it("the Notifier's environment has no queue URL and its policy has no SendMessage", () => {
      const props = (build.resources[fnLogicalId(build.engine, "Notifier")] as CfnResource).Properties;
      const { Variables } = resolveWeakRefs(props["Environment"], build.statefulOutputs) as {
        Variables: Record<string, unknown>;
      };
      expect(Object.keys(Variables).sort()).toEqual([
        "COURT_AVAILABILITY_TABLE",
        "NODE_OPTIONS",
        "NOTIFICATION_HISTORY_TABLE",
        "POWERTOOLS_SERVICE_NAME",
        "SENDER_ADDRESS",
        "SES_CONFIGURATION_SET",
        "SITE_URL",
        "USER_PREFERENCES_TABLE",
      ]);
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "Notifier"));
      const actions = rolePolicyStatements(build, roleId).flatMap((s: Statement) => s.Action as string[]);
      expect(actions).not.toContain("sqs:SendMessage");
    });
  });

  describe("S07 R15.5 the polling path is unchanged", () => {
    it("every S05 engine resource is still there under its main logical ID and type", () => {
      // The bare stack's IDs equal AppStack's, because the engine sits at the stack root under the same construct ID.
      // The two mappings, whose IDs hold the stack name, are locked in the buildApp block below.
      for (const [id, type] of S05_ENGINE_RESOURCES) expect([id, build.resources[id]?.Type]).toEqual([id, type]);
    });

    it("no S05 resource other than the StreamHandler function and its default policy, and no S05 mapping, refers to SubscriptionSync, its role, SyncFailures or the two new tables", () => {
      // S06 R11.7, R12.1: the StreamHandler's environment and policy name CourtSubscription by design (AP-04).
      const s06Updated: readonly string[] = [
        "NotificationEngineStreamHandlerFunctionBC2EBAD3",
        "NotificationEngineStreamHandlerFunctionServiceRoleDefaultPolicyD8B3A621",
      ];
      const syncFn = fnLogicalId(build.engine, "SubscriptionSync");
      const s07Ids = [
        syncFn,
        functionRoleId(build, syncFn),
        queueLogicalId(build.engine, "SyncFailures"),
        USER_PREFERENCES_TABLE_ID,
        COURT_SUBSCRIPTION_TABLE_ID,
      ];
      const s05Mappings = (["Worker", "StreamHandler"] as const).map((f) => eventSourceMapping(build, f));
      const s05Properties: unknown[] = [
        ...S05_ENGINE_RESOURCES.filter(([id]) => !s06Updated.includes(id)).map(([id]) =>
          resolveWeakRefs((build.resources[id] as CfnResource | undefined)?.Properties, build.statefulOutputs),
        ),
        ...s05Mappings,
      ];
      for (const props of s05Properties) {
        const text = JSON.stringify(props) ?? "";
        expect(s07Ids.filter((id: string) => text.includes(`"${id}"`))).toEqual([]);
      }
    });
  });

  describe("S08 R4.1 failureQueues", () => {
    // S08 design D1 order; Monitoring's alarm reads the queues in this order.
    const FAILURE_QUEUE_IDS = [
      "CourtCheckDlq",
      "ScheduleDlq",
      "StreamHandlerFailures",
      "SyncFailures",
      "UserNotificationDlq",
    ] as const;
    // The four logical IDs already in S05_ENGINE_RESOURCES and S07_ENGINE_RESOURCES; the fifth is S06's.
    const KNOWN_LOGICAL_IDS = [
      "NotificationEngineCourtCheckDlqC4171974",
      "NotificationEngineScheduleDlqA011E84D",
      "NotificationEngineStreamHandlerFailures9A0F4E99",
      "NotificationEngineSyncFailuresF0DD6F3D",
    ];

    it("holds the five failure queues, in the D1 order, under their existing logical IDs", () => {
      const ids = build.engine.failureQueues.map((q) => logicalId(q));
      expect(ids).toEqual(FAILURE_QUEUE_IDS.map((id: QueueId) => queueLogicalId(build.engine, id)));
      expect(ids.slice(0, 4)).toEqual(KNOWN_LOGICAL_IDS);
      expect(ids[4]).toMatch(/^NotificationEngineUserNotificationDlq[0-9A-F]{8}$/);
      for (const id of ids) expect(build.resources[id]?.Type).toBe("AWS::SQS::Queue");
    });

    it("lists queues that are the engine's own children, not copies", () => {
      expect(build.engine.failureQueues).toHaveLength(5);
      expect(build.engine.failureQueues.map((q) => q.node.id)).toEqual([...FAILURE_QUEUE_IDS]);
    });

    it("leaves the engine's resources and logical IDs unchanged", () => {
      const locked = [...S05_ENGINE_RESOURCES, ...S07_ENGINE_RESOURCES];
      for (const [id, type] of locked) expect(build.resources[id]?.Type).toBe(type);
      expect(ofType(build, "AWS::SQS::Queue")).toHaveLength(QUEUE_IDS.length);
      expect(ofType(build, "AWS::CloudWatch::Alarm")).toHaveLength(0);
    });
  });
  // Values from the S06 design's "Infrastructure values" (INFRASTRUCTURE.md §6.4). Each queue's TLS-only policy is
  // checked by the QUEUE_IDS case in "R12.2 / R12.3 queues" above.
  describe("S06 R11.2 / R11.3 user-notification queues", () => {
    let queueId: string;
    let dlqId: string;

    beforeAll(() => {
      queueId = queueLogicalId(build.engine, "UserNotificationQueue");
      dlqId = queueLogicalId(build.engine, "UserNotificationDlq");
    });

    it("R11.2 UserNotificationQueue: visibility 180 s, retention 4 days, redrive to UserNotificationDlq after 5 receives, SSE", () => {
      expect((build.resources[queueId] as CfnResource).Properties).toEqual({
        MessageRetentionPeriod: 4 * 24 * 60 * 60,
        RedrivePolicy: { deadLetterTargetArn: getAtt(dlqId, "Arn"), maxReceiveCount: 5 },
        SqsManagedSseEnabled: true,
        VisibilityTimeout: 180,
      });
    });

    it("R11.6 UserNotificationQueue's retention is longer than maxReceiveCount × visibility", () => {
      // Read from the template, so a message that fails on every receive still reaches the DLQ before it expires.
      const props = (build.resources[queueId] as CfnResource).Properties;
      const redrive = props["RedrivePolicy"] as { maxReceiveCount: number };
      const retention = props["MessageRetentionPeriod"] as number;
      const visibility = props["VisibilityTimeout"] as number;
      expect([typeof retention, typeof visibility, typeof redrive.maxReceiveCount]).toEqual(["number", "number", "number"]);
      expect(retention).toBeGreaterThan(redrive.maxReceiveCount * visibility);
    });

    it("R11.3 UserNotificationDlq: retention 14 days, SSE, no redrive of its own", () => {
      expect((build.resources[dlqId] as CfnResource).Properties).toEqual({
        MessageRetentionPeriod: 14 * 24 * 60 * 60,
        SqsManagedSseEnabled: true,
      });
    });

    it("R11.3 UserNotificationDlq has no consumer: no mapping reads it and no statement names it", () => {
      // SQS moves messages there through the redrive policy, which needs no IAM grant.
      const dlqArn = JSON.stringify(getAtt(dlqId, "Arn"));
      const consuming = ofType(build, "AWS::Lambda::EventSourceMapping").filter(([, m]: [string, CfnResource]) =>
        JSON.stringify(m.Properties["EventSourceArn"]).includes(dlqArn),
      );
      expect(consuming).toEqual([]);
      const naming = ofType(build, "AWS::IAM::Policy").filter(([, p]: [string, CfnResource]) =>
        JSON.stringify(p.Properties["PolicyDocument"]).includes(`"${dlqId}"`),
      );
      expect(naming.map(([id]: [string, CfnResource]) => id)).toEqual([]);
    });
  });

  describe("S06 R11.7 the stream handler", () => {
    it("keeps its construct ID StreamHandler and its S05 logical ID", () => {
      expect(fnLogicalId(build.engine, "StreamHandler")).toBe("NotificationEngineStreamHandlerFunctionBC2EBAD3");
    });

    it("keeps its 10 s timeout", () => {
      const props = (build.resources[fnLogicalId(build.engine, "StreamHandler")] as CfnResource).Properties;
      expect(props["Timeout"]).toBe(10);
    });

    it("has exactly COURT_SUBSCRIPTION_TABLE and USER_NOTIFICATION_QUEUE_URL next to the TennisFunction defaults", () => {
      const props = (build.resources[fnLogicalId(build.engine, "StreamHandler")] as CfnResource).Properties;
      expect(Object.keys((props["Environment"] as { Variables: Json }).Variables).sort()).toEqual([
        "COURT_SUBSCRIPTION_TABLE",
        "NODE_OPTIONS",
        "POWERTOOLS_SERVICE_NAME",
        "USER_NOTIFICATION_QUEUE_URL",
      ]);
    });
  });

  describe("S06 R11.8 the stream-handler mapping", () => {
    let mapping: Json;

    beforeAll(() => {
      mapping = eventSourceMapping(build, "StreamHandler");
    });

    it("has one filter: INSERT or MODIFY whose new image is open", () => {
      const filters = (mapping["FilterCriteria"] as { Filters: Array<{ Pattern: string }> }).Filters;
      expect(filters.map((f: { Pattern: string }) => JSON.parse(f.Pattern) as unknown)).toEqual([STREAM_FILTER_PATTERN]);
    });

    it.each([
      ["retry attempts", "MaximumRetryAttempts", 2],
      ["maximum record age", "MaximumRecordAgeInSeconds", 3600],
      ["bisect on error", "BisectBatchOnFunctionError", true],
      ["batching window (R4.10)", "MaximumBatchingWindowInSeconds", 30],
    ] as const)("%s: %s is %p", (_what: string, property: string, value: number | boolean) => {
      expect(mapping[property]).toBe(value);
    });

    it("sends what fails past its retries to StreamHandlerFailures", () => {
      expect(mapping["DestinationConfig"]).toEqual({
        OnFailure: { Destination: getAtt(queueLogicalId(build.engine, "StreamHandlerFailures"), "Arn") },
      });
    });
  });

  describe("S06 R12.1 / R12.3 stream-handler permissions", () => {
    let statements: Statement[];

    beforeAll(() => {
      statements = rolePolicyStatements(build, functionRoleId(build, fnLogicalId(build.engine, "StreamHandler")));
    });

    it("R12.1 the default policy holds exactly X-Ray, the stream read, StreamHandlerFailures' send actions, Query on the CourtSubscription table ARN and SendMessage on UserNotificationQueue", () => {
      expectObjectEquals(
        { Statement: statements },
        {
          Statement: normalise([
            XRAY_STATEMENT,
            {
              Action: ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"],
              Effect: "Allow",
              Resource: getAtt(TABLE_ID, "StreamArn"),
            },
            {
              Action: ["sqs:GetQueueAttributes", "sqs:GetQueueUrl", "sqs:SendMessage"],
              Effect: "Allow",
              Resource: getAtt(queueLogicalId(build.engine, "StreamHandlerFailures"), "Arn"),
            },
            { Action: "dynamodb:Query", Effect: "Allow", Resource: getAtt(COURT_SUBSCRIPTION_TABLE_ID, "Arn") },
            {
              Action: "sqs:SendMessage",
              Effect: "Allow",
              Resource: getAtt(queueLogicalId(build.engine, "UserNotificationQueue"), "Arn"),
            },
          ]),
        },
      );
    });

    it("R12.3 no index/ resource, no wildcard action, and Resource * only for X-Ray", () => {
      expect(JSON.stringify(statements)).not.toContain("index/");
      for (const s of statements) {
        expect((s.Action as string[]).filter((a: string) => a.includes("*"))).toEqual([]);
        const resources = Array.isArray(s.Resource) ? (s.Resource as unknown[]) : [s.Resource];
        if (resources.includes("*")) expect(s).toEqual(normalise([XRAY_STATEMENT])[0]);
      }
    });
  });

  // Values from the S06 design's "Infrastructure values" and "IAM statements (R12)". The Notifier's construct ID,
  // 30 s timeout, entry file, env-schema match and Lambda trust come from the FUNCTIONS cases above.
  describe("S06 R11.1 the Notifier", () => {
    let props: Json;

    beforeAll(() => {
      props = (build.resources[fnLogicalId(build.engine, "Notifier")] as CfnResource).Properties;
    });

    it("is the TennisFunction defaults plus exactly USER_PREFERENCES_TABLE, COURT_AVAILABILITY_TABLE, NOTIFICATION_HISTORY_TABLE (the three tables' names), SENDER_ADDRESS (the stage's sender), SES_CONFIGURATION_SET (the set's name) and S13's SITE_URL (the siteUrl prop)", () => {
      expect(resolveWeakRefs(props["Environment"], build.statefulOutputs)).toEqual({
        Variables: {
          POWERTOOLS_SERVICE_NAME: "Notifier",
          NODE_OPTIONS: "--enable-source-maps",
          USER_PREFERENCES_TABLE: { Ref: USER_PREFERENCES_TABLE_ID },
          COURT_AVAILABILITY_TABLE: { Ref: TABLE_ID },
          NOTIFICATION_HISTORY_TABLE: { Ref: NOTIFICATION_HISTORY_TABLE_ID },
          SENDER_ADDRESS: CONFIG.senderAddress,
          SES_CONFIGURATION_SET: { Ref: configurationSetLogicalId(build) },
          // S13 R7.1. No ALLOWED_RECIPIENTS: CONFIG has no allow-list (S13 R6.2).
          SITE_URL: "https://site.engine-test.test",
        },
      });
    });

    it("has a 30 s timeout and 256 MB of memory", () => {
      expect([props["Timeout"], props["MemorySize"]]).toEqual([30, 256]);
    });
  });

  describe("S06 R11.4 the Notifier mapping", () => {
    it("consumes UserNotificationQueue 10 at a time, with partial failures, at most 2 at once, and no batching window", () => {
      // An exact property list also rules out MaximumBatchingWindowInSeconds: SQS delivers whatever is waiting (D24).
      expect(eventSourceMapping(build, "Notifier")).toEqual({
        BatchSize: 10,
        EventSourceArn: getAtt(queueLogicalId(build.engine, "UserNotificationQueue"), "Arn"),
        FunctionName: { Ref: fnLogicalId(build.engine, "Notifier") },
        FunctionResponseTypes: ["ReportBatchItemFailures"],
        ScalingConfig: { MaximumConcurrency: 2 },
      });
    });
  });

  // R11.6's retention rule is checked from the template by the "R11.6 UserNotificationQueue's retention …" case in
  // "S06 R11.2 / R11.3 user-notification queues" above. This block reads the queue through the Notifier's mapping,
  // so the rules hold for the queue the Notifier actually consumes.
  describe("S06 R11.5 / R11.6 a notification that keeps failing reaches UserNotificationDlq", () => {
    let queueId: string;
    let queue: Json;
    let notifierTimeout: number;

    beforeAll(() => {
      const source = eventSourceMapping(build, "Notifier")["EventSourceArn"] as { "Fn::GetAtt": [string, string] };
      queueId = source["Fn::GetAtt"][0];
      queue = (build.resources[queueId] as CfnResource).Properties;
      notifierTimeout = (build.resources[fnLogicalId(build.engine, "Notifier")] as CfnResource).Properties[
        "Timeout"
      ] as number;
      expect(typeof notifierTimeout).toBe("number");
    });

    it("R11.5 the Notifier reads UserNotificationQueue, whose visibility timeout is at least 6 × the Notifier's timeout", () => {
      expect(queueId).toBe(queueLogicalId(build.engine, "UserNotificationQueue"));
      const visibility = queue["VisibilityTimeout"] as number;
      expect(typeof visibility).toBe("number");
      expect(visibility).toBeGreaterThanOrEqual(6 * notifierTimeout);
    });

    it("R11.5 / R11.6 that queue moves a message to UserNotificationDlq after 5 receives, within its retention", () => {
      const redrive = queue["RedrivePolicy"] as { deadLetterTargetArn: unknown; maxReceiveCount: number };
      expect(redrive).toEqual({
        deadLetterTargetArn: getAtt(queueLogicalId(build.engine, "UserNotificationDlq"), "Arn"),
        maxReceiveCount: 5,
      });
      expect(queue["MessageRetentionPeriod"] as number).toBeGreaterThan(
        redrive.maxReceiveCount * (queue["VisibilityTimeout"] as number),
      );
    });
  });

  describe("S06 R12.2–R12.4 Notifier permissions", () => {
    /** DynamoDB actions that only read; anything else on UserPreferences or CourtAvailability is a write (R12.4). */
    const DYNAMODB_READS: readonly string[] = [
      "dynamodb:BatchGetItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:DescribeTable",
      "dynamodb:GetItem",
      "dynamodb:Query",
      "dynamodb:Scan",
    ];
    let statements: Statement[];

    beforeAll(() => {
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "Notifier"));
      statements = normalise(
        rolePolicyStatements(build, roleId).map((s: Statement) => ({ ...s, Resource: flattenResource(s.Resource) })),
      );
    });

    it("R12.2 the default policy holds exactly X-Ray, GetItem on UserPreferences, Query on CourtAvailability, Query and PutItem on NotificationHistory, the event source's consume actions on UserNotificationQueue and the R10.4 SES statement", () => {
      const { account, region } = ENV;
      expectObjectEquals(
        { Statement: statements },
        {
          Statement: normalise([
            XRAY_STATEMENT,
            { Action: "dynamodb:GetItem", Effect: "Allow", Resource: `<${USER_PREFERENCES_TABLE_ID}.Arn>` },
            { Action: "dynamodb:Query", Effect: "Allow", Resource: `<${TABLE_ID}.Arn>` },
            {
              Action: ["dynamodb:PutItem", "dynamodb:Query"],
              Effect: "Allow",
              Resource: `<${NOTIFICATION_HISTORY_TABLE_ID}.Arn>`,
            },
            {
              Action: [
                "sqs:ChangeMessageVisibility",
                "sqs:DeleteMessage",
                "sqs:GetQueueAttributes",
                "sqs:GetQueueUrl",
                "sqs:ReceiveMessage",
              ],
              Effect: "Allow",
              Resource: `<${queueLogicalId(build.engine, "UserNotificationQueue")}.Arn>`,
            },
            {
              Action: "ses:SendEmail",
              Condition: { StringEquals: { "ses:FromAddress": CONFIG.senderAddress } },
              Effect: "Allow",
              Resource: [
                `arn:aws:ses:${region}:${account}:identity/${CONFIG.sesIdentity}`,
                `arn:aws:ses:${region}:${account}:configuration-set/<Ref ${configurationSetLogicalId(build)}>`,
                ...CONFIG.sandboxRecipients.map((r: string) => `arn:aws:ses:${region}:${account}:identity/${r}`),
              ].sort(),
            },
          ]),
        },
      );
    });

    it("R12.3 no index/ resource, no wildcard action, and Resource * only for X-Ray", () => {
      expect(JSON.stringify(statements)).not.toContain("index/");
      for (const s of statements) {
        expect((s.Action as string[]).filter((a: string) => a.includes("*"))).toEqual([]);
        const resources = Array.isArray(s.Resource) ? (s.Resource as unknown[]) : [s.Resource];
        if (resources.includes("*")) expect(s).toEqual(normalise([XRAY_STATEMENT])[0]);
      }
    });

    it("R12.4 no statement names the CourtSubscription table", () => {
      expect(JSON.stringify(statements)).not.toContain(COURT_SUBSCRIPTION_TABLE_ID);
    });

    it.each([
      ["UserPreferences", USER_PREFERENCES_TABLE_ID],
      ["CourtAvailability", TABLE_ID],
    ] as const)("R12.4 every action on the %s table only reads", (_table: string, tableId: string) => {
      const actions = statements
        .filter((s: Statement) => JSON.stringify(s.Resource).includes(`<${tableId}.`))
        .flatMap((s: Statement) => s.Action as string[]);
      expect(actions.length).toBeGreaterThan(0);
      expect(actions.filter((a: string) => !DYNAMODB_READS.includes(a))).toEqual([]);
    });
  });

  // A guard: the daily cap reads AP-11 with the Query that AP-07 already uses, so S13 adds no IAM action (D13).
  describe("S13 R5.4 the daily cap adds no NotificationHistory permission", () => {
    it("the Notifier has exactly one statement on NotificationHistory, with exactly dynamodb:Query and dynamodb:PutItem", () => {
      const roleId = functionRoleId(build, fnLogicalId(build.engine, "Notifier"));
      const onHistory = rolePolicyStatements(build, roleId)
        .map((s: Statement) => ({ ...s, Resource: flattenResource(s.Resource) }))
        .filter((s: Statement) => JSON.stringify(s.Resource).includes(NOTIFICATION_HISTORY_TABLE_ID));
      expect(onHistory).toEqual([
        { Action: ["dynamodb:PutItem", "dynamodb:Query"], Effect: "Allow", Resource: `<${NOTIFICATION_HISTORY_TABLE_ID}.Arn>` },
      ]);
    });
  });

  describe("S06 R11.9 the engine keeps every S05 and S07 logical ID", () => {
    it.each([...S05_ENGINE_RESOURCES, ...S07_ENGINE_RESOURCES])("%s is still there as %s", (id: string, type: string) => {
      // The bare stack's IDs equal AppStack's, because the engine sits at the stack root under the same construct ID.
      // The mappings, whose IDs hold the stack name, are checked in the buildApp block below.
      expect([id, build.resources[id]?.Type]).toEqual([id, type]);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The real app: AppStack creates the engine; cdk-nag and RequireRetention pass with exactly the D23 acknowledgements.
// ---------------------------------------------------------------------------------------------------------------

const APP_IDS: ReadonlyArray<readonly [StageName, string]> = [
  ["prod", "TennisProd-App"],
  ["dev", "TennisDev-App"],
];

/** The two S05 event source mappings' logical IDs on `main`, per App stack (S07 R15.5; see S05_ENGINE_RESOURCES). */
const S05_MAPPING_IDS: Readonly<Record<StageName, readonly string[]>> = {
  prod: [
    "NotificationEngineStreamHandlerFunctionDynamoDBEventSourceTennisProdStatefulDataTablesCourtAvailability41BEA617E5AF17DA",
    "NotificationEngineWorkerFunctionSqsEventSourceTennisProdAppNotificationEngineCourtCheckQueue2C2400BFF9BC2C56",
  ],
  dev: [
    "NotificationEngineStreamHandlerFunctionDynamoDBEventSourceTennisDevStatefulDataTablesCourtAvailability76D49D087BBAC293",
    "NotificationEngineWorkerFunctionSqsEventSourceTennisDevAppNotificationEngineCourtCheckQueueB4D70719FB88F737",
  ],
};

/** The S07 subscription-sync mapping's logical ID on `main`, per App stack (S06 R11.9; see S07_ENGINE_RESOURCES). */
const S07_MAPPING_IDS: Readonly<Record<StageName, readonly string[]>> = {
  prod: [
    "NotificationEngineSubscriptionSyncFunctionDynamoDBEventSourceTennisProdStatefulDataTablesUserPreferences7008D6064323943B",
  ],
  dev: [
    "NotificationEngineSubscriptionSyncFunctionDynamoDBEventSourceTennisDevStatefulDataTablesUserPreferencesB52939A1151FA251",
  ],
};

const IAM4_BASIC_EXECUTION =
  "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]";
const IAM5_RESOURCE_STAR = "AwsSolutions-IAM5[Resource::*]";

/** Construct path without CDK's trailing `/Resource`, so an acknowledgement on an L2 or its L1 compares equal. */
function withoutResource(p: string): string {
  return p.replace(/\/Resource$/, "");
}

/** The construct path of the element with this logical ID, found by walking the tree. */
function pathOfLogicalId(stack: Stack, id: string): string {
  const element = stack.node
    .findAll()
    .find((c: IConstruct) => CfnElement.isCfnElement(c) && stack.getLogicalId(c) === id);
  if (element === undefined) throw new Error(`no element ${id} in ${stack.stackName}`);
  return element.node.path;
}

describe("buildApp(config.ts stages): NotificationEngine in AppStack", () => {
  let built: BuiltApp;
  let threw: boolean;
  let violations: ReturnType<typeof synthViolations>["violations"];
  let assembly: CloudAssembly | undefined;

  beforeAll(() => {
    const app: App = newCliLikeApp();
    built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });
    ({ threw, violations } = synthViolations(app));
    // App.synth caches its assembly, so this returns the one synthViolations built.
    assembly = threw ? undefined : app.synth();
  });

  function requireAssembly(): CloudAssembly {
    if (assembly === undefined) throw new Error("synthesis failed; see the R13.2 case for the violations");
    return assembly;
  }

  it.each(APP_IDS)("%s AppStack holds the NotificationEngine under construct ID NotificationEngine", (stage) => {
    expect(built.stages[stage].app.node.tryFindChild("NotificationEngine")).toBeInstanceOf(NotificationEngine);
  });

  it("R13.2 / R13.3 synthesises with cdk-nag and RequireRetention, with no violation of any severity", () => {
    expect(violations).toEqual([]);
    expect(threw).toBe(false);
  });

  it.each(APP_IDS)("R13.1 %s has no warning or error annotation, so `cdk synth --strict` passes", (_stage, id) => {
    const messages = requireAssembly().getStackByName(id).messages;
    expect(messages.filter((m) => m.level === "warning" || m.level === "error")).toEqual([]);
  });

  // S09 D2: the App stack also reads its own stage's Edge stack (certificate and web ACL, in us-east-1).
  it.each(APP_IDS)("R11.5 %s has no Fn::ImportValue, and its weak references name exactly its own Stateful and Edge stacks", (stage, id) => {
    const text = JSON.stringify(requireAssembly().getStackByName(id).template);
    expect(text).not.toContain("Fn::ImportValue");
    const stackNames = [...text.matchAll(/"Fn::GetStackOutput":\{"StackName":"([^"]+)"/g)].map((m) => m[1]);
    expect(stackNames.length).toBeGreaterThan(0);
    expect([...new Set(stackNames)].sort()).toEqual(
      [built.stages[stage].stateful.stackName, built.stages[stage].edge.stackName].sort(),
    );
  });

  it.each(APP_IDS)("R13.2 %s acknowledges exactly the TennisFunction findings plus D23's, once each", (stage) => {
    // D23 also lists AwsSolutions-IAM5[Resource::*] on the StreamHandler's policy for dynamodb:ListStreams. The weak
    // cross-stack reference grants ListStreams on the stream ARN instead (see R12.6 above), so the only `*` there is
    // X-Ray, which TennisFunction already acknowledges; a second acknowledgement would be redundant.
    const appStack = built.stages[stage].app;
    const engine = appStack.node.findChild("NotificationEngine") as NotificationEngine;
    const enginePath = engine.node.path;
    const orchestratorId = fnLogicalId(engine, "Orchestrator");
    // LambdaInvoke creates the scheduler role at stack level (SchedulerRoleForTarget-<hash>) unless a role is
    // passed, so the role is found through the schedule's RoleArn instead of by a fixed path.
    const template = Template.fromJSON(requireAssembly().getStackByName(appStack.stackName).template as Json);
    const [schedule] = Object.values(template.findResources("AWS::Scheduler::Schedule")) as CfnResource[];
    if (schedule === undefined) throw new Error("no schedule");
    const roleArn = (schedule.Properties["Target"] as { RoleArn: { "Fn::GetAtt": [string, string] } }).RoleArn;
    const schedulerRolePath = withoutResource(pathOfLogicalId(appStack, roleArn["Fn::GetAtt"][0]));

    const expected: string[] = [
      ...FUNCTIONS.flatMap((f: FunctionCase) => [
        `${enginePath}/${f.id}/Function/ServiceRole ${IAM4_BASIC_EXECUTION}`,
        `${enginePath}/${f.id}/Function/ServiceRole/DefaultPolicy ${IAM5_RESOURCE_STAR}`,
      ]),
      `${enginePath}/ScheduleDlq AwsSolutions-SQS3`,
      `${enginePath}/StreamHandlerFailures AwsSolutions-SQS3`,
      // S07 D26: SubscriptionSync's two come from FUNCTIONS above; SyncFailures is the sync mapping's destination.
      `${enginePath}/SyncFailures AwsSolutions-SQS3`,
      `${schedulerRolePath}/DefaultPolicy AwsSolutions-IAM5[Resource::<${orchestratorId}.Arn>:*]`,
    ].sort();

    // S07: scoped to the engine's subtree, because AppStack also holds PreferencesApi, whose functions carry their own
    // TennisFunction acknowledgements (S07 D26). The scheduler role is the engine's own SchedulerRole, so it's inside.
    const acks: Acknowledgement[] = acknowledgements(appStack).filter((a: Acknowledgement) =>
      withoutResource(a.path).startsWith(`${enginePath}/`),
    );
    expect(acks.map((a: Acknowledgement) => `${withoutResource(a.path)} ${a.id}`).sort()).toEqual(expected);
  });

  it.each(APP_IDS)("R13.2 %s gives every acknowledgement a non-empty reason", (stage) => {
    const acks: Acknowledgement[] = acknowledgements(built.stages[stage].app);
    expect(acks.length).toBeGreaterThan(0);
    for (const ack of acks) expect(ack.reason.trim()).not.toBe("");
  });

  it.each(APP_IDS)("R13.2 %s explains the SQS3 and scheduler `:*` acknowledgements in their reasons", (stage) => {
    // The reasons are what a reviewer reads instead of the code, so each must say why the finding doesn't apply.
    const acks: Acknowledgement[] = acknowledgements(built.stages[stage].app);
    const sqs3 = acks.filter((a: Acknowledgement) => a.id === "AwsSolutions-SQS3");
    // ScheduleDlq, StreamHandlerFailures and S07's SyncFailures.
    expect(sqs3).toHaveLength(3);
    for (const ack of sqs3) expect(ack.reason).toMatch(/fail|dead-letter|DLQ/i);
    // ScheduleDlq takes both schedules' failed invokes (S05 R1.6).
    const scheduleDlqAcks = sqs3.filter((a: Acknowledgement) => withoutResource(a.path).endsWith("/ScheduleDlq"));
    expect(scheduleDlqAcks).toHaveLength(1);
    expect((scheduleDlqAcks[0] as Acknowledgement).reason).toContain("Every15Minutes");
    expect((scheduleDlqAcks[0] as Acknowledgement).reason).toContain("ReleaseWindow");
    const schedulerStar = acks.filter((a: Acknowledgement) => /^AwsSolutions-IAM5\[Resource::<.+\.Arn>:\*\]$/.test(a.id));
    expect(schedulerStar).toHaveLength(1);
    expect((schedulerStar[0] as Acknowledgement).reason).toMatch(/version|alias/i);
  });

  it.each(APP_IDS)("S07 R15.5 %s keeps every S05 engine resource, mappings included, under its main logical ID and type", (stage, id) => {
    const resources = (requireAssembly().getStackByName(id).template as { Resources: Record<string, CfnResource> })
      .Resources;
    const expected: ReadonlyArray<readonly [string, string]> = [
      ...S05_ENGINE_RESOURCES,
      ...S05_MAPPING_IDS[stage].map((m: string) => [m, "AWS::Lambda::EventSourceMapping"] as const),
    ];
    for (const [logical, type] of expected) expect([logical, resources[logical]?.Type]).toEqual([logical, type]);
  });

  it.each(APP_IDS)("S06 R11.9 %s keeps every S05 and S07 engine resource, mappings included, under its main logical ID and type", (stage, id) => {
    const resources = (requireAssembly().getStackByName(id).template as { Resources: Record<string, CfnResource> })
      .Resources;
    const expected: ReadonlyArray<readonly [string, string]> = [
      ...S05_ENGINE_RESOURCES,
      ...S07_ENGINE_RESOURCES,
      ...[...S05_MAPPING_IDS[stage], ...S07_MAPPING_IDS[stage]].map(
        (m: string) => [m, "AWS::Lambda::EventSourceMapping"] as const,
      ),
    ];
    for (const [logical, type] of expected) expect([logical, resources[logical]?.Type]).toEqual([logical, type]);
  });

  it.each(APP_IDS)("S06 D26 %s acknowledges exactly the Notifier's TennisFunction IAM4 and IAM5 on the Notifier, once each", (stage) => {
    // The R13.2 case above gets the same two through FUNCTIONS; this one names them, so a third finding on the
    // Notifier (the SES statement, say) can't be acknowledged without a test change.
    const appStack = built.stages[stage].app;
    const engine = appStack.node.findChild("NotificationEngine") as NotificationEngine;
    const notifierPath = `${engine.node.path}/Notifier`;
    const acks: Acknowledgement[] = acknowledgements(appStack).filter((a: Acknowledgement) =>
      withoutResource(a.path).startsWith(`${notifierPath}/`),
    );
    expect(acks.map((a: Acknowledgement) => `${withoutResource(a.path)} ${a.id}`).sort()).toEqual(
      [
        `${notifierPath}/Function/ServiceRole ${IAM4_BASIC_EXECUTION}`,
        `${notifierPath}/Function/ServiceRole/DefaultPolicy ${IAM5_RESOURCE_STAR}`,
      ].sort(),
    );
  });
});
