import * as cdk from "aws-cdk-lib";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as lambdaEventSources from "aws-cdk-lib/aws-lambda-event-sources";
import { Construct } from "constructs";
import * as path from "path";

export interface TennisNotifierStackProps extends cdk.StackProps {
  /**
   * The verified SES email address to send notifications FROM.
   * Must be verified in SES before deployment.
   * In sandbox mode, recipients must also be verified.
   */
  sesFromEmail: string;
}

export class TennisNotifierStack extends cdk.Stack {
  public readonly usersTable: dynamodb.Table;
  public readonly stateTable: dynamodb.Table;
  public readonly courtCheckQueue: sqs.Queue;
  public readonly courtCheckDLQ: sqs.Queue;
  public readonly userNotificationQueue: sqs.Queue;
  public readonly userNotificationDLQ: sqs.Queue;
  public readonly orchestratorFunction: lambda.Function;
  public readonly workerFunction: lambda.Function;
  public readonly streamHandlerFunction: lambda.Function;
  public readonly notifierFunction: lambda.Function;

  constructor(scope: Construct, id: string, props: TennisNotifierStackProps) {
    super(scope, id, props);

    if (!props.sesFromEmail) {
      throw new Error("sesFromEmail is required - must be a verified SES email address");
    }

    // -------------------------------------------------------------------------
    // DynamoDB Table: user preferences
    // -------------------------------------------------------------------------

    this.usersTable = new dynamodb.Table(this, "UsersTable", {
      tableName: "tennis-court-users",
      partitionKey: {
        name: "userId",
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecovery: false, // Disabled - not needed for this use case
      removalPolicy: cdk.RemovalPolicy.RETAIN, // Don't delete user data on stack destroy
    });

    // -------------------------------------------------------------------------
    // DynamoDB Table: court availability state (for change detection)
    // -------------------------------------------------------------------------

    this.stateTable = new dynamodb.Table(this, "StateTable", {
      tableName: "tennis-court-availability-state",
      partitionKey: {
        name: "courtDate", // Format: "courtId#YYYY-MM-DD"
        type: dynamodb.AttributeType.STRING,
      },
      sortKey: {
        name: "startTime", // Format: "HH:mm"
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "ttl", // Auto-delete old records
      pointInTimeRecovery: false,
      removalPolicy: cdk.RemovalPolicy.DESTROY, // Safe to delete - just cached state
      stream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES, // Enable streams for change detection
    });

    // -------------------------------------------------------------------------
    // SQS Queues: court check queue with DLQ
    // -------------------------------------------------------------------------

    this.courtCheckDLQ = new sqs.Queue(this, "CourtCheckDLQ", {
      queueName: "tennis-court-check-dlq",
      retentionPeriod: cdk.Duration.days(14), // Keep failed messages for 14 days
    });

    this.courtCheckQueue = new sqs.Queue(this, "CourtCheckQueue", {
      queueName: "tennis-court-check-queue",
      visibilityTimeout: cdk.Duration.seconds(120), // 2x worker Lambda timeout
      receiveMessageWaitTime: cdk.Duration.seconds(20), // Long polling
      deadLetterQueue: {
        queue: this.courtCheckDLQ,
        maxReceiveCount: 3, // Retry 3 times before moving to DLQ
      },
    });

    // -------------------------------------------------------------------------
    // SQS Queues: user notification queue with DLQ
    // -------------------------------------------------------------------------

    this.userNotificationDLQ = new sqs.Queue(this, "UserNotificationDLQ", {
      queueName: "tennis-user-notification-dlq",
      retentionPeriod: cdk.Duration.days(14),
    });

    this.userNotificationQueue = new sqs.Queue(this, "UserNotificationQueue", {
      queueName: "tennis-user-notification-queue",
      visibilityTimeout: cdk.Duration.seconds(90), // 1.5x notifier Lambda timeout
      receiveMessageWaitTime: cdk.Duration.seconds(20), // Long polling
      deadLetterQueue: {
        queue: this.userNotificationDLQ,
        maxReceiveCount: 3,
      },
    });

    // -------------------------------------------------------------------------
    // Lambda Function: orchestrator
    // -------------------------------------------------------------------------

    this.orchestratorFunction = new lambda.Function(this, "OrchestratorFunction", {
      functionName: "tennis-orchestrator",
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: 256,
      timeout: cdk.Duration.seconds(60),
      code: lambda.Code.fromAsset(path.join(__dirname, "../../lambda"), {
        exclude: ["tests", "*.test.ts", "jest.config.ts", "jest.setup.ts", "tsconfig.json"],
      }),
      handler: "dist/src/orchestrator.handler",
      environment: {
        COURT_CHECK_QUEUE_URL: this.courtCheckQueue.queueUrl,
      },
    });

    // Grant orchestrator permission to send messages to court check queue
    this.courtCheckQueue.grantSendMessages(this.orchestratorFunction);

    // -------------------------------------------------------------------------
    // Lambda Function: worker
    // -------------------------------------------------------------------------

    this.workerFunction = new lambda.Function(this, "WorkerFunction", {
      functionName: "tennis-worker",
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: 512,
      timeout: cdk.Duration.seconds(60),
      code: lambda.Code.fromAsset(path.join(__dirname, "../../lambda"), {
        exclude: ["tests", "*.test.ts", "jest.config.ts", "jest.setup.ts", "tsconfig.json"],
      }),
      handler: "dist/src/worker.handler",
      environment: {
        DYNAMODB_STATE_TABLE_NAME: this.stateTable.tableName,
      },
      // Note: Removed reservedConcurrentExecutions to avoid account limits
      // SQS batchSize=1 will naturally limit concurrency
    });

    // Grant worker permission to write to state table
    this.stateTable.grantReadWriteData(this.workerFunction);

    // Connect worker to SQS queue
    this.workerFunction.addEventSource(
      new lambdaEventSources.SqsEventSource(this.courtCheckQueue, {
        batchSize: 1, // Process one court at a time (each court fetches 7 days)
        reportBatchItemFailures: true, // Enable partial batch failures
      })
    );

    // -------------------------------------------------------------------------
    // Lambda Function: stream-handler
    // -------------------------------------------------------------------------

    this.streamHandlerFunction = new lambda.Function(this, "StreamHandlerFunction", {
      functionName: "tennis-stream-handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: 512,
      timeout: cdk.Duration.seconds(60),
      code: lambda.Code.fromAsset(path.join(__dirname, "../../lambda"), {
        exclude: ["tests", "*.test.ts", "jest.config.ts", "jest.setup.ts", "tsconfig.json"],
      }),
      handler: "dist/src/stream-handler.handler",
      environment: {
        DYNAMODB_TABLE_NAME: this.usersTable.tableName,
        USER_NOTIFICATION_QUEUE_URL: this.userNotificationQueue.queueUrl,
      },
    });

    // Grant stream handler permission to read from users table
    this.usersTable.grantReadData(this.streamHandlerFunction);

    // Grant stream handler permission to send messages to notification queue
    this.userNotificationQueue.grantSendMessages(this.streamHandlerFunction);

    // Connect stream handler to DynamoDB Stream
    this.streamHandlerFunction.addEventSource(
      new lambdaEventSources.DynamoEventSource(this.stateTable, {
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 100, // Process up to 100 records at once
        bisectBatchOnError: true, // Split batch on error for better error handling
        retryAttempts: 2,
      })
    );

    // -------------------------------------------------------------------------
    // Lambda Function: notifier
    // -------------------------------------------------------------------------

    this.notifierFunction = new lambda.Function(this, "NotifierFunction", {
      functionName: "tennis-notifier",
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: 512,
      timeout: cdk.Duration.seconds(60),
      code: lambda.Code.fromAsset(path.join(__dirname, "../../lambda"), {
        exclude: ["tests", "*.test.ts", "jest.config.ts", "jest.setup.ts", "tsconfig.json"],
      }),
      handler: "dist/src/notifier.handler",
      environment: {
        DYNAMODB_TABLE_NAME: this.usersTable.tableName,
        DYNAMODB_STATE_TABLE_NAME: this.stateTable.tableName,
        SES_DEFAULT_SENDER: props.sesFromEmail,
      },
    });

    // Grant notifier permission to read from users table
    this.usersTable.grantReadData(this.notifierFunction);

    // Grant notifier permission to write to users table (update lastNotifiedSlots)
    this.usersTable.grantWriteData(this.notifierFunction);

    // Grant notifier permission to read from state table
    this.stateTable.grantReadData(this.notifierFunction);

    // Grant notifier permission to send emails via SES
    this.notifierFunction.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: ["*"],
        conditions: {
          StringLike: {
            "ses:FromAddress": "*",
          },
        },
      })
    );

