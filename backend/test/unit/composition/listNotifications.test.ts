import { DynamoNotificationRepository } from "../../../src/adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { ListNotifications } from "../../../src/application/use-cases/ListNotifications";
import { buildListNotifications } from "../../../src/composition/listNotifications";
import { ValidationError } from "../../../src/domain/shared/errors";

// Building wires adapters and SDK clients but sends nothing; no case here calls execute, which would reach DynamoDB
// (R15.1).

const TABLE_NAME: string = "TennisDev-Stateful-NotificationHistory-ABC123";

describe("R14.1 buildListNotifications", () => {
  it("builds a ListNotifications from an explicit env, without NOTIFICATION_HISTORY_TABLE in process.env", () => {
    expect(process.env["NOTIFICATION_HISTORY_TABLE"]).toBeUndefined();
    expect(buildListNotifications({ NOTIFICATION_HISTORY_TABLE: TABLE_NAME })).toBeInstanceOf(ListNotifications);
  });

  // Bracket access reads the private constructor field without widening the class's public surface.
  it("passes a DynamoNotificationRepository as the use case's repository", () => {
    const useCase: ListNotifications = buildListNotifications({ NOTIFICATION_HISTORY_TABLE: TABLE_NAME });
    expect(useCase["notifications"]).toBeInstanceOf(DynamoNotificationRepository);
  });

  it("throws a ValidationError naming NOTIFICATION_HISTORY_TABLE when built from an environment without it", () => {
    expect(process.env["NOTIFICATION_HISTORY_TABLE"]).toBeUndefined();
    expect(() => buildListNotifications()).toThrow(ValidationError);
    expect(() => buildListNotifications()).toThrow(/NOTIFICATION_HISTORY_TABLE/);
  });
});
