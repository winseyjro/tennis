// Tests for the EmailSending construct: S06 Requirements 10.1–10.4 and the SES half of 10.6 (design "`EmailSending`",
// D22, "IAM statements", "Infrastructure values").
//
// The construct is built in a bare stack next to a Monitoring, which supplies the ops topic, so every resource in the
// template belongs to one of the two. Two configs with different accounts, identities and senders, so an ARN,
// identity or address hard-coded in lib/ instead of read from the stage config fails; one lists two sandbox
// recipients and the other none (R10.4, R10.14, D41). The grant is checked on a role
// that only the test creates, in a separate build, so its policy holds nothing but what grantSend adds.
//
// Expected values are written from the requirements and the design, not read from the implementation. ARNs are
// compared after joining Fn::Join, with `{ Ref: X }` written `<Ref X>`, so the checks hold however CDK splits them.
import { type App, type CfnElement, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { ConfigurationSet } from "aws-cdk-lib/aws-ses";
import type { StageConfig } from "../lib/config";
import { EmailSending } from "../lib/constructs/EmailSending";
import { Monitoring } from "../lib/constructs/Monitoring";
import { newCliLikeApp } from "./helpers/cdkApp";

const STACK_ID = "EmailSendingTest";

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

const CONFIGS: readonly ConfigCase[] = [
  {
    name: "prod-like, account 111111111111",
    config: {
      stage: "prod",
      env: { account: "111111111111", region: "eu-west-2" },
      alarms: true,
      retainData: true,
      siteOrigins: [],
      adminPasswordAuth: false,
      hostedZone: { hostedZoneId: "Z0SENDINGPROD", zoneName: "sending-prod.test" },
      sesIdentity: "mail.sending-prod.test",
      senderAddress: "notify@mail.sending-prod.test",
      opsEmail: "ops@sending-prod.test",
      sandboxRecipients: [],
      // S09 fields, unread by EmailSending (mechanical, S09 R15.6).
      siteDomain: "site.sending-prod.test",
      siteWwwRedirect: false,
      // S13 StageConfig fields (mechanical): no sender for the pool, no allow-list.
      authSenderAddress: null,
      allowedRecipients: null,
    },
  },
  {
    name: "dev-like, account 222222222222",
    config: {
      stage: "dev",
      env: { account: "222222222222", region: "eu-west-2" },
      alarms: false,
      retainData: false,
      siteOrigins: ["http://localhost:5173"],
      adminPasswordAuth: true,
      hostedZone: { hostedZoneId: "Z0SENDINGDEV", zoneName: "sending-dev.test" },
      sesIdentity: "mail.sending-dev.test",
      senderAddress: "alerts@mail.sending-dev.test",
      opsEmail: null,
      sandboxRecipients: ["first@sending-dev.test", "second@sending-dev.test"],
      // S09 fields, unread by EmailSending (mechanical, S09 R15.6).
      siteDomain: "site.sending-dev.test",
      siteWwwRedirect: false,
      // S13 StageConfig fields (mechanical): no sender for the pool, no allow-list.
      authSenderAddress: null,
      allowedRecipients: null,
    },
  },
];

type Json = Record<string, unknown>;

interface Build {
  readonly stack: Stack;
  readonly emailSending: EmailSending;
  readonly template: Template;
  readonly topicId: string;
  readonly configurationSetId: string;
}

function build(config: StageConfig, withGrant: boolean): Build & { readonly role?: Role } {
  const app: App = newCliLikeApp();
  const stack = new Stack(app, STACK_ID, { env: config.env });
  const monitoring = new Monitoring(stack, "Monitoring", { config });
  const emailSending = new EmailSending(stack, "EmailSending", { config, opsTopic: monitoring.opsTopic });
  const role = withGrant
    ? new Role(stack, "GranteeRole", { assumedBy: new ServicePrincipal("lambda.amazonaws.com") })
    : undefined;
  if (role !== undefined) emailSending.grantSend(role);
  const topicId = stack.getLogicalId(monitoring.node.findChild("OpsTopic").node.defaultChild as CfnElement);
  // The path EmailSending/ConfigurationSet is fixed from the first synthesis (design "`AppStack` and `StageConfig`").
  const configurationSet = emailSending.node.findChild("ConfigurationSet");
  const configurationSetId = stack.getLogicalId(configurationSet.node.defaultChild as CfnElement);
  return { stack, emailSending, template: Template.fromStack(stack), topicId, configurationSetId, role };
}

/**
 * Fn::Join joined, `{ Ref: X }` as `<Ref X>`, so an ARN compares however CDK splits it. `{ Ref: AWS::Partition }`
 * becomes `aws`, eu-west-2's partition: CDK writes the literal when it knows the region (`Stack.formatArn`) and the
 * pseudo parameter when it doesn't look (`Aws.PARTITION`), and both mean the same ARN.
 */
function flatten(value: unknown): string {
  if (typeof value === "string") return value;
  const v = (value ?? {}) as Json;
  const join = v["Fn::Join"] as [string, unknown[]] | undefined;
  if (join !== undefined) return join[1].map(flatten).join(join[0]);
  if (v["Ref"] === "AWS::Partition") return "aws";
  if (typeof v["Ref"] === "string") return `<Ref ${v["Ref"]}>`;
  throw new Error(`can't flatten ${JSON.stringify(value)}`);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

describe.each(CONFIGS.map((c: ConfigCase) => [c.name, c.config] as const))(
  "EmailSending, %s",
  (_name: string, config: StageConfig) => {
    let built: Build;
    const { account, region } = config.env;
    const configurationSetArn = (id: string): string =>
      `arn:aws:ses:${region}:${account}:configuration-set/<Ref ${id}>`;

    beforeAll(() => {
      built = build(config, false);
    });

    describe("S06 R10.1 the identity is imported by name", () => {
      it("creates no SES email identity", () => {
        built.template.resourceCountIs("AWS::SES::EmailIdentity", 0);
      });
    });

    describe("S06 R10.2 one configuration set with no physical name", () => {
      it("holds it at EmailSending/ConfigurationSet", () => {
        expect(built.emailSending.node.findChild("ConfigurationSet")).toBeInstanceOf(ConfigurationSet);
      });

      it("creates exactly one configuration set, with no Name", () => {
        built.template.resourceCountIs("AWS::SES::ConfigurationSet", 1);
        // A set with every property at its default has no Properties key at all.
        const sets = Object.values(built.template.findResources("AWS::SES::ConfigurationSet")) as Array<{
          Properties?: Json;
        }>;
        expect((sets[0]?.Properties ?? {})["Name"]).toBeUndefined();
      });

      it("exposes the stage's sender address and the set's name for the Notifier's environment", () => {
        expect(built.emailSending.senderAddress).toBe(config.senderAddress);
        expect(built.stack.resolve(built.emailSending.configurationSetName)).toEqual({ Ref: built.configurationSetId });
      });
    });

    describe("S06 R10.3 one event destination: bounces and complaints to the ops topic", () => {
      it("creates exactly one event destination, on the set", () => {
        built.template.resourceCountIs("AWS::SES::ConfigurationSetEventDestination", 1);
        built.template.hasResourceProperties("AWS::SES::ConfigurationSetEventDestination", {
          ConfigurationSetName: { Ref: built.configurationSetId },
        });
      });

      it("is enabled, matches exactly bounce and complaint, and sends only to the ops topic", () => {
        const destinations = built.template.findResources("AWS::SES::ConfigurationSetEventDestination");
        const [destination] = Object.values(destinations) as Array<{ Properties: { EventDestination: Json } }>;
        if (destination === undefined) throw new Error("no event destination");
        const { MatchingEventTypes, Enabled, SnsDestination, ...others } = destination.Properties.EventDestination;
        expect(Enabled).toBe(true);
        expect([...(MatchingEventTypes as string[])].sort()).toEqual(["bounce", "complaint"]);
        // CloudFormation spells the key TopicARN.
        expect(SnsDestination).toEqual({ TopicARN: { Ref: built.topicId } });
        // Name is the only other key allowed; no CloudWatch, EventBridge or Firehose destination.
        expect(Object.keys(others).filter((k: string) => k !== "Name")).toEqual([]);
      });
    });

    describe("S06 R10.6 SES may publish the set's events to the ops topic", () => {
      it("adds one topic-policy statement for ses.amazonaws.com, limited to the account and the set's ARN", () => {
        const policies = Object.values(built.template.findResources("AWS::SNS::TopicPolicy")) as Array<{
          Properties: { PolicyDocument: { Statement: Json[] } };
        }>;
        expect(policies).toHaveLength(1);
        const statements = (policies[0]?.Properties.PolicyDocument.Statement ?? []).filter(
          (s: Json) => JSON.stringify(s["Principal"]) === JSON.stringify({ Service: "ses.amazonaws.com" }),
        );
        expect(statements).toHaveLength(1);
        const [statement] = statements as [Json];
        expect(statement["Effect"]).toBe("Allow");
        expect(statement["Action"]).toBe("sns:Publish");
        expect(statement["Resource"]).toEqual({ Ref: built.topicId });
        const condition = statement["Condition"] as { StringEquals: Json };
        expect(Object.keys(condition)).toEqual(["StringEquals"]);
        expect(Object.keys(condition.StringEquals).sort()).toEqual(["AWS:SourceAccount", "AWS:SourceArn"]);
        expect(condition.StringEquals["AWS:SourceAccount"]).toBe(account);
        expect(flatten(condition.StringEquals["AWS:SourceArn"])).toBe(configurationSetArn(built.configurationSetId));
      });
    });

    describe("S06 R10.4 grantSend gives exactly one SES statement", () => {
      let granted: Build & { readonly role?: Role };

      beforeAll(() => {
        granted = build(config, true);
      });

      it("ses:SendEmail on the identity, the set and each sandbox recipient's identity, only from the sender address", () => {
        const role = granted.role;
        if (role === undefined) throw new Error("no grantee role");
        const roleId = granted.stack.getLogicalId(role.node.defaultChild as CfnElement);
        const policies = Object.values(granted.template.findResources("AWS::IAM::Policy")) as Array<{
          Properties: { Roles: unknown[]; PolicyDocument: { Statement: Json[] } };
        }>;
        expect(policies).toHaveLength(1);
        const [policy] = policies as [(typeof policies)[number]];
        expect(policy.Properties.Roles).toEqual([{ Ref: roleId }]);
        const statements = policy.Properties.PolicyDocument.Statement;
        expect(statements).toHaveLength(1);
        const [statement] = statements as [Json];
        const { Resource, ...rest } = statement;
        expect(rest).toEqual({
          Action: "ses:SendEmail",
          Effect: "Allow",
          Condition: { StringEquals: { "ses:FromAddress": config.senderAddress } },
        });
        // Sorted, because CDK reorders a statement's resources when it renders the policy. With `[]` this is the
        // identity and the set alone.
        expect(asArray(Resource).map(flatten).sort()).toEqual(
          [
            `arn:aws:ses:${region}:${account}:identity/${config.sesIdentity}`,
            configurationSetArn(granted.configurationSetId),
            ...config.sandboxRecipients.map((r: string) => `arn:aws:ses:${region}:${account}:identity/${r}`),
          ].sort(),
        );
      });
    });
  },
);
