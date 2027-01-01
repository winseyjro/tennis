import path from "node:path";
import { type CfnElement, Duration, Stack, TimeZone, Validations } from "aws-cdk-lib";
import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { FilterCriteria, FilterRule, StartingPosition } from "aws-cdk-lib/aws-lambda";
import { DynamoEventSource, SqsDlq, SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { ContextAttribute, Schedule, ScheduleExpression, ScheduleTargetInput } from "aws-cdk-lib/aws-scheduler";
import { LambdaInvoke } from "aws-cdk-lib/aws-scheduler-targets";
import { type IQueue, Queue, QueueEncryption, type QueueProps } from "aws-cdk-lib/aws-sqs";
import { Construct } from "constructs";
import type { StageConfig } from "../config";
import type { SesSending } from "./EmailSending";
import { REPO_ROOT, TennisFunction } from "./TennisFunction";

export interface NotificationEngineProps {
  readonly config: StageConfig;
  /** From the same stage's StatefulStack, so every reference to it is a weak cross-stack reference (design D21). */
  readonly courtAvailability: ITableV2;
  /** S07: its stream is SubscriptionSync's event source. Same weak-reference rule as courtAvailability. */
  readonly userPreferences: ITableV2;
  /** S07: the table SubscriptionSync reconciles (DATA_MODEL.md AP-12, AP-13). */
  readonly courtSubscription: ITableV2;
  /** S06: the table the Notifier reads (AP-07) and writes (AP-08). */
  readonly notificationHistory: ITableV2;
  /** S06: SENDER_ADDRESS, SES_CONFIGURATION_SET and the SES grant (R10.4). An interface, for the construct lint rules. */
  readonly email: SesSending;
  /**
   * S13 D14: the only addresses the Notifier may email, or null for anyone. Passed by AppStack from the stage's
   * config, so the guard's input is explicit at the call site.
   */
  readonly allowedRecipients: readonly string[] | null;
  /**
   * S13 Q8, D15: the Notifier's SITE_URL, the base of the alert email's alerts link. A full `https://` URL with no
   * trailing slash, which the Notifier checks at cold start. AppStack builds it from the stage's siteDomain.
   */
  readonly siteUrl: string;
}

/** Absolute entry path for a backend entrypoint, e.g. entry("engine/worker"). */
export function entry(name: string): string {
  return path.join(REPO_ROOT, "backend", "src", "entrypoints", `${name}.ts`);
}

/** Failure queues keep messages longer than any source queue, because a moved message keeps its enqueue time (§6.4). */
const FAILURE_RETENTION: Duration = Duration.days(14);

/**
 * The polling path (INFRASTRUCTURE.md §6.4, design D22): schedule → orchestrator → court-check queue → worker →
 * CourtAvailability → stream → stream-handler. S05 added the ReleaseWindow schedule, and S07 the UserPreferences stream
 * → subscription-sync → CourtSubscription path; S06 the stream handler's lookup → UserNotificationQueue → notifier
 * → SES path.
 *
 * Construct IDs are part of every logical ID and are never renamed (D2): a rename would replace the resource, and for
 * the stream mapping would restart it at LATEST and drop changes made in between.
 */
export class NotificationEngine extends Construct {
  /**
   * The five failure queues in S08 D1's order: CourtCheckDlq, ScheduleDlq, StreamHandlerFailures, SyncFailures,
   * UserNotificationDlq. Monitoring builds its one alarm over them (S08 D2).
   */
  readonly failureQueues: readonly IQueue[];

  // `config` is part of the design's binding props (and DataTables takes it the same way) so callers pass the stage
  // without a later signature change; the alarm gate lives in Monitoring (S08 D2), so the engine doesn't read it.
  // eslint-disable-next-line awscdk/no-unused-props
  constructor(scope: Construct, id: string, props: NotificationEngineProps) {
    super(scope, id);
    const table = props.courtAvailability;

    // --- Queues (§6.4). SQS_MANAGED is the default, set explicitly so a later default change can't drop SSE.
    const courtCheckDlq = this.queue("CourtCheckDlq", { retentionPeriod: FAILURE_RETENTION });
    const courtCheckQueue = this.queue("CourtCheckQueue", {
      // Lambda rejects a mapping whose visibility is shorter than the function timeout; AWS recommends 6×. With
      // 180 s, (5 − 1) × 180 s stays under the worker's 15 min stale age, so every retry still runs the check.
      visibilityTimeout: Duration.seconds(180),
      // A court check older than one polling cycle is stale. 1 h > 5 × 180 s, so a message that keeps failing
      // reaches the DLQ before it expires (S02 D29, fixed in S05).
      retentionPeriod: Duration.hours(1),
      deadLetterQueue: { queue: courtCheckDlq, maxReceiveCount: 5 },
    });
    const scheduleDlq = this.queue("ScheduleDlq", { retentionPeriod: FAILURE_RETENTION });
    const streamFailures = this.queue("StreamHandlerFailures", { retentionPeriod: FAILURE_RETENTION });
    // S07 (D15, D19). Created after the S05 queues so none of their logical IDs move.
    const syncFailures = this.queue("SyncFailures", { retentionPeriod: FAILURE_RETENTION });

    // cdk-nag only treats a queue as a DLQ when a redrive policy or a Lambda DeadLetterConfig points at it, so these
    // failure destinations (a Scheduler DLQ and two stream on-failure destinations) are reported as lacking one.
    for (const [queue, what] of [
      [scheduleDlq, "the dead-letter queue of the Every15Minutes and ReleaseWindow schedules"],
      [streamFailures, "the stream-handler event source mapping's on-failure destination"],
      [syncFailures, "the subscription-sync event source mapping's on-failure destination"],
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
      // 7 parallel fetches, each with Better's 10 s client timeout, plus DynamoDB writes (S05 D2).
      timeout: Duration.seconds(30),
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
    // AP-01 (Query), AP-02 (PutItem) and AP-03 (UpdateItem, closing a vanished slot).
    table.grant(worker.fn, "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem");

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
        // One run's writes take about 10–15 s, so they usually land in one batch and AP-04 queues each user once per
        // run instead of once per court (S06 R4.10, D4).
        maxBatchingWindow: Duration.seconds(30),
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

    // One target definition for both schedules, so their role, retry policy, DLQ and input can't drift apart (S05 D19).
    const orchestratorTarget = (): LambdaInvoke =>
      new LambdaInvoke(orchestrator.fn, {
        role: schedulerRole,
        retryAttempts: 2,
        // A late poll is worthless once the next one is due. ReleaseWindow keeps this too, although a retried 22:00
        // run could land after 22:05: retries follow only a failed invoke, and a duplicate run rewrites the same state.
        maxEventAge: Duration.minutes(10),
        deadLetterQueue: scheduleDlq,
        // Logged by the orchestrator, so each run's logs match their schedule slot.
        input: ScheduleTargetInput.fromObject({ scheduledTime: ContextAttribute.scheduledTime }),
      });

    new Schedule(this, "Every15Minutes", {
      // Europe/London so polling follows local booking hours across clock changes. 22:00–22:59 is left to the
      // ReleaseWindow schedule, so the orchestrator is never invoked twice for the same minute.
      schedule: ScheduleExpression.cron({ minute: "0/15", hour: "7-21,23", timeZone: TimeZone.EUROPE_LONDON }),
      target: orchestratorTarget(),
    });

    new Schedule(this, "ReleaseWindow", {
      // 22:00 London is Better's release time for the next day's slots; 22:05 catches a late release.
      schedule: ScheduleExpression.cron({ minute: "0,5,15,30,45", hour: "22", timeZone: TimeZone.EUROPE_LONDON }),
      target: orchestratorTarget(),
    });

    // LambdaInvoke always grants through fn.grantInvoke, which adds `<function ARN>:*` next to the ARN. The policy
    // exists only once the schedules have bound their targets, so the acknowledgement comes after the last schedule.
    const schedulerPolicy = schedulerRole.node.tryFindChild("DefaultPolicy");
    if (schedulerPolicy === undefined) throw new Error("Scheduler role has no DefaultPolicy");
    const orchestratorId = stack.getLogicalId(orchestrator.fn.node.defaultChild as CfnElement);
    Validations.of(schedulerPolicy).acknowledge({
      id: `AwsSolutions-IAM5[Resource::<${orchestratorId}.Arn>:*]`,
      reason:
        "LambdaInvoke grants lambda:InvokeFunction on the orchestrator's ARN and `<ARN>:*`. The wildcard only matches " +
        "versions and aliases of that one function, so it grants nothing beyond invoking the orchestrator (design D23).",
    });

    // --- Subscription sync (S07 D15–D19): UserPreferences stream → SubscriptionSync → CourtSubscription. Added after
    // the schedules so every S05 construct, and so every S05 logical ID, stays where it was.
    const subscriptionSync = new TennisFunction(this, "SubscriptionSync", {
      entry: entry("engine/subscription-sync"),
      // A full replacement at the row cap can need about 60 s of batch-write backoff (S07 D17).
      timeout: Duration.seconds(60),
      environment: { COURT_SUBSCRIPTION_TABLE: props.courtSubscription.tableName },
    });

    // Hand-written, because courtSubscription.grant would add <arn>/index/* whenever the table has an index (S07 D18).
    // AP-13 writes through BatchWriteItem; AP-12 reads the user's keys through the one index it needs. The index name
    // matches DataTables and courtSubscriptionKeys.ts, which NotificationEngine.test.ts checks.
    subscriptionSync.fn.addToRolePolicy(
      new PolicyStatement({ actions: ["dynamodb:BatchWriteItem"], resources: [props.courtSubscription.tableArn] }),
    );
    subscriptionSync.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ["dynamodb:Query"],
        resources: [`${props.courtSubscription.tableArn}/index/SubscriptionsByUser`],
      }),
    );

    // No grant on the UserPreferences table itself: the event source grants only the stream read (S07 R13.5).
    subscriptionSync.fn.addEventSource(
      new DynamoEventSource(props.userPreferences, {
        // Unlike slot changes, a missed preference change means a user silently gets no alerts, so start from the
        // oldest record still in the stream.
        startingPosition: StartingPosition.TRIM_HORIZON,
        // No filter: every INSERT, MODIFY and REMOVE changes the user's rows.
        batchSize: 10,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        retryAttempts: 5,
        maxRecordAge: Duration.hours(24),
        // Keeps each user's changes in stream order across batches (S07 D16).
        parallelizationFactor: 1,
        onFailure: new SqsDlq(syncFailures),
      }),
    );

    // --- User notification (S06 D24, D25): stream handler → UserNotificationQueue. Added after the subscription-sync
    // block so every S05 and S07 logical ID stays where it was (S06 R11.9).
    const userNotificationDlq = this.queue("UserNotificationDlq", { retentionPeriod: FAILURE_RETENTION });
    const userNotificationQueue = this.queue("UserNotificationQueue", {
      // 6 × the notifier's 30 s timeout, as AWS recommends for an SQS-mapped function.
      visibilityTimeout: Duration.seconds(180),
      // 4 days > 5 × 180 s, so a message that fails on every receive reaches the DLQ before it expires (S06 R11.6).
      retentionPeriod: Duration.days(4),
      deadLetterQueue: { queue: userNotificationDlq, maxReceiveCount: 5 },
    });

    // AP-04 and the enqueue (S06 R11.7, R12.1).
    streamHandler.fn.addEnvironment("COURT_SUBSCRIPTION_TABLE", props.courtSubscription.tableName);
    streamHandler.fn.addEnvironment("USER_NOTIFICATION_QUEUE_URL", userNotificationQueue.queueUrl);
    // Hand-written for the same reason as SubscriptionSync's: courtSubscription.grant would add <arn>/index/*, and AP-04
    // queries the table's own key, so it needs no index (S06 D25).
    streamHandler.fn.addToRolePolicy(
      new PolicyStatement({ actions: ["dynamodb:Query"], resources: [props.courtSubscription.tableArn] }),
    );
    // SendMessageBatch is authorised by sqs:SendMessage, and the URL comes from env (as the orchestrator's grant).
    userNotificationQueue.grant(streamHandler.fn, "sqs:SendMessage");

    // S14 D2: SubscriptionSync also enqueues the welcome email on a user's first subscription. It is wired here
    // because the queue is created after SubscriptionSync; addEnvironment and grant keep every existing ID in place.
    subscriptionSync.fn.addEnvironment("USER_NOTIFICATION_QUEUE_URL", userNotificationQueue.queueUrl);
    userNotificationQueue.grant(subscriptionSync.fn, "sqs:SendMessage");

    // S08 D1, D2: the order is the alarm's metric order (m1 to m5), so it is fixed here and pinned by the engine test.
    this.failureQueues = [courtCheckDlq, scheduleDlq, streamFailures, syncFailures, userNotificationDlq];

    // --- Notifier (S06 D24, D25): UserNotificationQueue → Notifier → SES, AP-05 to AP-08.
    const notifier = new TennisFunction(this, "Notifier", {
      entry: entry("engine/notifier"),
      // A batch of 10 sends paced 1 s apart for the SES sandbox takes about 10 s (S06 R6.12).
      timeout: Duration.seconds(30),
      environment: {
        USER_PREFERENCES_TABLE: props.userPreferences.tableName,
        COURT_AVAILABILITY_TABLE: table.tableName,
        NOTIFICATION_HISTORY_TABLE: props.notificationHistory.tableName,
        SENDER_ADDRESS: props.email.senderAddress,
        SES_CONFIGURATION_SET: props.email.configurationSetName,
        // Only when there is a list: an unset variable means no guard, and NotifierEnv rejects an empty one (S13 R6.2,
        // R6.3), so prod's template has no such key at all.
        ...(props.allowedRecipients === null ? {} : { ALLOWED_RECIPIENTS: props.allowedRecipients.join(",") }),
        SITE_URL: props.siteUrl,
      },
    });
    // None of these three tables has an index, so table.grant adds no index/* resource (S06 R12.2, R12.3).
    props.userPreferences.grant(notifier.fn, "dynamodb:GetItem"); // AP-05
    table.grant(notifier.fn, "dynamodb:Query"); // AP-06
    props.notificationHistory.grant(notifier.fn, "dynamodb:Query", "dynamodb:PutItem"); // AP-07, AP-08
    props.email.grantSend(notifier.fn); // S06 R10.4
    notifier.fn.addEventSource(
      new SqsEventSource(userNotificationQueue, {
        batchSize: 10,
        reportBatchItemFailures: true,
        // Pacing holds only within one container, so the cap on containers bounds the total send rate: 2 containers at
        // one send per SEND_INTERVAL_MS (150 ms) is about 13.3 a second, under the production quota of 14 (S14 Q8), so
        // no throttle is expected. Raising this means working out SEND_INTERVAL_MS again. No batching window: it would
        // only add latency (S06 D24).
        maxConcurrency: 2,
      }),
    );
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
