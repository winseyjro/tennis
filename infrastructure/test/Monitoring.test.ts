// Tests for the Monitoring construct: S06 Requirement 10.6, the ops topic's own half (design "`Monitoring`", D5,
// "Infrastructure values"). The SES publish statement that EmailSending adds to the topic policy is in
// EmailSending.test.ts.
//
// The construct is built alone in a bare stack, so every resource in the template belongs to it. Two configs: one
// with an opsEmail and one with null. Their stage names are swapped relative to config.ts (prod has the address), so
// a construct that keys the subscription off `stage` instead of `opsEmail` fails. The address is on `.test`, so no
// synthesised test template can subscribe a real mailbox.
import { type App, type CfnElement, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Topic } from "aws-cdk-lib/aws-sns";
import type { StageConfig } from "../lib/config";
import { Monitoring } from "../lib/constructs/Monitoring";
import { newCliLikeApp } from "./helpers/cdkApp";

const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const STACK_ID = "MonitoringTest";
const OPS_EMAIL = "ops@monitoring-test.test";

type Json = Record<string, unknown>;

// The S06 sending fields aren't read by Monitoring; values unlike config.ts.
const SENDING = {
  hostedZone: { hostedZoneId: "Z0MONITORINGTEST", zoneName: "monitoring-test.test" },
  sesIdentity: "mail.monitoring-test.test",
  senderAddress: "notify@mail.monitoring-test.test",
  sandboxRecipients: [],
  // S09 fields, also unread by Monitoring (mechanical, S09 R15.6).
  siteDomain: "site.monitoring-test.test",
  siteWwwRedirect: false,
  // S13 StageConfig fields (mechanical): no sender for the pool, no allow-list.
  authSenderAddress: null,
  allowedRecipients: null,
} as const;

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

const CONFIGS: readonly ConfigCase[] = [
  {
    name: "opsEmail set",
    config: {
      stage: "prod",
      env: ENV,
      alarms: true,
      retainData: true,
      siteOrigins: [],
      adminPasswordAuth: false,
      ...SENDING,
      opsEmail: OPS_EMAIL,
    },
  },
  {
    name: "opsEmail null",
    config: {
      stage: "dev",
      env: ENV,
      alarms: false,
      retainData: false,
      siteOrigins: ["http://localhost:5173"],
      adminPasswordAuth: true,
      ...SENDING,
      opsEmail: null,
    },
  },
];

interface Build {
  readonly stack: Stack;
  readonly monitoring: Monitoring;
  readonly template: Template;
  readonly topicId: string;
}

function build(config: StageConfig): Build {
  const app: App = newCliLikeApp();
  const stack = new Stack(app, STACK_ID, { env: config.env });
  const monitoring = new Monitoring(stack, "Monitoring", { config });
  // The path Monitoring/OpsTopic is fixed from the first synthesis; S08 adds alarms beside it without renaming it.
  const topic = monitoring.node.findChild("OpsTopic");
  const topicId = stack.getLogicalId(topic.node.defaultChild as CfnElement);
  return { stack, monitoring, template: Template.fromStack(stack), topicId };
}

describe.each(CONFIGS.map((c: ConfigCase) => [c.name, c.config] as const))(
  "Monitoring with %s",
  (_name: string, config: StageConfig) => {
    let built: Build;

    beforeAll(() => {
      built = build(config);
    });

    describe("S06 R10.6 the ops topic", () => {
      it("holds the topic at Monitoring/OpsTopic and exposes it as opsTopic", () => {
        expect(built.monitoring.node.findChild("OpsTopic")).toBeInstanceOf(Topic);
        expect(built.stack.resolve(built.monitoring.opsTopic.topicArn)).toEqual({ Ref: built.topicId });
      });

      it("creates one standard topic with no name and no KMS key", () => {
        built.template.resourceCountIs("AWS::SNS::Topic", 1);
        // A topic with every property at its default has no Properties key at all.
        const topics = Object.values(built.template.findResources("AWS::SNS::Topic")) as Array<{ Properties?: Json }>;
        const properties: Json = topics[0]?.Properties ?? {};
        expect(properties["TopicName"]).toBeUndefined();
        expect(properties["KmsMasterKeyId"]).toBeUndefined();
        expect(properties["FifoTopic"] ?? false).toBe(false);
      });

      it("has one topic policy, whose only statement denies sns:Publish without TLS", () => {
        built.template.resourceCountIs("AWS::SNS::TopicPolicy", 1);
        built.template.hasResourceProperties("AWS::SNS::TopicPolicy", {
          Topics: [{ Ref: built.topicId }],
          PolicyDocument: {
            Statement: [
              Match.objectLike({
                Effect: "Deny",
                Action: "sns:Publish",
                Resource: { Ref: built.topicId },
                Condition: { Bool: { "aws:SecureTransport": "false" } },
              }),
            ],
          },
        });
        // Everyone, in either IAM spelling.
        const policies = Object.values(built.template.findResources("AWS::SNS::TopicPolicy")) as Array<{
          Properties: { PolicyDocument: { Statement: Json[] } };
        }>;
        const principal = policies[0]?.Properties.PolicyDocument.Statement[0]?.["Principal"];
        expect([JSON.stringify("*"), JSON.stringify({ AWS: "*" })]).toContain(JSON.stringify(principal));
      });

      const subscriptions = config.opsEmail === null ? 0 : 1;
      it(`has ${subscriptions} email subscription${subscriptions === 1 ? ", to opsEmail" : "s"}`, () => {
        built.template.resourceCountIs("AWS::SNS::Subscription", subscriptions);
        if (config.opsEmail !== null) {
          built.template.hasResourceProperties("AWS::SNS::Subscription", {
            Protocol: "email",
            Endpoint: config.opsEmail,
            TopicArn: { Ref: built.topicId },
          });
        }
      });

      it("creates nothing else", () => {
        const resources = (built.template.toJSON() as { Resources?: Record<string, { Type: string }> }).Resources ?? {};
        const types = Object.values(resources)
          .map((r) => r.Type)
          .filter((t: string) => t !== "AWS::CDK::Metadata")
          .sort();
        const expected = [
          "AWS::SNS::Topic",
          "AWS::SNS::TopicPolicy",
          ...(subscriptions === 1 ? ["AWS::SNS::Subscription"] : []),
        ];
        expect(types).toEqual(expected.sort());
      });
    });
  },
);
