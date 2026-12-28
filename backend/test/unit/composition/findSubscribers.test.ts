import { DynamoSubscriptionRepository } from "../../../src/adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { SqsUserNotificationQueue } from "../../../src/adapters/sqs/SqsUserNotificationQueue";
import { FindSubscribersForOpenedSlots } from "../../../src/application/use-cases/FindSubscribersForOpenedSlots";
import { buildFindSubscribers } from "../../../src/composition/findSubscribers";
import { ValidationError } from "../../../src/domain/shared/errors";

// Building wires adapters and SDK clients but sends nothing; no case here calls execute, which would reach DynamoDB
// and SQS (R15.1).

const ENV = {
  COURT_SUBSCRIPTION_TABLE: "TennisDev-Stateful-CourtSubscription-ABC123",
  USER_NOTIFICATION_QUEUE_URL: "https://sqs.eu-west-2.amazonaws.com/123456789012/TennisDev-App-UserNotificationQueue",
} as const;

describe("R13.1 buildFindSubscribers", () => {
  it("builds a FindSubscribersForOpenedSlots from an explicit env, without either variable in process.env", () => {
    expect(process.env["COURT_SUBSCRIPTION_TABLE"]).toBeUndefined();
    expect(process.env["USER_NOTIFICATION_QUEUE_URL"]).toBeUndefined();
    expect(buildFindSubscribers(ENV)).toBeInstanceOf(FindSubscribersForOpenedSlots);
  });

  // Bracket access reads the private constructor fields without widening the class's public surface.
  it("passes a DynamoSubscriptionRepository as the use case's repository", () => {
    const useCase: FindSubscribersForOpenedSlots = buildFindSubscribers(ENV);
    expect(useCase["subscriptions"]).toBeInstanceOf(DynamoSubscriptionRepository);
  });

  it("passes a SqsUserNotificationQueue as the use case's queue", () => {
    const useCase: FindSubscribersForOpenedSlots = buildFindSubscribers(ENV);
    expect(useCase["queue"]).toBeInstanceOf(SqsUserNotificationQueue);
  });

  it.each(["COURT_SUBSCRIPTION_TABLE", "USER_NOTIFICATION_QUEUE_URL"])(
    "throws a ValidationError naming %s when built from an environment without it",
    (name: string) => {
      expect(process.env[name]).toBeUndefined();
      expect(() => buildFindSubscribers()).toThrow(ValidationError);
      expect(() => buildFindSubscribers()).toThrow(new RegExp(name));
    },
  );
});
