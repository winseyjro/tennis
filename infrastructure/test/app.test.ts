// Tests for the CDK app built by buildApp: Requirements 7.3, 8.1, 8.2, 8.3, 8.4, 9.4 (design D10–D14, "Stack identity
// and tags" table). cdk-nag registration (R9.5) is in nag.test.ts.
//
// Property 2: every stack is credential-free, tagged and protected per stage.
// Property 3: stacks contain no billable resources beyond the expected per-stack list (S02 D26 replaced the S01
// "metadata only" check with that list; S02 adds R11.5's no-import and dependency checks).
// Both are checked over every stack buildApp returns, for two stage lists: the real config.ts `stages`, and a variant
// with different accounts and swapped flags. The variant catches values hard-coded in lib/ instead of read from the
// stage config. The expected values come from an oracle written from the design tables, not from the implementation.
import { type Dirent, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as ts from "typescript";
import { type App, AspectPriority, Aspects, type IAspect, Stack, Token } from "aws-cdk-lib";
import { CfnTable } from "aws-cdk-lib/aws-dynamodb";
import { ArtifactMetadataEntryType } from "aws-cdk-lib/cloud-assembly-schema";
import { type CloudAssembly, type CloudFormationStackArtifact, SynthesisMessageLevel } from "aws-cdk-lib/cx-api";
import { buildApp, type BuiltApp, stackPrefix } from "../lib/app";
import { RequireRetention } from "../lib/aspects/RequireRetention";
import {
  BUDGET_ALERT_EMAIL,
  FORWARDING_ADDRESS,
  stages,
  type StageConfig,
  type StageName,
  SUPPORT_ADDRESS,
  SUPPORT_FORWARD_TO,
} from "../lib/config";
import { SiteEdge } from "../lib/constructs/SiteEdge";
import { contentSecurityPolicy, renderIndexHtml } from "../lib/constructs/webContent";
import { AccountStack } from "../lib/stacks/AccountStack";
import { AppStack, builtSiteDirectory } from "../lib/stacks/AppStack";
import { EdgeStack } from "../lib/stacks/EdgeStack";
import { StatefulStack } from "../lib/stacks/StatefulStack";
import { newCliLikeApp } from "./helpers/cdkApp";

type StackKind = "stateful" | "edge" | "app" | "account";

/** Where CloudFront reads certificates and CLOUDFRONT-scope web ACLs; written here, not read from lib/ (S09 R2.1). */
const US_EAST_1 = "us-east-1";

interface ExpectedStack {
  readonly id: string;
  readonly kind: StackKind;
  readonly stage: StageName;
  readonly env: { readonly account: string; readonly region: string };
  readonly terminationProtection: boolean;
  readonly tags: Readonly<Record<string, string>>;
  readonly requireRetainedTables: boolean;
  /** Every resource type in the template, sorted, one entry per resource (S02 D26 replaced "only metadata"). */
  readonly resourceTypes: readonly string[];
  /** Stack names this stack depends on (R11.5: App on its own Stateful stack; S09 R2.6 adds its own Edge stack). */
  readonly dependsOn: readonly string[];
}

/** `n` copies of `type`, for resource lists with repeated types. */
function times(n: number, type: string): string[] {
  return Array.from({ length: n }, () => type);
}

// Per-kind resource lists, extended by each spec that adds resources. S02 task 10 adds the CourtAvailability table
// (TableV2 → AWS::DynamoDB::GlobalTable) to Stateful; task 11 adds the NotificationEngine (design D22) to App:
// 3 TennisFunctions (function, log group, role, default policy each), the scheduler role and its policy, 4 queues with
// their TLS-only policies, the orchestrator's EventInvokeConfig, 2 event source mappings and 1 schedule. S04 task 10
// adds UserPreferences, CourtSubscription and NotificationHistory to Stateful (S04 R17.1), so it holds four tables.
// S05 adds the ReleaseWindow schedule to App and nothing else (S05 R10.5), so App holds 2 schedules.
// S07 task 11 adds the UserAuth user pool and SPA client to Stateful (S07 R1.1, R2.1, R1.16). S07 task 12 adds the
// PreferencesApi to App (S07 R4, R14.1): 3 more TennisFunctions, the access-log group, the HTTP API, its $default
// stage, the JWT authorizer, 3 routes with 3 Lambda integrations and 3 invoke permissions, and nothing else (R4.9).
// S07 task 13 adds SubscriptionSync to the NotificationEngine (S07 R12): 1 more TennisFunction (function, log group,
// role, default policy), the SyncFailures queue with its TLS-only policy, and the UserPreferences stream mapping.
// The S07 counts were first written from the design; the first syntheses in tasks 12.2 and 13.2 gave the same
// counts, so these are the captured values.
// S06 task 7 adds UserNotificationQueue and UserNotificationDlq to the NotificationEngine, each with its TLS-only
// policy (S06 R11.2, R11.3); the stream handler is updated in place.
// S06 task 11 adds SendingDomain to Stateful: the stage's SES identity and its six records (3 DKIM CNAMEs, the MAIL
// FROM MX and SPF TXT, the DMARC TXT; S06 R10.1, R10.12, D36). To App it adds Monitoring's ops topic and its policy,
// and EmailSending's configuration set and event destination (S06 R10.2, R10.3, R10.6); the topic's email
// subscription exists only when the stage has an opsEmail, so expectedStacks adds it per stage (APP_OPS_SUBSCRIPTION).
// S06 task 12 adds the Notifier to the NotificationEngine (S06 R11.1, R11.4): 1 more TennisFunction (function, log
// group, role, default policy) and the UserNotificationQueue mapping.
// S09 task 5 adds the Edge stacks (S09 D1, R2.3): the certificate and the web ACL. To App it adds WebHosting (S09
// D6–D15): the bucket and its policy, the routing function, the distribution and its OAC, the site name's A and AAAA
// records, the DeployLogs group, the two bucket deployments and the FreePlan subscription; and CDK's shared deployment
// handler at stack scope (function, role, default policy). The www pair exists only when the stage has
// siteWwwRedirect, so expectedStacks adds it per stage (APP_WWW_RECORDS). The counts match WebHosting.test.ts's bare
// stack (14 in a stage without the redirect, 16 with it).
// S10 task 3 adds ListCourts to the PreferencesApi (S10 R3.1–R3.4): 1 more TennisFunction (function, log group, role,
// default policy), the GET /courts route, its integration and its invoke permission. The `+ 1` terms below are S10's.
// S13 task 7 adds CostGuardrails' one budget to TennisAccount, its only resource besides the metadata (S13 R8.1, R8.3).
const RESOURCE_TYPES: Readonly<Record<StackKind, readonly string[]>> = {
  stateful: [
    "AWS::CDK::Metadata",
    ...times(4, "AWS::DynamoDB::GlobalTable"),
    "AWS::Cognito::UserPool",
    "AWS::Cognito::UserPoolClient",
    "AWS::SES::EmailIdentity",
    ...times(6, "AWS::Route53::RecordSet"),
  ],
  edge: ["AWS::CDK::Metadata", "AWS::CertificateManager::Certificate", "AWS::WAFv2::WebACL"],
  app: [
    "AWS::CDK::Metadata",
    ...times(3 + 3 + 1 + 1 + 1, "AWS::Lambda::Function"),
    ...times(3 + 4 + 1 + 1 + 1, "AWS::Logs::LogGroup"),
    ...times(4 + 3 + 1 + 1 + 1, "AWS::IAM::Role"),
    ...times(4 + 3 + 1 + 1 + 1, "AWS::IAM::Policy"),
    ...times(4 + 1 + 2, "AWS::SQS::Queue"),
    ...times(4 + 1 + 2, "AWS::SQS::QueuePolicy"),
    "AWS::Lambda::EventInvokeConfig",
    ...times(2 + 1 + 1, "AWS::Lambda::EventSourceMapping"),
    ...times(2, "AWS::Scheduler::Schedule"),
    "AWS::ApiGatewayV2::Api",
    "AWS::ApiGatewayV2::Stage",
    "AWS::ApiGatewayV2::Authorizer",
    ...times(3 + 1, "AWS::ApiGatewayV2::Route"),
    ...times(3 + 1, "AWS::ApiGatewayV2::Integration"),
    ...times(3 + 1, "AWS::Lambda::Permission"),
    "AWS::SNS::Topic",
    "AWS::SNS::TopicPolicy",
    "AWS::SES::ConfigurationSet",
    "AWS::SES::ConfigurationSetEventDestination",
    // S09 WebHosting.
    "AWS::S3::Bucket",
    "AWS::S3::BucketPolicy",
    "AWS::CloudFront::Function",
    "AWS::CloudFront::Distribution",
    "AWS::CloudFront::OriginAccessControl",
    ...times(2, "AWS::Route53::RecordSet"),
    "AWS::Logs::LogGroup",
    ...times(2, "Custom::CDKBucketDeployment"),
    "AWS::PricingPlanManager::Subscription",
    // S09 CDK's deployment handler.
    "AWS::Lambda::Function",
    "AWS::IAM::Role",
    "AWS::IAM::Policy",
  ],
  account: [
    "AWS::CDK::Metadata",
    "AWS::Budgets::Budget",
    // S16 SupportInbox (task 8): the apex identity and its 7 records (3 DKIM CNAMEs, MAIL FROM MX and SPF, apex MX,
    // DMARC), the inbound bucket and its policy, the rule set and its one rule, the Forwarder (function, log group,
    // role, default policy, SES's invoke permission), and the activation custom resource with its provider function,
    // log group, role and policy.
    "AWS::SES::EmailIdentity",
    ...times(7, "AWS::Route53::RecordSet"),
    "AWS::S3::Bucket",
    "AWS::S3::BucketPolicy",
    "AWS::SES::ReceiptRuleSet",
    "AWS::SES::ReceiptRule",
    ...times(2, "AWS::Lambda::Function"),
    ...times(2, "AWS::Logs::LogGroup"),
    ...times(2, "AWS::IAM::Role"),
    ...times(2, "AWS::IAM::Policy"),
    "AWS::Lambda::Permission",
    "Custom::AWS",
  ],
};

/** Added to a stage's App list exactly when that stage has an opsEmail (S06 R10.6). */
const APP_OPS_SUBSCRIPTION = "AWS::SNS::Subscription";

/** S08 R3.1 / R3.2: added to a stage's App list exactly when that stage has alarms on (prod; dev has none). */
const APP_FAILURE_QUEUE_ALARM = "AWS::CloudWatch::Alarm";
/** Added to a stage's App list exactly when that stage has siteWwwRedirect: www's A and AAAA (S09 R8.1). */
const APP_WWW_RECORDS: readonly string[] = times(2, "AWS::Route53::RecordSet");

/**
 * Every Stateful table's logical ID, locked (INFRASTRUCTURE.md §2 "Logical ID stability"). CourtAvailability's was
 * captured in S02; the other three at their first synthesis in S04 task 10.2 (aws-cdk-lib 2.279.0). A changed ID
 * means CloudFormation replaces the table, so never update these to make the test pass. DataTables.test.ts pins the
 * same values.
 */
const STATEFUL_TABLE_LOGICAL_IDS: readonly string[] = [
  "DataTablesCourtAvailabilityDAB38167",
  "DataTablesUserPreferencesE5A02176",
  "DataTablesCourtSubscriptionC9E73F90",
  "DataTablesNotificationHistory5A18C1D8",
];

/**
 * The S07 user pool's and SPA client's logical IDs (S07 R1.17), captured at the first synthesis in S07 task 11.2
 * (aws-cdk-lib 2.279.0) from the construct paths `UserAuth/UserPool` and `UserAuth/SpaClient`. A changed pool ID means
 * CloudFormation replaces the pool and every account is lost; never update these to make the test pass.
 * UserAuth.test.ts pins the same values.
 */
const USER_POOL_LOGICAL_ID: string = "UserAuthUserPool8E40F092";
const SPA_CLIENT_LOGICAL_ID: string = "UserAuthSpaClient6594F4F7";

/**
 * The S13 budget's logical ID, from the construct path `CostGuardrails/Budget` in TennisAccount (design
 * "CostGuardrails"). A changed ID means CloudFormation replaces the budget, which loses its spend history and
 * resubscribes the alert address; never update it to make the test pass.
 *
 * Captured at the first synthesis in S13 task 7.2 (aws-cdk-lib 2.279.0), as S07 did for the user pool, and deployed
 * in S13 task 11.
 */
const BUDGET_LOGICAL_ID: unknown = "CostGuardrailsBudget58D809DD";

const PREFIX: Readonly<Record<StageName, string>> = { prod: "TennisProd", dev: "TennisDev" };

// Same stage names (buildApp needs prod for TennisAccount), different accounts per stage, and flags swapped relative
// to config.ts, so a value copied from the wrong stage or hard-coded in lib/ gives a different result.
// S06 (D40): each variant stage has its own hosted zone, with its identity a subdomain of it, so every record name is
// well defined and a zone or identity hard-coded in lib/ fails. Prod has the opsEmail and a sandbox recipient here
// and dev hasn't, the opposite of config.ts; the addresses are on `.test`, so no synthesised test template can
// subscribe or grant a real mailbox.
// S09: each variant stage's site is in its own zone and its siteOrigins holds its site origin. Prod's site is a
// subdomain with no www redirect and dev's is its zone apex with one, the opposite of config.ts, so a site name or
// redirect flag hard-coded in lib/ fails.
// S13: prod sends the pool's email through SES with an allow-listed Notifier and dev keeps the Cognito sender with no
// allow-list, so both values of each field are synthesised and a value taken from the wrong stage fails.
const VARIANT_STAGES: readonly StageConfig[] = [
  {
    stage: "prod",
    env: { account: "111111111111", region: "eu-west-2" },
    alarms: false,
    retainData: false,
    siteOrigins: ["http://localhost:5173", "https://site.prod-variant.test"],
    adminPasswordAuth: true,
    hostedZone: { hostedZoneId: "Z0PRODVARIANT", zoneName: "prod-variant.test" },
    sesIdentity: "mail.prod-variant.test",
    senderAddress: "notify@mail.prod-variant.test",
    opsEmail: "ops@prod-variant.test",
    sandboxRecipients: ["sandbox@prod-variant.test"],
    siteDomain: "site.prod-variant.test",
    siteWwwRedirect: false,
    authSenderAddress: "no-reply@mail.prod-variant.test",
    allowedRecipients: ["allowed@prod-variant.test"],
  },
  {
    stage: "dev",
    env: { account: "222222222222", region: "eu-west-2" },
    alarms: true,
    retainData: true,
    siteOrigins: ["https://dev-variant.test"],
    adminPasswordAuth: false,
    hostedZone: { hostedZoneId: "Z0DEVVARIANT", zoneName: "dev-variant.test" },
    sesIdentity: "mail.dev-variant.test",
    senderAddress: "notify@mail.dev-variant.test",
    opsEmail: null,
    sandboxRecipients: [],
    siteDomain: "dev-variant.test",
    siteWwwRedirect: true,
    authSenderAddress: null,
    allowedRecipients: null,
  },
];

// S13 (R3.6): the third entry is buildApp's budgetAlertEmail. The config.ts set passes BUDGET_ALERT_EMAIL, as
// bin/app.ts does; the variant set passes an address on `.test`, so an address hard-coded in lib/ fails.
const STAGE_SETS: ReadonlyArray<readonly [string, readonly StageConfig[], string]> = [
  ["config.ts stages", stages, BUDGET_ALERT_EMAIL],
  ["variant stages", VARIANT_STAGES, "budget@account-variant.test"],
];

// S16 R8.1: the three support-inbox addresses buildApp takes beside budgetAlertEmail. The config.ts set passes the
// config.ts constants; the variant set passes `.test` addresses, so an address hard-coded in lib/ fails.
const SUPPORT_OPTIONS: Readonly<
  Record<string, { supportAddress: string; forwardingAddress: string; supportForwardTo: string }>
> = {
  "config.ts stages": {
    supportAddress: SUPPORT_ADDRESS,
    forwardingAddress: FORWARDING_ADDRESS,
    supportForwardTo: SUPPORT_FORWARD_TO,
  },
  "variant stages": {
    supportAddress: "help@account-variant.test",
    forwardingAddress: "forwarding@account-variant.test",
    supportForwardTo: "budget@account-variant.test",
  },
};
/**
 * S13 R8.2 / R3.6: the address TennisAccount's budget emails, per stage set. Written from the design ("StageConfig",
 * Q7) and STAGE_SETS above, not read from config.ts, so a changed BUDGET_ALERT_EMAIL fails here.
 */
const BUDGET_SUBSCRIBER: Readonly<Record<string, string>> = {
  "config.ts stages": "winseyjro@googlemail.com",
  "variant stages": "budget@account-variant.test",
};

/**
 * S13 R6.1 / R6.2: the Notifier's ALLOWED_RECIPIENTS per stage set and stage, or null for no variable. Written from
 * the design's StageConfig table and VARIANT_STAGES above, not read from config.ts, so a changed list fails here.
 */
const NOTIFIER_ALLOWED_RECIPIENTS: Readonly<Record<string, Readonly<Record<StageName, string | null>>>> = {
  "config.ts stages": { prod: null, dev: "winseyjro@googlemail.com" },
  "variant stages": { prod: "allowed@prod-variant.test", dev: null },
};

/**
 * S13 R7.1: the Notifier's SITE_URL per stage set and stage. Written from the design's Glossary ("https://" and the
 * siteDomain) and VARIANT_STAGES above, not read from config.ts.
 */
const NOTIFIER_SITE_URL: Readonly<Record<string, Readonly<Record<StageName, string>>>> = {
  "config.ts stages": { prod: "https://courtping.net", dev: "https://dev.courtping.net" },
  "variant stages": { prod: "https://site.prod-variant.test", dev: "https://dev-variant.test" },
};

/**
 * S13 R9.5: the recipient addresses whose `identity/<address>` ARN the Notifier's ses:SendEmail grant names, per
 * stage set and stage. Written from the design's StageConfig table (dev's list is `[]` after production access, S13
 * D17) and VARIANT_STAGES above, not read from config.ts. The variant prod keeps a recipient, so the per-recipient
 * ARN is still synthesised and checked.
 */
const NOTIFIER_SEND_RECIPIENTS: Readonly<Record<string, Readonly<Record<StageName, readonly string[]>>>> = {
  "config.ts stages": { prod: [], dev: [] },
  "variant stages": { prod: ["sandbox@prod-variant.test"], dev: [] },
};

function stageTags(stage: string): Record<string, string> {
  return { Project: "tennis-notifier", ManagedBy: "cdk", Stage: stage };
}

/** The oracle: the design's "Stack identity and tags" table, generalised to any stage list. */
function expectedStacks(stageList: readonly StageConfig[]): ExpectedStack[] {
  const expected: ExpectedStack[] = [];
  for (const s of stageList) {
    expected.push({
      id: `${PREFIX[s.stage]}-Stateful`,
      kind: "stateful",
      stage: s.stage,
      env: s.env,
      terminationProtection: s.retainData,
      tags: stageTags(s.stage),
      requireRetainedTables: s.retainData,
      resourceTypes: RESOURCE_TYPES.stateful,
      dependsOn: [],
    });
    // S09 D1: the stage's account, but us-east-1; protected and table mode as for its Stateful stack; depends on
    // nothing.
    expected.push({
      id: `${PREFIX[s.stage]}-Edge`,
      kind: "edge",
      stage: s.stage,
      env: { account: s.env.account, region: US_EAST_1 },
      terminationProtection: s.retainData,
      tags: stageTags(s.stage),
      requireRetainedTables: s.retainData,
      resourceTypes: RESOURCE_TYPES.edge,
      dependsOn: [],
    });
    expected.push({
      id: `${PREFIX[s.stage]}-App`,
      kind: "app",
      stage: s.stage,
      env: s.env,
      terminationProtection: false,
      tags: stageTags(s.stage),
      requireRetainedTables: s.retainData,
      resourceTypes: [
        ...RESOURCE_TYPES.app,
        ...(s.opsEmail !== null ? [APP_OPS_SUBSCRIPTION] : []),
        ...(s.alarms ? [APP_FAILURE_QUEUE_ALARM] : []),
        ...(s.siteWwwRedirect ? APP_WWW_RECORDS : []),
      ],
      dependsOn: [`${PREFIX[s.stage]}-Stateful`, `${PREFIX[s.stage]}-Edge`],
    });
  }
  const prod = stageList.find((s: StageConfig) => s.stage === "prod");
  if (prod === undefined) throw new Error("stage list has no prod stage");
  expected.push({
    id: "TennisAccount",
    kind: "account",
    stage: "prod",
    env: prod.env,
    terminationProtection: false,
    tags: stageTags("account"),
    requireRetainedTables: true,
    resourceTypes: RESOURCE_TYPES.account,
    dependsOn: [],
  });
  return expected;
}

function pickStack(built: BuiltApp, e: ExpectedStack): Stack {
  switch (e.kind) {
    case "stateful":
      return built.stages[e.stage].stateful;
    case "edge":
      return built.stages[e.stage].edge;
    case "app":
      return built.stages[e.stage].app;
    case "account":
      return built.account;
  }
}

/**
 * Reads the mode of a registered RequireRetention instance by its behaviour: a table with no removal policies is a
 * violation only when requireRetainedTables is true. The probe table lives in a scratch app, so the app under test
 * is not changed.
 */
function probeRequireRetainedTables(aspect: IAspect): boolean {
  const scratch = new Stack(undefined, "Probe");
  const table = new CfnTable(scratch, "Table", {
    keySchema: [{ attributeName: "pk", keyType: "HASH" }],
    attributeDefinitions: [{ attributeName: "pk", attributeType: "S" }],
    billingMode: "PAY_PER_REQUEST",
  });
  aspect.visit(table);
  return table.node.metadata.some((m) => m.type === ArtifactMetadataEntryType.ERROR);
}

// S10 (task 18.1): the built app the App stacks deploy (R26.1, R26.3). verify builds it before these tests run.
const FRONTEND_DIST: string = path.resolve(__dirname, "..", "..", "frontend", "dist");
const CSP_PLACEHOLDER = "{{CONTENT_SECURITY_POLICY}}";

/** Every file under `dir`, relative to it, with `/` separators. */
function filesUnder(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry: Dirent) => {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    return entry.isDirectory() ? filesUnder(path.join(dir, entry.name), rel) : [rel];
  });
}

