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
import { type IQueue, Queue } from "aws-cdk-lib/aws-sqs";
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

// S08: the one failure-queue alarm (R1 to R3). The queues are built in the test stack under the engine's construct IDs,
// in the design D1 order, so the alarm's metric order and description can be checked against known names.
const FAILURE_QUEUE_IDS = [
  "CourtCheckDlq",
  "ScheduleDlq",
  "StreamHandlerFailures",
  "SyncFailures",
  "UserNotificationDlq",
] as const;
const PROD_CONFIG: StageConfig = CONFIGS[0]?.config as StageConfig;
const DEV_CONFIG: StageConfig = CONFIGS[1]?.config as StageConfig;

interface AlarmBuild {
  readonly stack: Stack;
  readonly template: Template;
  readonly queues: IQueue[];
  readonly topicId: string;
}

function buildWithAlarm(config: StageConfig, queueIds: readonly string[] = FAILURE_QUEUE_IDS): AlarmBuild {
  const app: App = newCliLikeApp();
  const stack = new Stack(app, STACK_ID, { env: config.env });
  const monitoring = new Monitoring(stack, "Monitoring", { config });
  const queues = queueIds.map((id: string) => new Queue(stack, id));
  monitoring.addFailureQueueAlarm(queues);
  const topicId = stack.getLogicalId(monitoring.node.findChild("OpsTopic").node.defaultChild as CfnElement);
  return { stack, template: Template.fromStack(stack), queues, topicId };
}

type AlarmProps = {
  Metrics: Array<{ Id: string; Expression?: string; ReturnData?: boolean; MetricStat?: Json }>;
  [key: string]: unknown;
};

function onlyAlarm(b: AlarmBuild): AlarmProps {
  const alarms = Object.values(b.template.findResources("AWS::CloudWatch::Alarm")) as Array<{ Properties: AlarmProps }>;
  expect(alarms).toHaveLength(1);
  return (alarms[0] as { Properties: AlarmProps }).Properties;
}

