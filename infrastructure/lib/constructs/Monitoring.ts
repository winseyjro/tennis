import { Duration, Stack } from "aws-cdk-lib";
import { Alarm, ComparisonOperator, MathExpression, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import { Effect, PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { type ITopic, Topic } from "aws-cdk-lib/aws-sns";
import type { IQueue } from "aws-cdk-lib/aws-sqs";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

export interface MonitoringProps {
  readonly config: StageConfig;
}

/** The engine exposes exactly this many failure queues (S08 D1); the alarm sums them. */
const FAILURE_QUEUE_COUNT = 5;

/**
 * The stage's ops topic (S06 R10.6, D5) and its one alarm, on the five failure queues (S08 D1). The construct ID
 * `Monitoring` and the topic's `OpsTopic` are part of its logical ID; the alarm is added without renaming either.
 */
export class Monitoring extends Construct {
  /** S06 creates the topic for SES events; the S08 alarm publishes to it (Q5). */
  readonly opsTopic: ITopic;
  private readonly config: StageConfig;

  constructor(scope: Construct, id: string, props: MonitoringProps) {
    super(scope, id);
    this.config = props.config;
    // Unencrypted: CloudWatch alarms (S08) can't publish to an aws/sns-encrypted topic, and a customer-managed key
    // costs about $1 a month (INFRASTRUCTURE.md §6.7). enforceSSL adds the TLS-only deny and satisfies
    // AwsSolutions-SNS3.
    const topic = new Topic(this, "OpsTopic", { enforceSSL: true });
    // null means nobody has supplied an address yet, so no placeholder mailbox is ever subscribed (D5).
    if (props.config.opsEmail !== null) topic.addSubscription(new EmailSubscription(props.config.opsEmail));
    this.opsTopic = topic;
  }

  /**
   * Adds the one "a failure queue holds a message" alarm (S08 D1, D2). It is a method because the queues belong to the
   * engine, which is built after this construct. Does nothing unless the stage has alarms on (D3).
   */
  addFailureQueueAlarm(queues: readonly IQueue[]): void {
    if (!this.config.alarms) return;
    // Checked after the gate so dev never fails on it. A sixth queue added later must not be left out of the sum.
    if (queues.length !== FAILURE_QUEUE_COUNT) {
      throw new Error(`expected ${FAILURE_QUEUE_COUNT} failure queues, got ${queues.length}`);
    }
    const period = Duration.minutes(5);
    const usingMetrics: Record<string, ReturnType<IQueue["metricApproximateNumberOfMessagesVisible"]>> = {};
    queues.forEach((queue: IQueue, index: number) => {
      // Maximum, so a message that appears and is read within the period still counts.
      usingMetrics[`m${index + 1}`] = queue.metricApproximateNumberOfMessagesVisible({ statistic: "Maximum", period });
    });
    // One alarm over the sum gives one email for one cause; five alarms would email five times for a burst (D1).
    const total = new MathExpression({
      expression: `SUM([${Object.keys(usingMetrics).join(",")}])`,
      usingMetrics,
      period,
    });
    const alarm = new Alarm(this, "FailureQueueAlarm", {
      metric: total,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      threshold: 1,
      evaluationPeriods: 1,
      datapointsToAlarm: 1,
      // An empty, idle queue stops reporting, so missing data is the normal state; breaching would alarm every quiet
      // night, and a queue holding a message keeps reporting (D4).
      treatMissingData: TreatMissingData.NOT_BREACHING,
      alarmDescription:
        "A failure queue holds a message: CourtCheckDlq, ScheduleDlq, StreamHandlerFailures, SyncFailures or " +
        "UserNotificationDlq. Read that queue, and search the worker's log group for `court check failed`.",
    });
    // Needed because the topic has an explicit policy (enforceSSL's TLS deny, S06's SES allow), and once a topic has
    // one, CloudWatch has no publish permission: the S08 dev test (task 5.1) failed with "CloudWatch Alarms is not
    // authorized to perform: SNS:Publish". Scoped to this alarm and this account, so no other alarm can publish.
    this.opsTopic.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal("cloudwatch.amazonaws.com")],
        actions: ["sns:Publish"],
        resources: [this.opsTopic.topicArn],
        conditions: {
          ArnLike: { "aws:SourceArn": alarm.alarmArn },
          StringEquals: { "aws:SourceAccount": Stack.of(this).account },
        },
      }),
    );
    // The same action on ALARM and OK, and none on insufficient data: that state is routine for an idle queue (D1).
    const action = new SnsAction(this.opsTopic);
    alarm.addAlarmAction(action);
    alarm.addOkAction(action);
  }
}
