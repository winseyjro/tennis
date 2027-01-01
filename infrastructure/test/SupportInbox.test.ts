// Tests for the SupportInbox construct, identity, DNS and bucket half: S16 Requirements 1.1–1.6, 3.1–3.5 and 8.6
// (design "Scope", D1, D2, D4, D5, D8). Task 8.1 adds the rule set, Forwarder and activation cases to this file.
//
// Props the construct takes (decided here from the design; task 7.2 implements them):
//   - `hostedZone: { hostedZoneId, zoneName }` is the public zone the records are written into. The zone's own name
//     is the identity (the apex), so it is also where the apex MX goes. It comes through the props, like
//     SendingDomain's zone, so `lib/` never hard-codes `courtping.net` (R8.1). The test uses a zone that isn't
//     courtping.net, so a hard-coded name fails.
//   - `ruleSetName: string` is the receipt rule set's fixed name. The bucket policy names the rule ARN
//     `receipt-rule-set/<ruleSetName>:receipt-rule/*`, which is why the name is fixed rather than generated (D8).
// Task 8 adds the address and Forwarder props; they don't change these two.
//
// The construct is built alone in a bare eu-west-2 stack with an explicit account, so ARNs are literal strings and the
// account in `aws:SourceAccount` and `aws:SourceArn` can be compared exactly.
//
// Expected values are written from the requirements and the design, not read from the implementation. Record names
// that CDK writes from a string end in a dot (Route 53's fully qualified form); a TXT value is wrapped in quotes.
import { readFileSync } from "node:fs";
import path from "node:path";
import { type App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { SupportInbox } from "../lib/constructs/SupportInbox";
import { newCliLikeApp } from "./helpers/cdkApp";

const STACK_ID = "SupportInboxTest";
const CONSTRUCT_ID = "SupportInbox";
const ACCOUNT = "111111111111";
const REGION = "eu-west-2";
const ZONE = { hostedZoneId: "Z0SUPPORTTEST", zoneName: "support-test.example" } as const;
const RULE_SET_NAME = "support-test-rule-set";
// Task 8 props (design "Scope", Config): addresses on made-up domains, so one hard-coded in lib/ fails (R8.1).
const SUPPORT_ADDRESS = "help@support-test.example";
const FORWARDING_ADDRESS = "forwarding@support-test.example";
const FORWARD_TO = "owner@forward-test.example";

const EMAIL_IDENTITY = "AWS::SES::EmailIdentity";
const RECORD_SET = "AWS::Route53::RecordSet";
const BUCKET = "AWS::S3::Bucket";
const BUCKET_POLICY = "AWS::S3::BucketPolicy";

type Json = Record<string, unknown>;

interface CfnResourceJson {
  readonly Type: string;
  readonly Properties: Json;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
}

interface PolicyStatement {
  readonly Effect: string;
  readonly Principal?: unknown;
  readonly Action: string | string[];
  readonly Resource: unknown;
  readonly Condition?: Record<string, Record<string, unknown>>;
}

interface Built {
  readonly template: Template;
  readonly outdir: string;
}
// Built once: the Forwarder's bundle runs esbuild, and both describes read the same template.
let built: Built | undefined;
function buildOnce(): Built {
  if (built === undefined) {
    const app: App = newCliLikeApp();
    const stack = new Stack(app, STACK_ID, { env: { account: ACCOUNT, region: REGION } });
    new SupportInbox(stack, CONSTRUCT_ID, {
      hostedZone: ZONE,
      ruleSetName: RULE_SET_NAME,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      forwardTo: FORWARD_TO,
    });
    built = { template: Template.fromStack(stack), outdir: app.outdir };
  }
  return built;
}
function build(): Template {
  return buildOnce().template;
}

/** Every resource except the CDK version-reporting metadata, by logical ID. */
function resourcesOf(template: Template): Record<string, CfnResourceJson> {
  const all = template.toJSON() as { Resources?: Record<string, CfnResourceJson> };
  return Object.fromEntries(Object.entries(all.Resources ?? {}).filter(([, r]) => r.Type !== "AWS::CDK::Metadata"));
}

/** A template value as a string, with Fn::Join joined, `{ Ref: X }` written `<Ref X>` and GetAtt `<GetAtt X.Y>`. */
function flat(value: unknown): string {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object") {
    const v = value as Json;
    if ("Ref" in v) return v["Ref"] === "AWS::Partition" ? "aws" : `<Ref ${String(v["Ref"])}>`;
    if ("Fn::GetAtt" in v) return `<GetAtt ${(v["Fn::GetAtt"] as string[]).join(".")}>`;
    if ("Fn::Join" in v) {
      const [sep, parts] = v["Fn::Join"] as [string, unknown[]];
      return parts.map(flat).join(sep);
    }
  }
  return JSON.stringify(value);
}