describe("S08 Monitoring failure-queue alarm with prod's config", () => {
  let b: AlarmBuild;
  let alarm: AlarmProps;
  beforeAll(() => {
    b = buildWithAlarm(PROD_CONFIG);
    alarm = onlyAlarm(b);
  });

  it("S08 R1.1 creates exactly one AWS::CloudWatch::Alarm", () => {
    b.template.resourceCountIs("AWS::CloudWatch::Alarm", 1);
  });

  it("S08 R1.2 sums five metrics with SUM([m1,m2,m3,m4,m5]) and nothing else", () => {
    const expressions = alarm.Metrics.filter((m) => m.Expression !== undefined);
    expect(expressions).toHaveLength(1);
    expect(expressions[0]?.Expression).toBe("SUM([m1,m2,m3,m4,m5])");
    expect(expressions[0]?.ReturnData ?? true).toBe(true);
    const stats = alarm.Metrics.filter((m) => m.MetricStat !== undefined);
    expect(stats).toHaveLength(5);
    expect(alarm.Metrics).toHaveLength(6);
    expect(stats.map((m) => m.Id)).toEqual(["m1", "m2", "m3", "m4", "m5"]);
    for (const m of stats) {
      const metric = m.MetricStat?.["Metric"] as Json;
      expect(metric["Namespace"]).toBe("AWS/SQS");
      expect(metric["MetricName"]).toBe("ApproximateNumberOfMessagesVisible");
      expect(m.ReturnData).toBe(false);
    }
  });

  it("S08 R1.2 reads the five queues in the D1 order and no other queue", () => {
    const names = alarm.Metrics.filter((m) => m.MetricStat !== undefined).map((m) => {
      const dimensions = (m.MetricStat?.["Metric"] as { Dimensions: Array<{ Name: string; Value: unknown }> }).Dimensions;
      expect(dimensions).toHaveLength(1);
      expect(dimensions[0]?.Name).toBe("QueueName");
      return dimensions[0]?.Value;
    });
    expect(names).toEqual(
      b.queues.map((q: IQueue) => b.stack.resolve(q.queueName)),
    );
    // Five distinct queues: the same queue twice would pass the line above only if the list did.
    expect(new Set(names.map((n) => JSON.stringify(n))).size).toBe(5);
    expect(b.queues.map((q: IQueue) => q.node.id)).toEqual([...FAILURE_QUEUE_IDS]);
  });

  it("S08 R1.3 reads each metric with Maximum over 300 seconds", () => {
    for (const m of alarm.Metrics.filter((x) => x.MetricStat !== undefined)) {
      expect(m.MetricStat?.["Stat"]).toBe("Maximum");
      expect(m.MetricStat?.["Period"]).toBe(300);
    }
  });

  it("S08 R1.4 alarms at >= 1 over one period and one datapoint", () => {
    expect(alarm["ComparisonOperator"]).toBe("GreaterThanOrEqualToThreshold");
    expect(alarm["Threshold"]).toBe(1);
    expect(alarm["EvaluationPeriods"]).toBe(1);
    expect(alarm["DatapointsToAlarm"]).toBe(1);
  });

  it("S08 R1.5 treats missing data as notBreaching", () => {
    expect(alarm["TreatMissingData"]).toBe("notBreaching");
  });

  it("S08 R1.6 describes the five queues and the `court check failed` log line", () => {
    const description = alarm["AlarmDescription"];
    expect(typeof description).toBe("string");
    for (const id of FAILURE_QUEUE_IDS) expect(description).toContain(id);
    expect(description).toContain("court check failed");
  });

  it("S08 R2.3 publishes to the ops topic and nothing else, on ALARM and OK only", () => {
    const topicArn = { Ref: b.topicId };
    expect(alarm["AlarmActions"]).toEqual([topicArn]);
    expect(alarm["OKActions"]).toEqual([topicArn]);
    expect(alarm["InsufficientDataActions"]).toBeUndefined();
  });

  it("S08 R2.4 adds one CloudWatch publish statement to the policy and leaves the topic and subscription unchanged", () => {
    b.template.resourceCountIs("AWS::SNS::Topic", 1);
    b.template.resourceCountIs("AWS::SNS::TopicPolicy", 1);
    b.template.resourceCountIs("AWS::SNS::Subscription", 1);
    b.template.hasResourceProperties("AWS::SNS::Subscription", {
      Protocol: "email",
      Endpoint: OPS_EMAIL,
      TopicArn: { Ref: b.topicId },
    });
    const statements = policyStatements(b.template);
    expect(statements).toHaveLength(2);
    // The TLS deny is untouched.
    expect(statements.filter((st) => st["Effect"] === "Deny")).toHaveLength(1);
    const allows = statements.filter((st) => st["Effect"] === "Allow");
    expect(allows).toHaveLength(1);
    const alarmLogicalId = Object.keys(b.template.findResources("AWS::CloudWatch::Alarm"))[0] as string;
    const allow = allows[0] as Json;
    expect(allow["Principal"]).toEqual({ Service: "cloudwatch.amazonaws.com" });
    expect(allow["Action"]).toBe("sns:Publish");
    expect(allow["Resource"]).toEqual({ Ref: b.topicId });
    expect(allow["Condition"]).toEqual({
      ArnLike: { "aws:SourceArn": { "Fn::GetAtt": [alarmLogicalId, "Arn"] } },
      StringEquals: { "aws:SourceAccount": ENV.account },
    });
  });
});
function policyStatements(template: Template): Json[] {
  const policies = Object.values(template.findResources("AWS::SNS::TopicPolicy")) as Array<{
    Properties: { PolicyDocument: { Statement: Json[] } };
  }>;
  return policies[0]?.Properties.PolicyDocument.Statement ?? [];
}
describe("S08 R3.1 Monitoring with dev's config", () => {
  it("creates no alarm", () => {
    const b = buildWithAlarm(DEV_CONFIG);
    b.template.resourceCountIs("AWS::CloudWatch::Alarm", 0);
  });
  it("S08 R2.4 adds no CloudWatch statement to the topic policy", () => {
    const b = buildWithAlarm(DEV_CONFIG);
    const statements = policyStatements(b.template);
    expect(statements).toHaveLength(1);
    expect(JSON.stringify(statements)).not.toContain("cloudwatch.amazonaws.com");
  });
});

describe("S08 Monitoring rejects a queue list that isn't five", () => {
  it.each([4, 6])("a list of %i queues fails synthesis with a message naming the count", (count: number) => {
    const ids = Array.from({ length: count }, (_v, i) => `Queue${i}`);
    expect(() => buildWithAlarm(PROD_CONFIG, ids)).toThrow(new RegExp(`\\b${count}\\b`));
  });
});