describe.each(STAGE_SETS)("buildApp(%s)", (label: string, stageList: readonly StageConfig[], budgetAlertEmail: string) => {
  const expected: readonly ExpectedStack[] = expectedStacks(stageList);
  const cases = expected.map((e: ExpectedStack) => [e.id, e] as const);
  let built: BuiltApp;
  let assembly: CloudAssembly;

  beforeAll(() => {
    const app: App = newCliLikeApp();
    built = buildApp(app, stageList, {
      budgetAlertEmail,
      ...SUPPORT_OPTIONS[label]!,
    });
    assembly = app.synth();
  });

  function artifact(id: string): CloudFormationStackArtifact {
    return assembly.getStackByName(id);
  }

  describe("R8.1 stacks and environments", () => {
    it("synthesises exactly the seven expected stacks", () => {
      expect(expected).toHaveLength(7);
      expect(assembly.stacks.map((a: CloudFormationStackArtifact) => a.stackName).sort()).toEqual(
        expected.map((e: ExpectedStack) => e.id).sort(),
      );
    });

    it.each(cases)("%s is returned in the right slot of BuiltApp, with the right class", (_id, e) => {
      const stack = pickStack(built, e);
      const expectedClass = { stateful: StatefulStack, edge: EdgeStack, app: AppStack, account: AccountStack }[e.kind];
      expect(stack).toBeInstanceOf(expectedClass);
      expect(stack.stackName).toBe(e.id);
      expect(stack.node.id).toBe(e.id);
    });

    it.each(cases)("%s has an explicit env equal to its stage's account and region", (_id, e) => {
      const stack = pickStack(built, e);
      expect(Token.isUnresolved(stack.account)).toBe(false);
      expect(Token.isUnresolved(stack.region)).toBe(false);
      expect({ account: stack.account, region: stack.region }).toEqual(e.env);
      expect(artifact(e.id).environment).toMatchObject({ account: e.env.account, region: e.env.region });
    });

    it("needs no context lookups, so synthesis never needs credentials", () => {
      expect(assembly.manifest.missing ?? []).toEqual([]);
    });
  });

  describe("R8.2 termination protection", () => {
    it.each(cases)("%s has termination protection per D10", (_id, e) => {
      expect(pickStack(built, e).terminationProtection).toBe(e.terminationProtection);
      expect(artifact(e.id).terminationProtection ?? false).toBe(e.terminationProtection);
    });
  });

  describe("R8.3 stack tags", () => {
    // With @aws-cdk/core:explicitStackTags (cdk.json), only the `tags` prop produces stack-level tags, so the
    // artifact's tags prove the D13 mechanism as well as the values.
    it.each(cases)("%s carries exactly the Project, ManagedBy and Stage tags", (_id, e) => {
      expect(artifact(e.id).tags).toEqual(e.tags);
      expect(pickStack(built, e).tags.tagValues()).toEqual(e.tags);
    });
  });

  describe("R9.4 RequireRetention on every stack", () => {
    it.each(cases)("%s has one RequireRetention, read-only priority, the stage's table mode", (_id, e) => {
      const applications = Aspects.of(pickStack(built, e)).applied.filter((a) => a.aspect instanceof RequireRetention);
      expect(applications).toHaveLength(1);
      const [application] = applications;
      if (application === undefined) throw new Error(`${e.id} has no RequireRetention`);
      expect(application.priority).toBe(AspectPriority.READONLY);
      expect(probeRequireRetainedTables(application.aspect)).toBe(e.requireRetainedTables);
    });
  });

  describe("R8.4 stack contents (Property 3, per-stack resource list since S02 D26)", () => {
    // S01 checked "only AWS::CDK::Metadata". From S02 each stack kind has an exact list, so a resource appearing in
    // the wrong stack (for example a table in App, R11.5) or a billable resource nobody planned fails here.
    it.each(cases)("%s contains exactly the expected resource types", (_id, e) => {
      const resources = (artifact(e.id).template as { Resources?: Record<string, { Type: string }> }).Resources ?? {};
      expect(Object.values(resources).map((r) => r.Type).sort()).toEqual([...e.resourceTypes].sort());
    });

    const statefulCases = cases.filter(([, e]) => e.kind === "stateful");
    it.each(statefulCases)("S04 R18.4 %s holds its tables under their locked logical IDs", (_id, e) => {
      const resources = (artifact(e.id).template as { Resources?: Record<string, { Type: string }> }).Resources ?? {};
      const tableIds = Object.entries(resources)
        .filter(([, r]) => r.Type === "AWS::DynamoDB::GlobalTable")
        .map(([id]) => id);
      expect(tableIds.sort()).toEqual([...STATEFUL_TABLE_LOGICAL_IDS].sort());
    });

    it.each(statefulCases)("S07 R1.17 %s holds the user pool and SPA client under their locked IDs", (_id, e) => {
      const resources = (artifact(e.id).template as { Resources?: Record<string, { Type: string }> }).Resources ?? {};
      const idsOf = (type: string): string[] =>
        Object.entries(resources)
          .filter(([, r]) => r.Type === type)
          .map(([id]) => id);
      expect(idsOf("AWS::Cognito::UserPool")).toEqual([USER_POOL_LOGICAL_ID]);
      expect(idsOf("AWS::Cognito::UserPoolClient")).toEqual([SPA_CLIENT_LOGICAL_ID]);
    });

    it.each(statefulCases)("S07 R3.1 %s exposes exactly userPool and spaClient as `auth`", (_id, e) => {
      const stateful = built.stages[e.stage].stateful;
      expect(Object.keys(stateful.auth).sort()).toEqual(["spaClient", "userPool"]);
      const resources = (artifact(e.id).template as { Resources?: Record<string, { Type: string }> }).Resources ?? {};
      const idOf = (type: string): string | undefined =>
        Object.entries(resources).find(([, r]) => r.Type === type)?.[0];
      expect(stateful.resolve(stateful.auth.userPool.userPoolId)).toEqual({ Ref: idOf("AWS::Cognito::UserPool") });
      expect(stateful.resolve(stateful.auth.spaClient.userPoolClientId)).toEqual({
        Ref: idOf("AWS::Cognito::UserPoolClient"),
      });
    });

    // S06: the identity and its records belong to their own stage. The variant stages' identities and zones differ
    // from config.ts and from each other, so an identity or zone taken from the other stage or hard-coded fails.
    function stageConfigOf(e: ExpectedStack): StageConfig {
      const config = stageList.find((s: StageConfig) => s.stage === e.stage);
      if (config === undefined) throw new Error(`no stage ${e.stage}`);
      return config;
    }

    /** The given property of every resource of `type` in the stack's template. */
    function propertyOf(e: ExpectedStack, type: string, property: string): unknown[] {
      type Resources = Record<string, { Type: string; Properties?: Record<string, unknown> }>;
      const resources = (artifact(e.id).template as { Resources?: Resources }).Resources ?? {};
      return Object.values(resources)
        .filter((r) => r.Type === type)
        .map((r) => (r.Properties ?? {})[property]);
    }

    it.each(statefulCases)("S06 R10.1 %s's SES identity is its own stage's sesIdentity", (_id, e) => {
      expect(propertyOf(e, "AWS::SES::EmailIdentity", "EmailIdentity")).toEqual([stageConfigOf(e).sesIdentity]);
    });

    it.each(statefulCases)("S06 R10.11 %s writes every record into its own stage's hosted zone", (_id, e) => {
      expect(propertyOf(e, "AWS::Route53::RecordSet", "HostedZoneId")).toEqual(
        times(6, stageConfigOf(e).hostedZone.hostedZoneId),
      );
    });

    /** S13: the logical ID SendingDomain.test.ts pins for `SendingDomain/Identity` (S06 D36). */
    const IDENTITY_LOGICAL_ID = "SendingDomainIdentity93CB5B91";

    function userPoolOf(e: ExpectedStack): { Properties: Record<string, unknown>; DependsOn?: unknown } {
      type Resources = Record<string, { Type: string; Properties: Record<string, unknown>; DependsOn?: unknown }>;
      const resources = (artifact(e.id).template as { Resources?: Resources }).Resources ?? {};
      const pool = resources[USER_POOL_LOGICAL_ID];
      if (pool === undefined) throw new Error(`${e.id} has no ${USER_POOL_LOGICAL_ID}`);
      return pool;
    }

    it.each(statefulCases)("S13 R1.5 %s's user pool depends on its SES identity", (_id, e) => {
      const dependsOn: unknown = userPoolOf(e).DependsOn;
      expect(Array.isArray(dependsOn) ? dependsOn : [dependsOn]).toContain(IDENTITY_LOGICAL_ID);
    });

    it.each(statefulCases)("S13 R1.1 / R1.3 %s's user pool sends per its own stage's authSenderAddress", (_id, e) => {
      const config = stageConfigOf(e);
      const email = userPoolOf(e).Properties["EmailConfiguration"] as Record<string, unknown>;
      if (config.authSenderAddress === null) {
        expect(email).toEqual({ EmailSendingAccount: "COGNITO_DEFAULT" });
        return;
      }
      // The stacks have a concrete env, so CDK can write the ARN as a plain string; a Fn::Join is read only when its
      // one token is the partition, so an unresolved account or region still fails.
      const sourceArn: unknown = email["SourceArn"];
      const join = (sourceArn as { "Fn::Join"?: [string, unknown[]] } | undefined)?.["Fn::Join"];
      const joined: unknown =
        typeof sourceArn === "string" || join === undefined
          ? sourceArn
          : join[1]
            .map((part: unknown) =>
              JSON.stringify(part) === JSON.stringify({ Ref: "AWS::Partition" }) ? "aws" : part,
            )
            .join(join[0]);
      expect({ ...email, SourceArn: joined }).toEqual({
        EmailSendingAccount: "DEVELOPER",
        From: `CourtPing <${config.authSenderAddress}>`,
        SourceArn: `arn:aws:ses:eu-west-2:${config.env.account}:identity/${config.sesIdentity}`,
      });
    });

    it.each(cases)("%s has no error annotations", (_id, e) => {
      const errors = artifact(e.id).messages.filter((m) => m.level === SynthesisMessageLevel.ERROR);
      expect(errors).toEqual([]);
    });
  });

  describe("R11.5 Stateful → App references", () => {
    // Weak cross-stack references (cdk.json) pass values through stack outputs and parameters, never exports, so no
    // template may hold Fn::ImportValue. Passes trivially until task 11 makes AppStack reference the table.
    it.each(cases)("%s has no Fn::ImportValue", (_id, e) => {
      expect(JSON.stringify(artifact(e.id).template)).not.toContain("Fn::ImportValue");
    });

    // AppStack depends on its own stage's StatefulStack and (from S09) its own EdgeStack, and nothing else; nothing
    // depends the other way, which would be a cycle (INFRASTRUCTURE.md §2).
    it.each(cases)("%s has exactly the expected stack dependencies", (_id, e) => {
      expect(pickStack(built, e).dependencies.map((s: Stack) => s.stackName).sort()).toEqual([...e.dependsOn].sort());
    });
  });

  /** The environment variables of the App stack's one function whose POWERTOOLS_SERVICE_NAME is Notifier. */
  function notifierVariables(e: ExpectedStack): Record<string, unknown> {
    type Resources = Record<string, { Type: string; Properties?: Record<string, unknown> }>;
    const resources = (artifact(e.id).template as { Resources?: Resources }).Resources ?? {};
    const notifiers = Object.values(resources)
      .filter((r) => r.Type === "AWS::Lambda::Function")
      .map((r) => ((r.Properties?.["Environment"] as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {}))
      .filter((variables) => variables["POWERTOOLS_SERVICE_NAME"] === "Notifier");
    expect(notifiers).toHaveLength(1);
    return notifiers[0] as Record<string, unknown>;
  }

  describe("S13 R6.1 / R6.2 the Notifier's ALLOWED_RECIPIENTS", () => {
    const appCases = cases.filter(([, e]) => e.kind === "app");

    it.each(appCases)("%s's Notifier has ALLOWED_RECIPIENTS exactly when its stage has an allow-list", (_id, e) => {
      const expectedValue: string | null | undefined = NOTIFIER_ALLOWED_RECIPIENTS[label]?.[e.stage];
      if (expectedValue === undefined) throw new Error(`no ALLOWED_RECIPIENTS oracle for ${label} ${e.stage}`);
      const variables = notifierVariables(e);
      if (expectedValue === null) {
        expect(variables).not.toHaveProperty("ALLOWED_RECIPIENTS");
      } else {
        expect(variables["ALLOWED_RECIPIENTS"]).toBe(expectedValue);
      }
    });

    // The oracle agrees with each stage's config: the list joined with "," or, for null, no variable.
    it.each(appCases)("%s's value is its own stage's allowedRecipients joined with \",\"", (_id, e) => {
      const config = stageList.find((s: StageConfig) => s.stage === e.stage);
      expect(NOTIFIER_ALLOWED_RECIPIENTS[label]?.[e.stage]).toBe(config?.allowedRecipients?.join(",") ?? null);
    });
  });

  describe("S13 R7.1 the Notifier's SITE_URL", () => {
    const appCases = cases.filter(([, e]) => e.kind === "app");

    it.each(appCases)("%s's Notifier has SITE_URL set to its stage's site URL", (_id, e) => {
      const expectedValue: string | undefined = NOTIFIER_SITE_URL[label]?.[e.stage];
      if (expectedValue === undefined) throw new Error(`no SITE_URL oracle for ${label} ${e.stage}`);
      expect(notifierVariables(e)["SITE_URL"]).toBe(expectedValue);
    });

    // The oracle agrees with each stage's config: https:// and the siteDomain, with no trailing slash.
    it.each(appCases)("%s's value is https:// and its own stage's siteDomain", (_id, e) => {
      const config = stageList.find((s: StageConfig) => s.stage === e.stage);
      expect(NOTIFIER_SITE_URL[label]?.[e.stage]).toBe(`https://${config?.siteDomain ?? ""}`);
    });
  });

  // S13 D17 amends S06 R10.14: once SES is out of the sandbox it no longer checks the recipient's identity, so dev's
  // grant drops the recipient ARN and names only the identity and the configuration set, as prod's already does.
  describe("S13 R9.5 the Notifier's ses:SendEmail grant", () => {
    type Resource = { Type: string; Properties?: Record<string, unknown> };
    type Statement = Record<string, unknown>;
    const appCases = cases.filter(([, e]) => e.kind === "app");

    function appResources(e: ExpectedStack): Record<string, Resource> {
      return (artifact(e.id).template as { Resources?: Record<string, Resource> }).Resources ?? {};
    }

    /**
     * Fn::Join joined, `{ Ref: X }` as `<Ref X>` and `{ Ref: AWS::Partition }` as `aws` (eu-west-2's partition), as
     * in EmailSending.test.ts, so an ARN compares however CDK splits it.
     */
    function flattenArn(value: unknown): string {
      if (typeof value === "string") return value;
      const v = (value ?? {}) as Record<string, unknown>;
      const join = v["Fn::Join"] as [string, unknown[]] | undefined;
      if (join !== undefined) return join[1].map(flattenArn).join(join[0]);
      if (v["Ref"] === "AWS::Partition") return "aws";
      if (typeof v["Ref"] === "string") return `<Ref ${v["Ref"]}>`;
      throw new Error(`can't flatten ${JSON.stringify(value)}`);
    }

    /** Every statement with ses:SendEmail in the policies attached to the Notifier function's role. */
    function notifierSendStatements(e: ExpectedStack): Statement[] {
      const resources = appResources(e);
      const notifiers = Object.values(resources).filter(
        (r) =>
          r.Type === "AWS::Lambda::Function" &&
          ((r.Properties?.["Environment"] as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {})[
          "POWERTOOLS_SERVICE_NAME"
          ] === "Notifier",
      );
      expect(notifiers).toHaveLength(1);
      const role = (notifiers[0]?.Properties?.["Role"] as { "Fn::GetAtt"?: [string, string] } | undefined)?.[
        "Fn::GetAtt"
      ];
      if (role === undefined) throw new Error(`${e.id}'s Notifier has no Fn::GetAtt role`);
      const roleRef = JSON.stringify({ Ref: role[0] });
      return Object.values(resources)
        .filter(
          (r) =>
            r.Type === "AWS::IAM::Policy" &&
            ((r.Properties?.["Roles"] as unknown[] | undefined) ?? []).some((x) => JSON.stringify(x) === roleRef),
        )
        .flatMap((r) => (r.Properties?.["PolicyDocument"] as { Statement: Statement[] }).Statement)
        .filter((s) => {
          const action: unknown = s["Action"];
          return Array.isArray(action) ? action.includes("ses:SendEmail") : action === "ses:SendEmail";
        });
    }

    function configurationSetIdOf(e: ExpectedStack): string {
      const ids = Object.entries(appResources(e))
        .filter(([, r]) => r.Type === "AWS::SES::ConfigurationSet")
        .map(([id]) => id);
      expect(ids).toHaveLength(1);
      return ids[0] as string;
    }

    it.each(appCases)("%s's Notifier has one send statement naming the identity, the set and its oracle's recipients", (_id, e) => {
      const recipients: readonly string[] | undefined = NOTIFIER_SEND_RECIPIENTS[label]?.[e.stage];
      if (recipients === undefined) throw new Error(`no send-recipient oracle for ${label} ${e.stage}`);
      const config = stageList.find((s: StageConfig) => s.stage === e.stage);
      if (config === undefined) throw new Error(`no stage ${e.stage}`);
      const { account, region } = e.env;
      const statements = notifierSendStatements(e);
      expect(statements).toHaveLength(1);
      const { Resource, ...rest } = statements[0] as Statement;
      // Everything but Resource is S06 R10.4's statement, unchanged by S13.
      expect(rest).toEqual({
        Action: "ses:SendEmail",
        Effect: "Allow",
        Condition: { StringEquals: { "ses:FromAddress": config.senderAddress } },
      });
      // Sorted, because CDK reorders a statement's resources when it renders the policy.
      const arns = (Array.isArray(Resource) ? Resource : [Resource]).map(flattenArn).sort();
      expect(arns).toEqual(
        [
          `arn:aws:ses:${region}:${account}:identity/${config.sesIdentity}`,
          `arn:aws:ses:${region}:${account}:configuration-set/<Ref ${configurationSetIdOf(e)}>`,
          ...recipients.map((r: string) => `arn:aws:ses:${region}:${account}:identity/${r}`),
        ].sort(),
      );
      // Said separately so a failure names the problem: an address identity is a sandbox recipient's ARN.
      expect(arns.filter((a: string) => /:identity\/[^/]*@/.test(a))).toEqual(
        recipients.map((r: string) => `arn:aws:ses:${region}:${account}:identity/${r}`).sort(),
      );
    });

    // The oracle agrees with each stage's config: the grant follows sandboxRecipients.
    it.each(appCases)("%s's oracle is its own stage's sandboxRecipients", (_id, e) => {
      const config = stageList.find((s: StageConfig) => s.stage === e.stage);
      expect(NOTIFIER_SEND_RECIPIENTS[label]?.[e.stage]).toEqual(config?.sandboxRecipients);
    });
  });

  describe("S13 R8.1–R8.3 / R3.6 TennisAccount holds the budget", () => {
    // The budget's own properties are in CostGuardrails.test.ts; these check it reaches TennisAccount, alone, under
    // its locked ID, with the address given to buildApp. R8.4's resource-type case above lists the same contents.
    type Resources = Record<string, { Type: string; Properties?: Record<string, unknown> }>;

    function accountResources(): Resources {
      return (artifact("TennisAccount").template as { Resources?: Resources }).Resources ?? {};
    }

    it("R8.3 TennisAccount's budget is still under its locked logical ID, and is the only budget", () => {
      const budgets = Object.entries(accountResources()).filter(([, r]) => r.Type === "AWS::Budgets::Budget");
      expect(budgets.map(([id]) => id)).toEqual([BUDGET_LOGICAL_ID]);
    });

    it("S16 R8.1 the support, forwarding and forward-to addresses passed to buildApp reach the rule and the Forwarder", () => {
      const options = SUPPORT_OPTIONS[label];
      if (options === undefined) throw new Error(`no support options for ${label}`);
      const all = Object.values(accountResources());
      const rules = all.filter((r) => r.Type === "AWS::SES::ReceiptRule");
      expect(rules).toHaveLength(1);
      expect((rules[0]?.Properties?.["Rule"] as { Recipients?: unknown }).Recipients).toEqual([options.supportAddress]);
      const forwarders = all.filter(
        (r) =>
          r.Type === "AWS::Lambda::Function" &&
          "INBOUND_BUCKET" in ((r.Properties?.["Environment"] as { Variables?: object } | undefined)?.Variables ?? {}),
      );
      expect(forwarders).toHaveLength(1);
      const variables = (forwarders[0]?.Properties?.["Environment"] as { Variables: Record<string, unknown> }).Variables;
      expect(variables["FORWARD_TO"]).toBe(options.supportForwardTo);
      expect(variables["FORWARDING_ADDRESS"]).toBe(options.forwardingAddress);
    });
    it("R8.2 / R3.6 every budget notification emails only the budgetAlertEmail passed to buildApp", () => {
      const expectedAddress: string | undefined = BUDGET_SUBSCRIBER[label];
      if (expectedAddress === undefined) throw new Error(`no budget subscriber oracle for ${label}`);
      const budgets = Object.values(accountResources()).filter((r) => r.Type === "AWS::Budgets::Budget");
      expect(budgets).toHaveLength(1);
      const notifications = ((budgets[0]?.Properties ?? {})["NotificationsWithSubscribers"] ?? []) as Array<{
        Subscribers?: Array<{ SubscriptionType?: unknown; Address?: unknown }>;
      }>;
      expect(notifications).toHaveLength(3);
      for (const n of notifications) {
        expect(n.Subscribers).toEqual([{ SubscriptionType: "EMAIL", Address: expectedAddress }]);
      }
    });

    // The oracle agrees with what this stage set passes to buildApp.
    it("R3.6 the oracle is the address this stage set passes to buildApp", () => {
      expect(BUDGET_SUBSCRIBER[label]).toBe(budgetAlertEmail);
    });
  });

  describe("S08 the failure-queue alarm in the app", () => {
    type Resources = Record<string, { Type: string }>;
    const resourcesOf = (id: string): Resources => (artifact(id).template as { Resources?: Resources }).Resources ?? {};
    const alarmCount = (id: string): number =>
      Object.values(resourcesOf(id)).filter((r) => r.Type === "AWS::CloudWatch::Alarm").length;

    // Guards the oracle: the alarm exists in exactly the stages whose config turns alarms on.
    it.each(expected.filter((e: ExpectedStack) => e.kind === "app"))(
      "S08 R3.2 $id has one AWS::CloudWatch::Alarm exactly when its stage has alarms on",
      (e: ExpectedStack) => {
        const config = stageList.find((s: StageConfig) => s.stage === e.stage);
        expect(alarmCount(e.id)).toBe(config?.alarms === true ? 1 : 0);
      },
    );

    it("S08 R3.2 with the real config, TennisProd-App has exactly one alarm and TennisDev-App none", () => {
      if (label !== "config.ts stages") return;
      expect(alarmCount("TennisProd-App")).toBe(1);
      expect(alarmCount("TennisDev-App")).toBe(0);
    });

    it("S08 R4.2 the alarm is MonitoringFailureQueueAlarm<hash>, and the ops topic keeps its S06 logical ID", () => {
      const withAlarms = expected.filter(
        (e: ExpectedStack) => e.kind === "app" && stageList.find((s: StageConfig) => s.stage === e.stage)?.alarms === true,
      );
      expect(withAlarms).toHaveLength(1);
      for (const e of withAlarms) {
        const ids = Object.keys(resourcesOf(e.id));
        const alarmIds = ids.filter((id: string) => resourcesOf(e.id)[id]?.Type === "AWS::CloudWatch::Alarm");
        expect(alarmIds).toHaveLength(1);
        expect(alarmIds[0]).toMatch(/^MonitoringFailureQueueAlarm[0-9A-F]{8}$/);
        expect(ids.filter((id: string) => /^MonitoringOpsTopic[0-9A-F]{8}$/.test(id))).toHaveLength(1);
      }
    });

    it.each(expected.filter((e: ExpectedStack) => e.kind !== "app"))(
      "S08 R4.6 $id has no new resource type",
      (e: ExpectedStack) => {
        const types = Object.values(resourcesOf(e.id)).map((r) => r.Type);
        expect(types).not.toContain("AWS::CloudWatch::Alarm");
        expect(types.sort()).toEqual([...RESOURCE_TYPES[e.kind]].sort());
      },
    );
  });
  describe("S07 R3.2 PreferencesApi reads its own stage's Stateful outputs", () => {
    // Each value is resolved through the Stateful template's outputs, and every weak reference must name the App
    // stack's own Stateful stack, so a pool, client or table taken from the other stage fails.
    type TemplateJson = { Resources?: Record<string, { Type: string; Properties: Record<string, unknown> }> };
    const appCases = cases.filter(([, e]) => e.kind === "app");

    function resolveOwn(value: unknown, e: ExpectedStack): unknown {
      const statefulId = `${PREFIX[e.stage]}-Stateful`;
      const outputs =
        (artifact(statefulId).template as { Outputs?: Record<string, { Value: unknown }> }).Outputs ?? {};
      const resolve = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(resolve);
        if (v === null || typeof v !== "object") return v;
        const ref = (v as Record<string, unknown>)["Fn::GetStackOutput"] as
          | { StackName?: unknown; OutputName?: unknown }
          | undefined;
        if (ref !== undefined) {
          expect(ref.StackName).toBe(statefulId);
          const output = outputs[String(ref.OutputName)];
          if (output === undefined) throw new Error(`${statefulId} has no output ${String(ref.OutputName)}`);
          return output.Value;
        }
        return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, resolve(x)]));
      };
      return resolve(value);
    }

    /** Fn::Join joined, `{ Ref: X }` as `<Ref X>`, so the issuer compares however CDK splits it. */
    function flatten(value: unknown): string {
      if (typeof value === "string") return value;
      const v = (value ?? {}) as Record<string, unknown>;
      const join = v["Fn::Join"] as [string, unknown[]] | undefined;
      if (join !== undefined) return join[1].map(flatten).join(join[0]);
      if (typeof v["Ref"] === "string") return `<Ref ${v["Ref"]}>`;
      throw new Error(`can't flatten ${JSON.stringify(value)}`);
    }

    function resourcesOf(e: ExpectedStack, type: string): Array<Record<string, unknown>> {
      const resources = (artifact(e.id).template as TemplateJson).Resources ?? {};
      return Object.values(resources)
        .filter((r) => r.Type === type)
        .map((r) => r.Properties);
    }

    it.each(appCases)("%s's authorizer has its own stage's user pool as issuer and SPA client as audience", (_id, e) => {
      const authorizers = resourcesOf(e, "AWS::ApiGatewayV2::Authorizer");
      expect(authorizers).toHaveLength(1);
      const jwt = resolveOwn((authorizers[0] as Record<string, unknown>)["JwtConfiguration"], e) as {
        Issuer?: unknown;
        Audience?: unknown;
      };
      expect(flatten(jwt.Issuer)).toBe(`https://cognito-idp.${e.env.region}.amazonaws.com/<Ref ${USER_POOL_LOGICAL_ID}>`);
      expect(jwt.Audience).toEqual([{ Ref: SPA_CLIENT_LOGICAL_ID }]);
    });

    it.each(appCases)("%s's API functions name their own stage's UserPreferences and NotificationHistory tables", (_id, e) => {
      const expected: ReadonlyArray<readonly [string, string, string]> = [
        ["GetPreferences", "USER_PREFERENCES_TABLE", "DataTablesUserPreferencesE5A02176"],
        ["PutPreferences", "USER_PREFERENCES_TABLE", "DataTablesUserPreferencesE5A02176"],
        ["ListNotifications", "NOTIFICATION_HISTORY_TABLE", "DataTablesNotificationHistory5A18C1D8"],
      ];
      const functions = resourcesOf(e, "AWS::Lambda::Function");
      for (const [service, variable, tableId] of expected) {
        const found = functions.filter(
          (p) =>
            ((p["Environment"] as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {})[
            "POWERTOOLS_SERVICE_NAME"
            ] === service,
        );
        expect(found).toHaveLength(1);
        const variables = (found[0] as { Environment: { Variables: Record<string, unknown> } }).Environment.Variables;
        expect(resolveOwn(variables[variable], e)).toEqual({ Ref: tableId });
      }
    });
  });

  describe("S09 Edge stacks and WebHosting in the app", () => {
    // Expected names come from the stage list under test. The variant stages' zones and site names differ from
    // config.ts and from each other, and their www flags are the opposite of config.ts, so a site name, zone or
    // redirect flag hard-coded in lib/ (or taken from the other stage) fails here (R1.7).
    type Resource = { Type: string; Properties?: Record<string, unknown> };
    type TemplateJson = { Resources?: Record<string, Resource>; Outputs?: Record<string, { Value: unknown }> };
    interface StackOutputRef {
      readonly StackName?: unknown;
      readonly Region?: unknown;
      readonly OutputName?: unknown;
    }
    const CERTIFICATE = "AWS::CertificateManager::Certificate";
    const WEB_ACL = "AWS::WAFv2::WebACL";
    const edgeCases = cases.filter(([, e]) => e.kind === "edge");
    const appCases = cases.filter(([, e]) => e.kind === "app");

    function templateOf(id: string): TemplateJson {
      return artifact(id).template as TemplateJson;
    }

    function configOf(e: ExpectedStack): StageConfig {
      const config = stageList.find((s: StageConfig) => s.stage === e.stage);
      if (config === undefined) throw new Error(`no stage ${e.stage}`);
      return config;
    }

    function edgeIdOf(e: ExpectedStack): string {
      return `${PREFIX[e.stage]}-Edge`;
    }

    /** The one resource of `type` in stack `id`, with its logical ID; throws if there isn't exactly one. */
    function onlyOfType(id: string, type: string): [string, Resource] {
      const found = Object.entries(templateOf(id).Resources ?? {}).filter(([, r]) => r.Type === type);
      if (found.length !== 1) throw new Error(`expected one ${type} in ${id}, found ${found.length}`);
      return found[0] as [string, Resource];
    }

    /** Every Fn::GetStackOutput argument anywhere in `value`. */
    function stackOutputRefs(value: unknown): StackOutputRef[] {
      if (Array.isArray(value)) return value.flatMap(stackOutputRefs);
      if (value === null || typeof value !== "object") return [];
      const v = value as Record<string, unknown>;
      const own = "Fn::GetStackOutput" in v ? [v["Fn::GetStackOutput"] as StackOutputRef] : [];
      return [...own, ...Object.values(v).flatMap(stackOutputRefs)];
    }

    /** `value` with a Fn::GetStackOutput on the stage's own Edge stack replaced by that output's value. */
    function resolveEdge(value: unknown, e: ExpectedStack): unknown {
      const ref = ((value ?? {}) as Record<string, unknown>)["Fn::GetStackOutput"] as StackOutputRef | undefined;
      if (ref === undefined) return value;
      expect(ref.StackName).toBe(edgeIdOf(e));
      const output = (templateOf(edgeIdOf(e)).Outputs ?? {})[String(ref.OutputName)];
      if (output === undefined) throw new Error(`${edgeIdOf(e)} has no output ${String(ref.OutputName)}`);
      return output.Value;
    }

    /** The stage's Site_Names: the site domain, and www.<site domain> when the stage redirects it. */
    function siteNames(config: StageConfig): string[] {
      return config.siteWwwRedirect ? [config.siteDomain, `www.${config.siteDomain}`] : [config.siteDomain];
    }

    it.each(edgeCases)("S09 R2.1 / R2.2 %s is in us-east-1 in its stage's account, holds SiteEdge, and has its stage's tags, protection and RequireRetention mode", (_id, e) => {
      const config = configOf(e);
      const edge = built.stages[e.stage].edge;
      expect(edge.stackName).toBe(e.id);
      expect({ account: edge.account, region: edge.region }).toEqual({ account: config.env.account, region: US_EAST_1 });
      expect(artifact(e.id).environment).toMatchObject({ account: config.env.account, region: US_EAST_1 });
      expect(edge.node.tryFindChild("SiteEdge")).toBeInstanceOf(SiteEdge);
      expect(artifact(e.id).terminationProtection ?? false).toBe(config.retainData);
      expect(artifact(e.id).tags).toEqual(stageTags(config.stage));
      const applications = Aspects.of(edge).applied.filter((a) => a.aspect instanceof RequireRetention);
      expect(applications).toHaveLength(1);
      const [application] = applications;
      if (application === undefined) throw new Error(`${e.id} has no RequireRetention`);
      expect(application.priority).toBe(AspectPriority.READONLY);
      expect(probeRequireRetainedTables(application.aspect)).toBe(config.retainData);
    });

    it.each(appCases)("S09 R2.4 %s's every Fn::GetStackOutput names its own stage's Stateful or Edge stack, and each Edge one has Region us-east-1", (_id, e) => {
      const statefulId = `${PREFIX[e.stage]}-Stateful`;
      const refs = stackOutputRefs(templateOf(e.id));
      expect([...new Set(refs.map((r: StackOutputRef) => r.StackName))].sort()).toEqual([edgeIdOf(e), statefulId].sort());
      for (const ref of refs) {
        expect(ref.Region).toBe(ref.StackName === edgeIdOf(e) ? US_EAST_1 : e.env.region);
        expect(Object.keys(templateOf(String(ref.StackName)).Outputs ?? {})).toContain(ref.OutputName);
      }
    });

    it.each(appCases)("S09 R2.4 %s's distribution and FreePlan read its own Edge stack's certificate and web ACL", (_id, e) => {
      const [certificateId] = onlyOfType(edgeIdOf(e), CERTIFICATE);
      const [webAclId] = onlyOfType(edgeIdOf(e), WEB_ACL);
      const [, distribution] = onlyOfType(e.id, "AWS::CloudFront::Distribution");
      const distributionConfig = (distribution.Properties ?? {})["DistributionConfig"] as Record<string, unknown>;
      const viewerCertificate = distributionConfig["ViewerCertificate"] as Record<string, unknown>;
      expect(resolveEdge(viewerCertificate["AcmCertificateArn"], e)).toEqual({ Ref: certificateId });
      expect(resolveEdge(distributionConfig["WebACLId"], e)).toEqual({ "Fn::GetAtt": [webAclId, "Arn"] });
      const [, plan] = onlyOfType(e.id, "AWS::PricingPlanManager::Subscription");
      const resourceArns = (plan.Properties ?? {})["ResourceArns"] as unknown[];
      expect(resourceArns.map((v: unknown) => resolveEdge(v, e))).toContainEqual({ "Fn::GetAtt": [webAclId, "Arn"] });
    });

    it.each(cases)("S09 R2.5 / R8.2 %s holds no cross-region export, SSM parameter, Fn::ImportValue or hosted zone", (_id, e) => {
      const template = templateOf(e.id);
      const forbidden = Object.values(template.Resources ?? {})
        .map((r: Resource) => r.Type)
        .filter(
          (t: string) =>
            t.startsWith("Custom::CrossRegionExport") || t === "AWS::SSM::Parameter" || t === "AWS::Route53::HostedZone",
        );
      expect(forbidden).toEqual([]);
      const text = JSON.stringify(template);
      expect(text).not.toContain("Fn::ImportValue");
      expect(text).not.toContain("CrossRegionExport");
    });

    it.each(edgeCases)("S09 R1.7 / R3.1 %s's certificate names its own stage's site names, validated in its own zone", (_id, e) => {
      const config = configOf(e);
      const [, certificate] = onlyOfType(e.id, CERTIFICATE);
      const props = certificate.Properties ?? {};
      expect(props["DomainName"]).toBe(config.siteDomain);
      expect(props["SubjectAlternativeNames"]).toEqual(config.siteWwwRedirect ? [`www.${config.siteDomain}`] : undefined);
      const options = (props["DomainValidationOptions"] ?? []) as Array<Record<string, unknown>>;
      expect(options.map((o) => `${String(o["DomainName"])} ${String(o["HostedZoneId"])}`).sort()).toEqual(
        siteNames(config)
          .map((name: string) => `${name} ${config.hostedZone.hostedZoneId}`)
          .sort(),
      );
    });

    it.each(appCases)("S09 R1.7 / R8.1 %s's distribution aliases and records are its own stage's site names, in its own zone", (_id, e) => {
      const config = configOf(e);
      const [, distribution] = onlyOfType(e.id, "AWS::CloudFront::Distribution");
      const distributionConfig = (distribution.Properties ?? {})["DistributionConfig"] as Record<string, unknown>;
      expect([...(distributionConfig["Aliases"] as string[])].sort()).toEqual(siteNames(config).sort());
      const records = Object.values(templateOf(e.id).Resources ?? {})
        .filter((r: Resource) => r.Type === "AWS::Route53::RecordSet")
        .map((r: Resource) => r.Properties ?? {});
      expect(records.map((r) => `${String(r["Name"])} ${String(r["Type"])}`).sort()).toEqual(
        siteNames(config)
          .flatMap((name: string) => [`${name}. A`, `${name}. AAAA`])
          .sort(),
      );
      for (const r of records) expect(r["HostedZoneId"]).toBe(config.hostedZone.hostedZoneId);
    });
  });

  describe("S10 R26.1 each App stack deploys the built app from frontend/dist (D22)", () => {
    type Resource = { Type: string; Properties?: Record<string, unknown> };
    const appCases = cases.filter(([, e]) => e.kind === "app");

    /** The stack's two BucketDeployments: assets/ is the one with that key prefix, the entry one has none. */
    function deployments(id: string): { assets: Resource; entry: Resource } {
      const all = Object.values((artifact(id).template as { Resources?: Record<string, Resource> }).Resources ?? {})
        .filter((r: Resource) => r.Type === "Custom::CDKBucketDeployment");
      const assets = all.filter((r: Resource) => r.Properties?.["DestinationBucketKeyPrefix"] === "assets/");
      const entry = all.filter((r: Resource) => r.Properties?.["DestinationBucketKeyPrefix"] === undefined);
      if (all.length !== 2 || assets[0] === undefined || entry[0] === undefined) {
        throw new Error(`expected an assets and an entry deployment in ${id}`);
      }
      return { assets: assets[0], entry: entry[0] };
    }

    /** The files a deployment uploads, base64 by relative path, from the staged `asset.<hash>` directories. */
    function deployedFiles(deployment: Resource): Record<string, string> {
      const files: Record<string, string> = {};
      for (const key of (deployment.Properties?.["SourceObjectKeys"] ?? []) as string[]) {
        const dir = path.join(assembly.directory, `asset.${key.replace(/\.zip$/, "")}`);
        for (const rel of filesUnder(dir)) files[rel] = readFileSync(path.join(dir, rel)).toString("base64");
      }
      return files;
    }

    it.each(appCases)("%s's AssetsDeployment uploads exactly frontend/dist/assets/", (_id, e) => {
      const assetsDir = path.join(FRONTEND_DIST, "assets");
      const expectedFiles = Object.fromEntries(
        filesUnder(assetsDir).map((rel: string) => [rel, readFileSync(path.join(assetsDir, rel)).toString("base64")]),
      );
      expect(Object.keys(expectedFiles)).not.toEqual([]);
      expect(deployedFiles(deployments(e.id).assets)).toEqual(expectedFiles);
    });

    it.each(appCases)("%s's index.html is frontend/dist/index.html with the stage's CSP in place of the placeholder", (_id, e) => {
      const template = readFileSync(path.join(FRONTEND_DIST, "index.html"), "utf8");
      const [before, after] = template.split(CSP_PLACEHOLDER);
      if (before === undefined || after === undefined) throw new Error("frontend/dist/index.html has no placeholder");
      const encoded = deployedFiles(deployments(e.id).entry)["index.html"] ?? "";
      const deployed = Buffer.from(encoded, "base64").toString("utf8");
      expect(deployed.startsWith(before)).toBe(true);
      expect(deployed.endsWith(after)).toBe(true);
      const policy = deployed.slice(before.length, deployed.length - after.length);
      // The API origin is a deploy-time token, which BucketDeployment writes as markers; the rest is the S09 policy.
      const apiOrigin = /connect-src 'self' (\S+) /.exec(policy)?.[1] ?? "";
      expect(apiOrigin).toMatch(/<<marker:0xbaba:\d+>>/);
      expect(policy).toBe(contentSecurityPolicy({ apiOrigin, region: e.env.region }));
      expect(deployed).not.toContain(CSP_PLACEHOLDER);
    });
  });
});

