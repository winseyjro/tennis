import { DynamoSubscriptionRepository } from "../../../src/adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { SyncSubscriptions } from "../../../src/application/use-cases/SyncSubscriptions";
import { buildSyncSubscriptions } from "../../../src/composition/syncSubscriptions";
import { ValidationError } from "../../../src/domain/shared/errors";

// Building wires adapters and SDK clients but sends nothing; no case here calls execute, which would reach DynamoDB
// (R15.1).

const TABLE_NAME: string = "TennisDev-Stateful-CourtSubscription-ABC123";

describe("R12.1 buildSyncSubscriptions", () => {
  it("builds a SyncSubscriptions from an explicit env, without COURT_SUBSCRIPTION_TABLE in process.env", () => {
    expect(process.env["COURT_SUBSCRIPTION_TABLE"]).toBeUndefined();
    expect(buildSyncSubscriptions({ COURT_SUBSCRIPTION_TABLE: TABLE_NAME })).toBeInstanceOf(SyncSubscriptions);
  });

  // Bracket access reads the private constructor field without widening the class's public surface.
  it("passes a DynamoSubscriptionRepository as the use case's repository", () => {
    const useCase: SyncSubscriptions = buildSyncSubscriptions({ COURT_SUBSCRIPTION_TABLE: TABLE_NAME });
    expect(useCase["subscriptions"]).toBeInstanceOf(DynamoSubscriptionRepository);
  });

  it("throws a ValidationError naming COURT_SUBSCRIPTION_TABLE when built from an environment without it", () => {
    expect(process.env["COURT_SUBSCRIPTION_TABLE"]).toBeUndefined();
    expect(() => buildSyncSubscriptions()).toThrow(ValidationError);
    expect(() => buildSyncSubscriptions()).toThrow(/COURT_SUBSCRIPTION_TABLE/);
  });
});