const asList = <T>(x: T | readonly T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? [...x] : [x as T]);

describe("SupportInbox identity, DNS and bucket", () => {
  let template: Template;
  let resources: Record<string, CfnResourceJson>;
  let identityId: string;
  let bucketId: string;
  let statements: PolicyStatement[];

  beforeAll(() => {
    template = build();
    resources = resourcesOf(template);
    identityId = Object.entries(resources).find(([, r]) => r.Type === EMAIL_IDENTITY)?.[0] ?? "";
    bucketId = Object.entries(resources).find(([, r]) => r.Type === BUCKET)?.[0] ?? "";
    const policy = Object.values(resources).find((r) => r.Type === BUCKET_POLICY);
    const doc = policy?.Properties["PolicyDocument"] as { Statement?: PolicyStatement[] } | undefined;
    statements = doc?.Statement ?? [];
  });

  describe("R1.1 / R1.2 the apex identity", () => {
    it("creates exactly one SES email identity", () => {
      template.resourceCountIs(EMAIL_IDENTITY, 1);
    });

    it("names the zone's apex, signs with 2,048-bit Easy DKIM and uses bounce.<apex> as MAIL FROM", () => {
      template.hasResourceProperties(EMAIL_IDENTITY, {
        EmailIdentity: ZONE.zoneName,
        DkimSigningAttributes: Match.objectEquals({ NextSigningKeyLength: "RSA_2048_BIT" }),
        MailFromAttributes: Match.objectEquals({ MailFromDomain: `bounce.${ZONE.zoneName}` }),
      });
    });

    it("writes every record into the given hosted zone by ID and creates no zone", () => {
      template.resourceCountIs("AWS::Route53::HostedZone", 0);
      const records = Object.values(resources).filter((r) => r.Type === RECORD_SET);
      expect(records.length).toBeGreaterThan(0);
      for (const r of records) expect(r.Properties["HostedZoneId"]).toBe(ZONE.hostedZoneId);
    });
  });

  describe("R1.1 – R1.5 exactly the identity's records, the apex MX and the DMARC record", () => {
    const mailFrom = `bounce.${ZONE.zoneName}.`;

    it("creates exactly seven record sets", () => {
      template.resourceCountIs(RECORD_SET, 7);
    });

    it("creates the three DKIM CNAMEs, the MAIL FROM MX and SPF, the apex MX and the DMARC TXT", () => {
      const getAtt = (attribute: string): Json => ({ "Fn::GetAtt": [identityId, attribute] });
      const expected: Json[] = [
        // CloudFormation spells these attributes DkimDNSTokenName1–3 and DkimDNSTokenValue1–3.
        ...[1, 2, 3].map((n: number) => ({
          Type: "CNAME",
          Name: getAtt(`DkimDNSTokenName${n}`),
          ResourceRecords: [getAtt(`DkimDNSTokenValue${n}`)],
        })),
        { Type: "MX", Name: mailFrom, ResourceRecords: [`10 feedback-smtp.${REGION}.amazonses.com`] },
        { Type: "TXT", Name: mailFrom, ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'] },
        // R1.3: one value, so SES's inbound endpoint is the only mail exchanger.
        { Type: "MX", Name: `${ZONE.zoneName}.`, ResourceRecords: [`10 inbound-smtp.${REGION}.amazonaws.com`] },
        // R1.4: exactly this value.
        { Type: "TXT", Name: `_dmarc.${ZONE.zoneName}.`, ResourceRecords: ['"v=DMARC1; p=none"'] },
      ];
      const actual: Json[] = Object.values(resources)
        .filter((r) => r.Type === RECORD_SET)
        .map((r) => ({
          Type: r.Properties["Type"],
          Name: r.Properties["Name"],
          ResourceRecords: r.Properties["ResourceRecords"],
        }));
      const byJson = (a: Json, b: Json): number => JSON.stringify(a).localeCompare(JSON.stringify(b));
      expect(identityId).not.toBe("");
      expect([...actual].sort(byJson)).toEqual([...expected].sort(byJson));
    });

    it("R1.5 creates no TXT record named on the apex itself (D5: S11 and Search Console share it)", () => {
      const apexTxt = Object.values(resources).filter(
        (r) =>
          r.Type === RECORD_SET &&
          r.Properties["Type"] === "TXT" &&
          [ZONE.zoneName, `${ZONE.zoneName}.`].includes(r.Properties["Name"] as string),
      );
      expect(apexTxt).toEqual([]);
    });
  });

  describe("R1.6 the identity and records are retained", () => {
    it("has DeletionPolicy and UpdateReplacePolicy Retain on the identity and every record set", () => {
      const kept = Object.values(resources).filter((r) => r.Type === EMAIL_IDENTITY || r.Type === RECORD_SET);
      expect(kept).toHaveLength(8);
      expect(kept.map((r) => [r.DeletionPolicy, r.UpdateReplacePolicy])).toEqual(kept.map(() => ["Retain", "Retain"]));
    });
  });

  describe("R3.1 / R3.2 the Inbound_Bucket's access and encryption", () => {
    it("creates exactly one bucket", () => {
      template.resourceCountIs(BUCKET, 1);
    });

    it("blocks all public access", () => {
      template.hasResourceProperties(BUCKET, {
        PublicAccessBlockConfiguration: Match.objectEquals({
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        }),
      });
    });

    it("encrypts with SSE-S3 (AES256) and names no KMS key (D4)", () => {
      template.hasResourceProperties(BUCKET, {
        BucketEncryption: {
          ServerSideEncryptionConfiguration: [
            Match.objectEquals({ ServerSideEncryptionByDefault: Match.objectEquals({ SSEAlgorithm: "AES256" }) }),
          ],
        },
      });
    });

    it("denies every request that isn't over TLS, on the bucket and its objects", () => {
      const ssl = statements.find(
        (s) => s.Effect === "Deny" && s.Condition?.["Bool"]?.["aws:SecureTransport"] === "false",
      );
      expect(ssl).toBeDefined();
      expect(asList(ssl?.Action)).toEqual(["s3:*"]);
      expect(JSON.stringify(ssl?.Principal)).toBe(JSON.stringify({ AWS: "*" }));
      expect(asList(ssl?.Resource).map(flat).sort()).toEqual(
        [`<GetAtt ${bucketId}.Arn>`, `<GetAtt ${bucketId}.Arn>/*`].sort(),
      );
    });
  });

  describe("R3.3 the SES PutObject statement (D8, Q10)", () => {
    const sesPrincipal = (s: PolicyStatement): boolean =>
      JSON.stringify(s.Principal ?? {}).includes("ses.amazonaws.com");
    const allowsPut = (s: PolicyStatement): boolean =>
      s.Effect === "Allow" && asList(s.Action).some((a) => a === "s3:PutObject" || a === "s3:*" || a === "s3:Put*");
    const sesPuts = (): PolicyStatement[] => statements.filter((s) => allowsPut(s) && sesPrincipal(s));

    it("has exactly one statement that lets SES put objects", () => {
      expect(sesPuts()).toHaveLength(1);
    });

    it("allows only s3:PutObject, for the ses.amazonaws.com service principal, on inbound/* of the bucket", () => {
      const [s] = sesPuts();
      expect(s?.Principal).toEqual({ Service: "ses.amazonaws.com" });
      expect(asList(s?.Action)).toEqual(["s3:PutObject"]);
      expect(asList(s?.Resource).map(flat)).toEqual([`<GetAtt ${bucketId}.Arn>/inbound/*`]);
    });

    it("is conditioned on this account and this rule set's receipt rules", () => {
      const [s] = sesPuts();
      const conditions = s?.Condition ?? {};
      const valuesOf = (key: string): unknown[] =>
        Object.values(conditions).flatMap((op) => (key in op ? asList(op[key]).map(flat) : []));
      expect(valuesOf("aws:SourceAccount")).toEqual([ACCOUNT]);
      expect(valuesOf("aws:SourceArn")).toEqual([
        `arn:aws:ses:${REGION}:${ACCOUNT}:receipt-rule-set/${RULE_SET_NAME}:receipt-rule/*`,
      ]);
      // Each key is under an operator that compares it properly: exact for the account, pattern for the ARN.
      expect(conditions["StringEquals"]?.["aws:SourceAccount"]).toBe(ACCOUNT);
      expect(conditions["ArnLike"] ?? conditions["StringLike"]).toHaveProperty("aws:SourceArn");
    });

    it("has no statement that lets anything else put objects, and no aws:Referer condition anywhere", () => {
      const others = statements.filter((s) => allowsPut(s) && !sesPrincipal(s));
      expect(others).toEqual([]);
      expect(JSON.stringify(statements)).not.toContain("aws:Referer");
    });
  });

  describe("R3.4 / R3.5 lifecycle and removal", () => {
    it("expires every object 30 days after creation, with no prefix filter", () => {
      template.hasResourceProperties(BUCKET, {
        LifecycleConfiguration: {
          Rules: [Match.objectLike({ Status: "Enabled", ExpirationInDays: 30, Prefix: Match.absent() })],
        },
      });
      const rules = (resources[bucketId]?.Properties["LifecycleConfiguration"] as { Rules: Json[] }).Rules;
      expect(rules).toHaveLength(1);
      expect(rules[0]).not.toHaveProperty("TagFilters");
      expect(rules[0]).not.toHaveProperty("ObjectSizeGreaterThan");
    });

    it("keeps the bucket through a stack deletion or replacement", () => {
      expect(resources[bucketId]?.DeletionPolicy).toBe("Retain");
      expect(resources[bucketId]?.UpdateReplacePolicy).toBe("Retain");
    });
  });

  describe("R8.6 no KMS key and no WorkMail", () => {
    it("creates no AWS::KMS::Key or AWS::KMS::Alias", () => {
      template.resourceCountIs("AWS::KMS::Key", 0);
      template.resourceCountIs("AWS::KMS::Alias", 0);
    });

    it("creates no WorkMail resource", () => {
      const types = Object.values(resources).map((r) => r.Type);
      expect(types.filter((t) => t.startsWith("AWS::WorkMail::"))).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Task 8.1: the rule set, the Forwarder and the activation (S16 R2.1–R2.5, R6.1–R6.4, R8.6).
//
// Props the construct gains (design "Scope", Config): `supportAddress`, `forwardingAddress` and `forwardTo`. The
// Forwarder is the construct's child with ID "Forwarder", and the activation its `AwsCustomResource`. Expected values
// come from the requirements and design, not from the implementation.
// ---------------------------------------------------------------------------------------------------------------------
const RULE_SET = "AWS::SES::ReceiptRuleSet";
const RULE = "AWS::SES::ReceiptRule";
const FUNCTION = "AWS::Lambda::Function";
const IAM_POLICY = "AWS::IAM::Policy";
const LOG_GROUP = "AWS::Logs::LogGroup";
const PERMISSION = "AWS::Lambda::Permission";
const ACTIVATION = "Custom::AWS";
const ENTRY_SOURCE = "backend/src/entrypoints/mail/forward-support-email.ts";

interface SdkCall {
  readonly service?: string;
  readonly action?: string;
  readonly parameters?: Record<string, unknown>;
}

describe("S16 SupportInbox rule set, Forwarder and activation", () => {
  let template: Template;
  let outdir: string;
  let resources: Record<string, CfnResourceJson>;

  const idsOf = (type: string): string[] =>
    Object.entries(resources)
      .filter(([, r]) => r.Type === type)
      .map(([id]) => id);
  const only = (type: string): [string, CfnResourceJson] => {
    const ids = idsOf(type);
    expect(ids).toHaveLength(1);
    const id = ids[0] as string;
    return [id, resources[id] as CfnResourceJson];
  };
  /** The role logical ID a function's `Role` attribute points at. */
  const roleIdOf = (fn: CfnResourceJson): string => {
    const role = flat(fn.Properties["Role"]);
    const match = /^<GetAtt (.+)\.Arn>$/.exec(role);
    expect(match).not.toBeNull();
    return (match as RegExpExecArray)[1] as string;
  };
  /** Every statement of every inline policy attached to `roleId`. */
  const statementsOfRole = (roleId: string): PolicyStatement[] =>
    Object.values(resources)
      .filter((r) => r.Type === IAM_POLICY && asList(r.Properties["Roles"]).map(flat).includes(`<Ref ${roleId}>`))
      .flatMap((r) => (r.Properties["PolicyDocument"] as { Statement: PolicyStatement[] }).Statement);

  let forwarderId: string;
  let forwarder: CfnResourceJson;
  let bucketId: string;
  let ruleSetId: string;

  beforeAll(() => {
    ({ template, outdir } = buildOnce());
    resources = resourcesOf(template);
    bucketId = idsOf(BUCKET)[0] ?? "";
    ruleSetId = idsOf(RULE_SET)[0] ?? "";
    const found = Object.entries(resources).find(
      ([, r]) => r.Type === FUNCTION && "INBOUND_BUCKET" in (envOf(r) ?? {}),
    );
    forwarderId = found?.[0] ?? "";
    forwarder = found?.[1] as CfnResourceJson;
  });

  const envOf = (fn: CfnResourceJson): Record<string, unknown> | undefined =>
    (fn.Properties["Environment"] as { Variables?: Record<string, unknown> } | undefined)?.Variables;

  describe("R2.1 – R2.3 the rule set and its one rule", () => {
    it("creates one receipt rule set with the given fixed name, and one rule in it", () => {
      template.resourceCountIs(RULE_SET, 1);
      template.resourceCountIs(RULE, 1);
      template.hasResourceProperties(RULE_SET, { RuleSetName: RULE_SET_NAME });
      const [, rule] = only(RULE);
      expect(flat(rule.Properties["RuleSetName"]).replace(`<Ref ${ruleSetId}>`, RULE_SET_NAME)).toBe(RULE_SET_NAME);
    });

    it("R2.1 has recipients of exactly the Support_Address", () => {
      template.hasResourceProperties(RULE, { Rule: Match.objectLike({ Recipients: [SUPPORT_ADDRESS] }) });
    });

    it("R2.2 turns spam and virus scanning on and requires TLS", () => {
      template.hasResourceProperties(RULE, { Rule: Match.objectLike({ ScanEnabled: true, TlsPolicy: "Require" }) });
    });

    it("R2.3 has exactly two actions: S3 into the Inbound_Bucket under inbound/, then Lambda with invocation type Event", () => {
      const [, rule] = only(RULE);
      const actions = (rule.Properties["Rule"] as { Actions: Json[] }).Actions;
      expect(actions).toHaveLength(2);
      const [s3, lambda] = actions as [Json, Json];
      expect(Object.keys(s3)).toEqual(["S3Action"]);
      const s3Action = s3["S3Action"] as Json;
      expect(s3Action["ObjectKeyPrefix"]).toBe("inbound/");
      expect(flat(s3Action["BucketName"])).toBe(`<Ref ${bucketId}>`);
      // SSE-S3 (D4): no KMS key on the action either.
      expect(s3Action).not.toHaveProperty("KmsKeyArn");
      expect(Object.keys(lambda)).toEqual(["LambdaAction"]);
      const lambdaAction = lambda["LambdaAction"] as Json;
      expect(lambdaAction["InvocationType"]).toBe("Event");
      expect(flat(lambdaAction["FunctionArn"])).toBe(`<GetAtt ${forwarderId}.Arn>`);
    });
  });

  describe("R2.4 / R2.5 the activation custom resource", () => {
    let calls: { create: SdkCall; update: SdkCall; delete: SdkCall };
    let providerId: string;

    const parseCall = (value: unknown): SdkCall => {
      // The rule set's name may be a Ref to the set or the literal; both mean the same name.
      const text = flat(value).replace(`<Ref ${ruleSetId}>`, RULE_SET_NAME);
      return JSON.parse(text) as SdkCall;
    };
    const isSetActive = (c: SdkCall): boolean => (c.action ?? "").toLowerCase() === "setactivereceiptruleset";

    beforeAll(() => {
      const [, activation] = only(ACTIVATION);
      calls = {
        create: parseCall(activation.Properties["Create"]),
        update: parseCall(activation.Properties["Update"]),
        delete: parseCall(activation.Properties["Delete"]),
      };
      providerId = /^<GetAtt (.+)\.Arn>$/.exec(flat(activation.Properties["ServiceToken"]))?.[1] ?? "";
    });

    it("has exactly one custom resource", () => {
      template.resourceCountIs(ACTIVATION, 1);
    });

    it("R2.4 calls SES SetActiveReceiptRuleSet with the rule set's name on create and on update", () => {
      for (const call of [calls.create, calls.update]) {
        expect(call.service?.toLowerCase().replace("@aws-sdk/client-", "")).toBe("ses");
        expect(isSetActive(call)).toBe(true);
        expect(call.parameters).toEqual({ RuleSetName: RULE_SET_NAME });
      }
    });

    it("R2.5 calls SetActiveReceiptRuleSet on delete with no rule set name", () => {
      expect(calls.delete.service?.toLowerCase().replace("@aws-sdk/client-", "")).toBe("ses");
      expect(isSetActive(calls.delete)).toBe(true);
      expect(calls.delete.parameters?.["RuleSetName"]).toBeUndefined();
    });

    it("R2.5 depends on the rule set, so CloudFormation deletes it first and deactivation runs before the set goes", () => {
      const [, activation] = only(ACTIVATION);
      // A Ref to the set in its parameters, or an explicit DependsOn, both give the ordering.
      expect(JSON.stringify(activation)).toContain(ruleSetId);
    });

    it("allows only ses:SetActiveReceiptRuleSet on the provider's role, beyond its basic logging", () => {
      const fn = resources[providerId];
      expect(fn?.Type).toBe(FUNCTION);
      const statements = statementsOfRole(roleIdOf(fn as CfnResourceJson));
      expect(statements).toHaveLength(1);
      expect(statements[0]?.Effect).toBe("Allow");
      expect(asList(statements[0]?.Action)).toEqual(["ses:SetActiveReceiptRuleSet"]);
      expect(statements[0]).not.toHaveProperty("Condition");
    });

    it("writes the provider's logs to its own log group, kept for a month and retained", () => {
      const fn = resources[providerId] as CfnResourceJson;
      const logging = fn.Properties["LoggingConfig"] as { LogGroup?: unknown } | undefined;
      const groupId = /^<Ref (.+)>$/.exec(flat(logging?.LogGroup))?.[1] ?? "";
      const group = resources[groupId];
      expect(group?.Type).toBe(LOG_GROUP);
      expect(group?.Properties["RetentionInDays"]).toBe(30);
      expect([group?.DeletionPolicy, group?.UpdateReplacePolicy]).toEqual(["Retain", "Retain"]);
      // Its own group: not the Forwarder's.
      const forwarderLogging = forwarder.Properties["LoggingConfig"] as { LogGroup?: unknown } | undefined;
      expect(flat(forwarderLogging?.LogGroup)).not.toBe(`<Ref ${groupId}>`);
    });
  });

  describe("R6.1 / R6.2 the Forwarder's function", () => {
    it("is the one function that has the inbound bucket in its environment", () => {
      expect(forwarderId).not.toBe("");
    });

    it("has 512 MB of memory and a 30-second timeout", () => {
      expect(forwarder.Properties["MemorySize"]).toBe(512);
      expect(forwarder.Properties["Timeout"]).toBe(30);
    });

    it("sets exactly INBOUND_BUCKET, FORWARD_TO and FORWARDING_ADDRESS beyond the TennisFunction defaults", () => {
      const env = envOf(forwarder) ?? {};
      expect(Object.keys(env).sort()).toEqual(
        [
          "FORWARDING_ADDRESS",
          "FORWARD_TO",
          "INBOUND_BUCKET",
          "NODE_OPTIONS",
          "POWERTOOLS_SERVICE_NAME",
        ].sort(),
      );
      expect(flat(env["INBOUND_BUCKET"])).toBe(`<Ref ${bucketId}>`);
      expect(env["FORWARD_TO"]).toBe(FORWARD_TO);
      expect(env["FORWARDING_ADDRESS"]).toBe(FORWARDING_ADDRESS);
    });

    it("bundles backend/src/entrypoints/mail/forward-support-email.ts", () => {
      const code = forwarder.Properties["Code"] as { S3Key: string };
      const mapFile = path.join(outdir, `asset.${code.S3Key.replace(/\.zip$/, "")}`, "index.mjs.map");
      const sources = (JSON.parse(readFileSync(mapFile, "utf8")) as { sources: string[] }).sources;
      expect(sources.some((s: string) => s.endsWith(ENTRY_SOURCE))).toBe(true);
    });
  });

  describe("R6.3 the Forwarder role's statements", () => {
    let statements: PolicyStatement[];
    beforeAll(() => {
      statements = statementsOfRole(roleIdOf(forwarder));
    });
    const byAction = (action: string): PolicyStatement[] => statements.filter((s) => asList(s.Action).includes(action));

    // Found at gate 5: SESv2 `SendEmail` with `Content.Raw` is authorised as the IAM action `ses:SendRawEmail`, not
    // `ses:SendEmail` (the deployed Forwarder got AccessDenied). The Forwarder only sends raw content, so
    // `ses:SendRawEmail` alone is least privilege. `ses:FromAddress` applies to both actions.
    it("has exactly three statements: tracing, s3:GetObject and ses:SendRawEmail", () => {
      expect(statements).toHaveLength(3);
      const actions = statements.map((s) => asList(s.Action).sort().join(",")).sort();
      expect(actions).toEqual(["s3:GetObject", "ses:SendRawEmail", "xray:PutTelemetryRecords,xray:PutTraceSegments"].sort());
      expect(statements.every((s) => s.Effect === "Allow")).toBe(true);
    });

    it("allows s3:GetObject only on inbound/* of the Inbound_Bucket", () => {
      const [s] = byAction("s3:GetObject");
      expect(byAction("s3:GetObject")).toHaveLength(1);
      expect(asList(s?.Action)).toEqual(["s3:GetObject"]);
      expect(asList(s?.Resource).map(flat)).toEqual([`<GetAtt ${bucketId}.Arn>/inbound/*`]);
      expect(s).not.toHaveProperty("Condition");
    });

    it("allows ses:SendRawEmail only on the apex identity's ARN, and only from the Forwarding_Address", () => {
      const [s] = byAction("ses:SendRawEmail");
      expect(byAction("ses:SendRawEmail")).toHaveLength(1);
      expect(asList(s?.Action)).toEqual(["ses:SendRawEmail"]);
      expect(asList(s?.Resource).map(flat)).toEqual([`arn:aws:ses:${REGION}:${ACCOUNT}:identity/${ZONE.zoneName}`]);
      expect(s?.Condition).toEqual({ StringEquals: { "ses:FromAddress": FORWARDING_ADDRESS } });
    });

    it("grants nothing else: no ses:SendEmail, no wildcard action, and no resource other than X-Ray's '*'", () => {
      const all = statements.flatMap((s) => asList(s.Action));
      expect(all).not.toContain("ses:SendEmail");
      expect(all.filter((a) => a.includes("*"))).toEqual([]);
      const wildcard = statements.filter((s) => asList(s.Resource).includes("*"));
      expect(wildcard.map((s) => asList(s.Action).sort())).toEqual([["xray:PutTelemetryRecords", "xray:PutTraceSegments"]]);
    });

    it("attaches only AWSLambdaBasicExecutionRole as a managed policy", () => {
      const role = resources[roleIdOf(forwarder)] as CfnResourceJson;
      const arns = asList(role.Properties["ManagedPolicyArns"]).map(flat);
      expect(arns).toHaveLength(1);
      expect(arns[0]).toContain("service-role/AWSLambdaBasicExecutionRole");
    });
  });

  describe("R6.4 only SES from this account can invoke the Forwarder", () => {
    it("has one lambda:InvokeFunction permission on the Forwarder, for ses.amazonaws.com and this account", () => {
      const own = Object.values(resources).filter(
        (r) => r.Type === PERMISSION && flat(r.Properties["FunctionName"]) === `<GetAtt ${forwarderId}.Arn>`,
      );
      expect(own).toHaveLength(1);
      expect(own[0]?.Properties).toMatchObject({
        Action: "lambda:InvokeFunction",
        Principal: "ses.amazonaws.com",
        SourceAccount: ACCOUNT,
      });
    });

    it("has no permission for any other principal, on any function", () => {
      const principals = Object.values(resources)
        .filter((r) => r.Type === PERMISSION)
        .map((r) => r.Properties["Principal"]);
      expect(principals).toEqual(["ses.amazonaws.com"]);
    });
  });

  describe("R8.6 no long-lived credentials", () => {
    it("creates no AWS::IAM::User and no AWS::IAM::AccessKey (Q9)", () => {
      template.resourceCountIs("AWS::IAM::User", 0);
      template.resourceCountIs("AWS::IAM::AccessKey", 0);
    });
  });
});