describe("S10 R26.3 renderIndexHtml renders both built HTML files", () => {
  const policy = contentSecurityPolicy({
    apiOrigin: "https://abc123.execute-api.eu-west-2.amazonaws.com",
    region: "eu-west-2",
  });

  it.each(["index.html", "app.html"])(
    "frontend/dist/%s gets the policy as the CSP <meta> right after <meta charset>, and no placeholder",
    (file: string) => {
      const html = renderIndexHtml(readFileSync(path.join(FRONTEND_DIST, file), "utf8"), policy);
      expect(html).not.toContain(CSP_PLACEHOLDER);
      const csp = /<meta charset="utf-8" \/>\s*<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/i;
      expect(csp.exec(html)?.[1]).toBe(policy);
      expect(html.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    },
  );
});

describe("S10 R26.5 builtSiteDirectory", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "built-site-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("throws R5.5's message, naming the missing index.html, when the directory has none", () => {
    expect(() => builtSiteDirectory(dir)).toThrow("Run npm run build -w frontend first");
    expect(() => builtSiteDirectory(dir)).toThrow(path.join(dir, "index.html"));
  });

  it("returns the directory when it holds index.html", () => {
    writeFileSync(path.join(dir, "index.html"), "<!doctype html>");
    expect(builtSiteDirectory(dir)).toBe(dir);
  });
});

