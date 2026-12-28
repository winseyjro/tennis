import { systemClock } from "../../../src/adapters/clock/systemClock";
import { DynamoSlotRepository } from "../../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoNotificationRepository } from "../../../src/adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { DynamoPreferencesRepository } from "../../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { PacedEmailSender } from "../../../src/adapters/ses/PacedEmailSender";
import { SesEmailSender } from "../../../src/adapters/ses/SesEmailSender";
import { EmailComposer } from "../../../src/application/services/EmailComposer";
import { NotifyUser } from "../../../src/application/use-cases/NotifyUser";
import { sesClient } from "../../../src/composition/clients";
import { buildNotifyUser, SEND_INTERVAL_MS } from "../../../src/composition/notifyUser";
import { ValidationError } from "../../../src/domain/shared/errors";

// Building wires adapters and SDK clients but sends nothing; no case here calls execute, which would reach DynamoDB
// and SES (R15.1).

const ENV = {
  USER_PREFERENCES_TABLE: "TennisDev-Stateful-UserPreferences-ABC123",
  COURT_AVAILABILITY_TABLE: "TennisDev-Stateful-CourtAvailability-ABC123",
  NOTIFICATION_HISTORY_TABLE: "TennisDev-Stateful-NotificationHistory-ABC123",
  SENDER_ADDRESS: "alerts@mail.dev.example.com",
  SES_CONFIGURATION_SET: "TennisDev-App-EmailSending",
} as const;

const NAMES: readonly (keyof typeof ENV)[] = [
  "USER_PREFERENCES_TABLE",
  "COURT_AVAILABILITY_TABLE",
  "NOTIFICATION_HISTORY_TABLE",
  "SENDER_ADDRESS",
  "SES_CONFIGURATION_SET",
];

describe("R13.1 buildNotifyUser", () => {
  it("builds a NotifyUser from an explicit env, without any of its variables in process.env", () => {
    for (const name of NAMES) expect(process.env[name]).toBeUndefined();
    expect(buildNotifyUser(ENV)).toBeInstanceOf(NotifyUser);
  });

  // Bracket access reads the private constructor fields without widening the classes' public surface. Each table
  // name is checked, because three tables of one shape are easy to swap.
  it.each([
    ["preferences", DynamoPreferencesRepository, ENV.USER_PREFERENCES_TABLE],
    ["slots", DynamoSlotRepository, ENV.COURT_AVAILABILITY_TABLE],
    ["notifications", DynamoNotificationRepository, ENV.NOTIFICATION_HISTORY_TABLE],
  ] as const)("passes the %s repository on its own table", (field, type, tableName: string) => {
    const repository: unknown = buildNotifyUser(ENV)[field];
    expect(repository).toBeInstanceOf(type);
    expect((repository as { table: { tableName: string } }).table.tableName).toBe(tableName);
  });

  it("passes the EmailComposer and systemClock", () => {
    const useCase: NotifyUser = buildNotifyUser(ENV);
    expect(useCase["composer"]).toBeInstanceOf(EmailComposer);
    expect(useCase["clock"]).toBe(systemClock);
  });

  it("R6.12 sends through a PacedEmailSender spaced SEND_INTERVAL_MS apart, around the shared SES client", () => {
    const sender: unknown = buildNotifyUser(ENV)["sender"];
    expect(sender).toBeInstanceOf(PacedEmailSender);
    const paced: PacedEmailSender = sender as PacedEmailSender;
    expect(paced["pacing"].minIntervalMs).toBe(SEND_INTERVAL_MS);
    expect(paced["inner"]).toBeInstanceOf(SesEmailSender);
    const ses: SesEmailSender = paced["inner"] as SesEmailSender;
    expect(ses["client"]).toBe(sesClient());
  });

  it("R8.4 configures the SES sender with SENDER_ADDRESS and SES_CONFIGURATION_SET", () => {
    const paced: PacedEmailSender = buildNotifyUser(ENV)["sender"] as PacedEmailSender;
    expect((paced["inner"] as SesEmailSender)["config"]).toStrictEqual({
      senderAddress: ENV.SENDER_ADDRESS,
      configurationSetName: ENV.SES_CONFIGURATION_SET,
    });
  });

  it.each(NAMES)("throws a ValidationError naming %s when built from an environment without it", (name: string) => {
    expect(process.env[name]).toBeUndefined();
    expect(() => buildNotifyUser()).toThrow(ValidationError);
    expect(() => buildNotifyUser()).toThrow(new RegExp(name));
  });
});

// Q7: the SES sandbox allows 1 email a second.
describe("R6.12 SEND_INTERVAL_MS", () => {
  it("is 1,000", () => {
    expect(SEND_INTERVAL_MS).toBe(1_000);
  });
});
