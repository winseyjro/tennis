import path from "node:path";
import { type CfnElement, Duration, Stack, TimeZone, Validations } from "aws-cdk-lib";
import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import { Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { FilterCriteria, FilterRule, StartingPosition } from "aws-cdk-lib/aws-lambda";
import { DynamoEventSource, SqsDlq, SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { ContextAttribute, Schedule, ScheduleExpression, ScheduleTargetInput } from "aws-cdk-lib/aws-scheduler";
import { LambdaInvoke } from "aws-cdk-lib/aws-scheduler-targets";
import { Queue, QueueEncryption, type QueueProps } from "aws-cdk-lib/aws-sqs";
import { Construct } from "constructs";
import type { StageConfig } from "../config";
import { REPO_ROOT, TennisFunction } from "./TennisFunction";

export interface NotificationEngineProps {
  readonly config: StageConfig;
  /** From the same stage's StatefulStack, so every reference to it is a weak cross-stack reference (design D21). */
  readonly courtAvailability: ITableV2;
}

/** Absolute entry path for a backend entrypoint, e.g. entry("engine/worker"). */
export function entry(name: string): string {
  return path.join(REPO_ROOT, "backend", "src", "entrypoints", `${name}.ts`);
}

/** Failure queues keep messages longer than any source queue, because a moved message keeps its enqueue time (§6.4). */
const FAILURE_RETENTION: Duration = Duration.days(14);

/**
 * The polling path (INFRASTRUCTURE.md §6.4, design D22): schedule → orchestrator → court-check queue → worker →
 * CourtAvailability → stream → stream-handler. S05 adds the ReleaseWindow schedule and S06 the notifier here.
 *
 * Construct IDs are part of every logical ID and are never renamed (D2): a rename would replace the resource, and for
 * the stream mapping would restart it at LATEST and drop changes made in between.
 */
export class NotificationEngine extends Construct {
  // `config` is part of the design's binding props (and DataTables takes it the same way) so S08 can read
  // `config.alarms` here without changing every caller; nothing on the S02 path depends on the stage yet.
  // eslint-disable-next-line awscdk/no-unused-props
  constructor(scope: Construct, id: string, props: NotificationEngineProps) {
    super(scope, id);
    const table = props.courtAvailability;

    // --- Queues (§6.4). SQS_MANAGED is the default, set explicitly so a later default change can't drop SSE.
    const courtCheckDlq = this.queue("CourtCheckDlq", { retentionPeriod: FAILURE_RETENTION });
    // D29: these §6.4 values let a message that keeps failing expire (1 h) before its 5th receive, so it never reaches
    // the DLQ. Kept in S02 on purpose; S05/S08 fix it.
    const courtCheckQueue = this.queue("CourtCheckQueue", {
      // Lambda rejects a mapping whose visibility is shorter than the function timeout; AWS recommends 6×.
      visibilityTimeout: Duration.seconds(1080),
      // A court check older than one polling cycle is stale.
      retentionPeriod: Duration.hours(1),
      deadLetterQueue: { queue: courtCheckDlq, maxReceiveCount: 5 },
    });
    const scheduleDlq = this.queue("ScheduleDlq", { retentionPeriod: FAILURE_RETENTION });
    const streamFailures = this.queue("StreamHandlerFailures", { retentionPeriod: FAILURE_RETENTION });

    // cdk-nag only treats a queue as a DLQ when a redrive policy or a Lambda DeadLetterConfig points at it, so these
    // two failure destinations (a Scheduler DLQ and a stream on-failure destination) are reported as lacking one.
    for (const [queue, what] of [
      [scheduleDlq, "the Every15Minutes schedule's dead-letter queue"],
      [streamFailures, "the stream-handler event source mapping's on-failure destination"],
    ] as const) {
      Validations.of(queue).acknowledge({
        id: "AwsSolutions-SQS3",
        reason:
          `This queue is ${what}: it is itself where failed events go, so a DLQ of its own would only hold failures ` +
          "of failures. cdk-nag 3.1.0 can't see that role (design D23).",
      });
    }

    // --- Functions (§5, §6.4). Environment holds exactly what each function's backend env schema reads (R10.2).
    const orchestrator = new TennisFunction(this, "Orchestrator", {
      entry: entry("engine/orchestrator"),
      timeout: Duration.seconds(10),
      environment: { COURT_CHECK_QUEUE_URL: courtCheckQueue.queueUrl },
    });
    // Scheduler invokes Lambda asynchronously, so Lambda's own async retries (default 2) would rerun a failed poll
    // minutes later, close to the next scheduled one (§12 item 4, D2). Scheduler's retry policy covers failed invokes.
    orchestrator.fn.configureAsyncInvoke({ retryAttempts: 0 });

    const worker = new TennisFunction(this, "Worker", {
      entry: entry("engine/worker"),
      timeout: Duration.seconds(180),
      environment: { COURT_AVAILABILITY_TABLE: table.tableName },
    });

    const streamHandler = new TennisFunction(this, "StreamHandler", {
      entry: entry("engine/stream-handler"),
      timeout: Duration.seconds(10),
    });

    // --- Grants (§7). Exact actions only; no grant*Data helpers, which add Scan, BatchGetItem and index ARNs.
    // SendMessageBatch is authorised by sqs:SendMessage and the URL comes from env, so grantSendMessages's
    // GetQueueAttributes and GetQueueUrl aren't needed.
    courtCheckQueue.grant(orchestrator.fn, "sqs:SendMessage");
    // AP-01 (Query) and AP-02 (PutItem). UpdateItem arrives with AP-03 in S05.
    table.grant(worker.fn, "dynamodb:Query", "dynamodb:PutItem");

    // --- Event sources (§6.4). Consume, stream-read and failure-destination grants come from these classes.
    worker.fn.addEventSource(
      new SqsEventSource(courtCheckQueue, {
        batchSize: 1,
        reportBatchItemFailures: true,
        // Caps parallel load on Better and cost without reserving concurrency.
        maxConcurrency: 2,
      }),
    );

    streamHandler.fn.addEventSource(
      new DynamoEventSource(table, {
        // Old slot changes are worthless; TRIM_HORIZON would replay up to 24 h of them on the first deploy.
        startingPosition: StartingPosition.LATEST,
        // DATA_MODEL.md §5: only INSERT or MODIFY whose new image is open. TTL deletions and closings never invoke.
        filters: [
          FilterCriteria.filter({
            eventName: FilterRule.or("INSERT", "MODIFY"),
            dynamodb: { NewImage: { available: { BOOL: FilterRule.isEqual(true) } } },
          }),
        ],
        batchSize: 100,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        // Both default to -1 (unlimited): one bad record would then block its shard for the 24 h stream retention.
        retryAttempts: 2,
        maxRecordAge: Duration.hours(1),
        parallelizationFactor: 1,
        onFailure: new SqsDlq(streamFailures),
      }),
    );

    // --- Schedule (§6.4, D2). The role is created here rather than by LambdaInvoke, so it has a fixed path inside the
    // engine and its acknowledgement doesn't depend on CDK's hashed SchedulerRoleForTarget-<hash> ID. The trust
    // conditions are the ones LambdaInvoke would add (confused-deputy protection, §7, §12 item 5).
    const stack = Stack.of(this);
    const schedulerRole = new Role(this, "SchedulerRole", {
      assumedBy: new ServicePrincipal("scheduler.amazonaws.com", {
        conditions: {
          StringEquals: {
            "aws:SourceAccount": stack.account,
            "aws:SourceArn": stack.formatArn({
              service: "scheduler",
              resource: "schedule-group",
              resourceName: "default",
            }),
          },
        },
      }),
    });

    new Schedule(this, "Every15Minutes", {
      // Europe/London so polling follows local booking hours across clock changes. 22:00–22:59 is left to S05's
      // ReleaseWindow schedule, so the orchestrator is never invoked twice for the same minute.
      schedule: ScheduleExpression.cron({ minute: "0/15", hour: "7-21,23", timeZone: TimeZone.EUROPE_LONDON }),
      target: new LambdaInvoke(orchestrator.fn, {
        role: schedulerRole,
        retryAttempts: 2,
        // A late poll is worthless once the next one is due.
        maxEventAge: Duration.minutes(10),
        deadLetterQueue: scheduleDlq,
        // Logged by the orchestrator, so each run's logs match their schedule slot.
        input: ScheduleTargetInput.fromObject({ scheduledTime: ContextAttribute.scheduledTime }),
      }),
    });

    // LambdaInvoke always grants through fn.grantInvoke, which adds `<function ARN>:*` next to the ARN. The policy
    // exists only once the schedule has bound its target, so the acknowledgement comes after the schedule.
    const schedulerPolicy = schedulerRole.node.tryFindChild("DefaultPolicy");
    if (schedulerPolicy === undefined) throw new Error("Scheduler role has no DefaultPolicy");
    const orchestratorId = stack.getLogicalId(orchestrator.fn.node.defaultChild as CfnElement);
    Validations.of(schedulerPolicy).acknowledge({
      id: `AwsSolutions-IAM5[Resource::<${orchestratorId}.Arn>:*]`,
      reason:
        "LambdaInvoke grants lambda:InvokeFunction on the orchestrator's ARN and `<ARN>:*`. The wildcard only matches " +
        "versions and aliases of that one function, so it grants nothing beyond invoking the orchestrator (design D23).",
    });
  }

  private queue(id: string, props: QueueProps): Queue {
    return new Queue(this, id, {
      ...props,
      encryption: QueueEncryption.SQS_MANAGED,
      // Adds the queue policy that denies requests without TLS (AwsSolutions-SQS4).
      enforceSSL: true,
    });
  }
}