describe("stackPrefix", () => {
  it.each([
    ["prod", "TennisProd"],
    ["dev", "TennisDev"],
  ] as const)("%s → %s", (stage: StageName, prefix: string) => {
    expect(stackPrefix(stage)).toBe(prefix);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R7.3 source scan. R7.3 restricts imports of the stage list (Stage_Config), so lib/ may still use `import type` for
// StageConfig and StageName, which the stack props in the design need. Any value import, re-export, require() or
// dynamic import() of config.ts outside bin/app.ts fails. The scan parses each file with the TypeScript compiler, so
// comments and strings don't count.
// ---------------------------------------------------------------------------------------------------------------

const WORKSPACE_ROOT: string = path.resolve(__dirname, "..");
const CONFIG_MODULE: string = path.join(WORKSPACE_ROOT, "lib", "config");
const BIN_APP: string = path.join(WORKSPACE_ROOT, "bin", "app.ts");

interface ConfigImport {
  readonly line: number;
  readonly typeOnly: boolean;
}

function tsFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile() && d.name.endsWith(".ts"))
    .map((d) => path.join(d.parentPath, d.name))
    .sort();
}

function resolvesToConfig(fromFile: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return false;
  const resolved = path.resolve(path.dirname(fromFile), specifier).replace(/\.(js|ts)$/, "");
  return resolved === CONFIG_MODULE;
}

function configImports(fileName: string, text: string): ConfigImport[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
  const found: ConfigImport[] = [];
  const record = (node: ts.Node, typeOnly: boolean): void => {
    found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, typeOnly });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (resolvesToConfig(fileName, node.moduleSpecifier.text)) {
        const clause = node.importClause;
        const allNamedTypeOnly =
          clause !== undefined &&
          clause.name === undefined &&
          clause.namedBindings !== undefined &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((el) => el.isTypeOnly);
        record(node, clause !== undefined && (clause.isTypeOnly || allNamedTypeOnly));
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (resolvesToConfig(fileName, node.moduleSpecifier.text)) {
        const clause = node.exportClause;
        const allNamedTypeOnly =
          clause !== undefined &&
          ts.isNamedExports(clause) &&
          clause.elements.length > 0 &&
          clause.elements.every((el) => el.isTypeOnly);
        record(node, node.isTypeOnly || allNamedTypeOnly);
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      if (resolvesToConfig(fileName, node.moduleReference.expression.text)) record(node, node.isTypeOnly);
    } else if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const [arg] = node.arguments;
      if ((isRequire || isDynamicImport) && arg !== undefined && ts.isStringLiteralLike(arg)) {
        if (resolvesToConfig(fileName, arg.text)) record(node, false);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function processEnvLines(fileName: string, text: string): number[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
  const lines: number[] = [];
  const isProcess = (e: ts.Expression): boolean =>
    (ts.isIdentifier(e) && e.text === "process") || (ts.isPropertyAccessExpression(e) && e.name.text === "process");
  const visit = (node: ts.Node): void => {
    const hit =
      (ts.isPropertyAccessExpression(node) && node.name.text === "env" && isProcess(node.expression)) ||
      (ts.isElementAccessExpression(node) &&
        isProcess(node.expression) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === "env");
    if (hit) lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

describe("R7.3 source scan helpers recognise what they must", () => {
  const libFile = path.join(WORKSPACE_ROOT, "lib", "stacks", "Example.ts");

  it.each([
    ['import { stages } from "../config";', [{ line: 1, typeOnly: false }]],
    ['import * as config from "../config.js";', [{ line: 1, typeOnly: false }]],
    ['import "../config";', [{ line: 1, typeOnly: false }]],
    ['import { type StageConfig, stages } from "../config";', [{ line: 1, typeOnly: false }]],
    ['export { stages } from "../config";', [{ line: 1, typeOnly: false }]],
    ['const c = require("../config");', [{ line: 1, typeOnly: false }]],
    ['void import("../config");', [{ line: 1, typeOnly: false }]],
    ['import type { StageConfig } from "../config";', [{ line: 1, typeOnly: true }]],
    ['import { type StageConfig, type StageName } from "../config";', [{ line: 1, typeOnly: true }]],
    ['import { stages } from "./config";', []],
    ['// import { stages } from "../config";', []],
  ] as const)("%s", (text: string, imports: readonly ConfigImport[]) => {
    expect(configImports(libFile, text)).toEqual(imports);
  });

  it.each([
    ["const a = process.env.X;", [1]],
    ['const a = process["env"];', [1]],
    ["const a = globalThis.process.env;", [1]],
    ["// process.env.X\nconst s = 'process.env';", []],
    ["const cwd = process.cwd();", []],
  ] as const)("%s", (text: string, lines: readonly number[]) => {
    expect(processEnvLines(libFile, text)).toEqual(lines);
  });
});

describe("R7.3 only bin/app.ts imports the stage config; lib/ never reads process.env", () => {
  const libFiles: string[] = tsFilesUnder(path.join(WORKSPACE_ROOT, "lib"));
  const binFiles: string[] = tsFilesUnder(path.join(WORKSPACE_ROOT, "bin"));

  it("scans the files buildApp and the stacks live in", () => {
    const relative = libFiles.map((f: string) => path.relative(WORKSPACE_ROOT, f));
    expect(relative).toEqual(
      expect.arrayContaining([
        "lib/app.ts",
        "lib/config.ts",
        "lib/stacks/StatefulStack.ts",
        "lib/stacks/AppStack.ts",
        "lib/stacks/AccountStack.ts",
      ]),
    );
    expect(binFiles).toContain(BIN_APP);
  });

  it("bin/app.ts imports the stage list from config.ts", () => {
    const imports = configImports(BIN_APP, readFileSync(BIN_APP, "utf8"));
    expect(imports.some((i: ConfigImport) => !i.typeOnly)).toBe(true);
  });

  it("no other file under bin/ or lib/ has a value import of config.ts", () => {
    const offenders = [...libFiles, ...binFiles]
      .filter((f: string) => f !== BIN_APP)
      .flatMap((f: string) =>
        configImports(f, readFileSync(f, "utf8"))
          .filter((i: ConfigImport) => !i.typeOnly)
          .map((i: ConfigImport) => `${path.relative(WORKSPACE_ROOT, f)}:${i.line}`),
      );
    expect(offenders).toEqual([]);
  });

  // S13 R3.6: the budget address reaches lib/ only as buildApp's argument, so config.ts keeps one reader.
  it("S13 R3.6 bin/app.ts imports BUDGET_ALERT_EMAIL and passes it to buildApp as budgetAlertEmail", () => {
    const source = ts.createSourceFile(BIN_APP, readFileSync(BIN_APP, "utf8"), ts.ScriptTarget.ES2022, true);
    const importedNames: string[] = [];
    const budgetArguments: string[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        resolvesToConfig(BIN_APP, node.moduleSpecifier.text) &&
        node.importClause?.namedBindings !== undefined &&
        ts.isNamedImports(node.importClause.namedBindings)
      ) {
        for (const el of node.importClause.namedBindings.elements) {
          if (!el.isTypeOnly && !node.importClause.isTypeOnly) importedNames.push(el.name.text);
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "buildApp") {
        const third = node.arguments[2];
        if (third !== undefined && ts.isObjectLiteralExpression(third)) {
          for (const p of third.properties) {
            if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "budgetAlertEmail") {
              budgetArguments.push(p.initializer.getText(source));
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(importedNames).toContain("BUDGET_ALERT_EMAIL");
    expect(budgetArguments).toEqual(["BUDGET_ALERT_EMAIL"]);
  });

  it("no file under lib/ references process.env", () => {
    const offenders = libFiles.flatMap((f: string) =>
      processEnvLines(f, readFileSync(f, "utf8")).map((line: number) => `${path.relative(WORKSPACE_ROOT, f)}:${line}`),
    );
    expect(offenders).toEqual([]);
  });
});
