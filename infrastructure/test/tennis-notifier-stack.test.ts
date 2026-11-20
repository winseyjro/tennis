import * as cdk from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { TennisNotifierStack } from "../lib/tennis-notifier-stack";

describe("TennisNotifierStack", () => {
  let app: cdk.App;
  let stack: TennisNotifierStack;
  let template: Template;

  beforeEach(() => {
    app = new cdk.App();
    stack = new TennisNotifierStack(app, "TestStack", {
      env: { region: "eu-west-1", account: "123456789012" },
      sesFromEmail: "test@example.com",
    });
    template = Template.fromStack(stack);
  });

  // -------------------------------------------------------------------------
  // DynamoDB Table
  // -------------------------------------------------------------------------

  test("creates DynamoDB table with correct configuration", () => {
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "tennis-court-users",
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: [
        {
          AttributeName: "userId",
          KeyType: "HASH",
        },
      ],
      AttributeDefinitions: [
        {
          AttributeName: "userId",
          AttributeType: "S",
        },
      ],
      PointInTimeRecoverySpecification: {
        PointInTimeRecoveryEnabled: false,
      },
    });
  });

  test("table has RETAIN deletion policy", () => {
    template.hasResource("AWS::DynamoDB::Table", {
      DeletionPolicy: "Retain",
      UpdateReplacePolicy: "Retain",
    });
  });

  // -------------------------------------------------------------------------
  // Lambda Function
  // -------------------------------------------------------------------------

  test("creates Lambda function with correct runtime and configuration", () => {
    template.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "tennis-court-notifier",
      Runtime: Match.stringLikeRegexp("nodejs.*"), // NODEJS_LATEST resolves at synth time
      MemorySize: 512,
      Timeout: 60,
      Environment: {
        Variables: {
          DYNAMODB_TABLE_NAME: Match.anyValue(),
        },
      },
    });
  });

  test("Lambda has DynamoDB read permissions", () => {
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith([
              "dynamodb:BatchGetItem",
              "dynamodb:GetRecords",
              "dynamodb:GetShardIterator",
              "dynamodb:Query",
              "dynamodb:GetItem",
              "dynamodb:Scan",
            ]),
            Effect: "Allow",
            Resource: Match.anyValue(),
          }),
        ]),
      },
    });
  });

  test("Lambda has SES send permissions", () => {
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: ["ses:SendEmail", "ses:SendRawEmail"],
            Effect: "Allow",
            Resource: "*",
          }),
        ]),
      },
    });
  });

  // -------------------------------------------------------------------------
  // EventBridge Rule
  // -------------------------------------------------------------------------

  test("creates single EventBridge rule for 15-minute intervals (7am-11pm)", () => {
    template.hasResourceProperties("AWS::Events::Rule", {
      Name: "tennis-notifier-every-15min",
      ScheduleExpression: "cron(0,15,30,45 7-23 * * ? *)",
      State: "ENABLED",
    });
  });

  test("EventBridge rule targets the Lambda function", () => {
    template.resourceCountIs("AWS::Lambda::Permission", 1);
  });

  // -------------------------------------------------------------------------
  // Stack Outputs
  // -------------------------------------------------------------------------

  test("exports table name as output", () => {
    template.hasOutput("TableName", {
      Value: { Ref: Match.anyValue() },
    });
  });

  test("exports function name as output", () => {
    template.hasOutput("FunctionName", {
      Value: { Ref: Match.anyValue() },
    });
  });

  test("exports function ARN as output", () => {
    template.hasOutput("FunctionArn", {
      Value: Match.objectLike({
        "Fn::GetAtt": Match.anyValue(),
      }),
    });
  });

  // -------------------------------------------------------------------------
  // Integration
  // -------------------------------------------------------------------------

  test("stack synthesizes without errors", () => {
    expect(() => app.synth()).not.toThrow();
  });
});