    // Connect notifier to SQS queue
    this.notifierFunction.addEventSource(
      new lambdaEventSources.SqsEventSource(this.userNotificationQueue, {
        batchSize: 10, // Process up to 10 users at once
        reportBatchItemFailures: true,
      })
    );

    // -------------------------------------------------------------------------
    // EventBridge Rule: scheduled polling (7am-11pm, every 15 minutes)
    // -------------------------------------------------------------------------

    const every15MinRule = new events.Rule(this, "Every15MinutesRule", {
      ruleName: "tennis-orchestrator-every-15min",
      description: "Trigger tennis court orchestrator every 15 minutes (7am-11pm)",
      schedule: events.Schedule.expression("cron(0,15,30,45 7-23 * * ? *)"),
    });

    every15MinRule.addTarget(
      new targets.LambdaFunction(this.orchestratorFunction, {
        retryAttempts: 2,
      })
    );

    // -------------------------------------------------------------------------
    // Outputs
    // -------------------------------------------------------------------------

    new cdk.CfnOutput(this, "UsersTableName", {
      value: this.usersTable.tableName,
      description: "DynamoDB table name for user preferences",
    });

    new cdk.CfnOutput(this, "StateTableName", {
      value: this.stateTable.tableName,
      description: "DynamoDB table name for availability state tracking",
    });

    new cdk.CfnOutput(this, "CourtCheckQueueUrl", {
      value: this.courtCheckQueue.queueUrl,
      description: "SQS queue URL for court check messages",
    });

    new cdk.CfnOutput(this, "UserNotificationQueueUrl", {
      value: this.userNotificationQueue.queueUrl,
      description: "SQS queue URL for user notification messages",
    });

    new cdk.CfnOutput(this, "OrchestratorFunctionName", {
      value: this.orchestratorFunction.functionName,
      description: "Orchestrator Lambda function name",
    });

    new cdk.CfnOutput(this, "WorkerFunctionName", {
      value: this.workerFunction.functionName,
      description: "Worker Lambda function name",
    });

    new cdk.CfnOutput(this, "StreamHandlerFunctionName", {
      value: this.streamHandlerFunction.functionName,
      description: "Stream handler Lambda function name",
    });

    new cdk.CfnOutput(this, "NotifierFunctionName", {
      value: this.notifierFunction.functionName,
      description: "Notifier Lambda function name",
    });

    new cdk.CfnOutput(this, "FunctionArn", {
      value: this.notifierFunction.functionArn,
      description: "Lambda function ARN",
    });
  }
}
