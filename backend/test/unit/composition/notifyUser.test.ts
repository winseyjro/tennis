import { systemClock } from "../../../src/adapters/clock/systemClock";
import { DynamoSlotRepository } from "../../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoNotificationRepository } from "../../../src/adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { DynamoPreferencesRepository } from "../../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { PacedEmailSender } from "../../../src/adapters/ses/PacedEmailSender";
import { SesEmailSender } from "../../../src/adapters/ses/SesEmailSender";
import type { OutgoingEmail } from "../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../src/application/services/EmailComposer";
import { NotifyUser } from "../../../src/application/use-cases/NotifyUser";
import { SendSavedEmail } from "../../../src/application/use-cases/SendSavedEmail";
import { SendWelcomeEmail } from "../../../src/application/use-cases/SendWelcomeEmail";
import { sesClient } from "../../../src/composition/clients";
import { buildNotifier, buildNotifyUser, SEND_INTERVAL_MS } from "../../../src/composition/notifyUser";
import { CourtId } from "../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../src/domain/shared/errors";
import { LondonDate } from "../../../src/domain/shared/LondonDate";
import { UserId } from "../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../src/domain/slots/SlotId";

// Building wires adapters and SDK clients but sends nothing; no case here calls execute, which would reach DynamoDB
// and SES (R15.1).

const ENV = {
  USER_PREFERENCES_TABLE: "TennisDev-Stateful-UserPreferences-ABC123",
  COURT_AVAILABILITY_TABLE: "TennisDev-Stateful-CourtAvailability-ABC123",
  NOTIFICATION_HISTORY_TABLE: "TennisDev-Stateful-NotificationHistory-ABC123",
  SENDER_ADDRESS: "alerts@mail.dev.example.com",
  SES_CONFIGURATION_SET: "TennisDev-App-EmailSending",
  // S13 R7.1: the base of the alerts link.
  SITE_URL: "https://dev.example.com",
} as const;

const NAMES: readonly (keyof typeof ENV)[] = [
  "USER_PREFERENCES_TABLE",
  "COURT_AVAILABILITY_TABLE",
  "NOTIFICATION_HISTORY_TABLE",
  "SENDER_ADDRESS",
  "SES_CONFIGURATION_SET",
  "SITE_URL",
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
      // S13 R7.6, D19: the display name is a constant in the builder, not a variable.
      senderName: "CourtPing",
      configurationSetName: ENV.SES_CONFIGURATION_SET,
    });
  });

  it("S13 R7.1 gives the EmailComposer SITE_URL, so its alerts link is SITE_URL/alerts", () => {
    const composer: EmailComposer = buildNotifyUser(ENV)["composer"];
    const email: OutgoingEmail = composer.compose(
      Preferences.restore({
        userId: UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"),
        email: "alex@example.com",
        name: "Alex",
        courts: [CourtId.of("highbury-tennis")],
        windows: [DayTimeWindow.of({ day: 0, hourStart: 0, hourEnd: 24 })],
        active: true,
      }),
      [
        CourtSlot.create({
          id: SlotId.of(CourtId.of("highbury-tennis"), LondonDate.parse("2026-12-27"), "10:00"),
          isOpen: true,
          spaces: 1,
          costPence: 1285,
          bookingUrl: "https://bookings.example/highbury",
        }),
      ],
    );
    expect(email.text).toContain(`Change or pause these alerts: ${ENV.SITE_URL}/alerts`);
  });

  // S13 D14: NotifierEnv parses ALLOWED_RECIPIENTS into a Set of lower-case addresses; the builder hands it on.
  it("S13 R6.4 passes the env's ALLOWED_RECIPIENTS set to the use case as its allow-list", () => {
    const allowed: ReadonlySet<string> = new Set(["winseyjro@googlemail.com", "alex@example.com"]);
    const env = { ...ENV, ALLOWED_RECIPIENTS: allowed };
    expect(buildNotifyUser(env)["limits"]).toStrictEqual({ allowedRecipients: allowed });
  });

  it("S13 R6.5 passes a null allow-list when the env has no ALLOWED_RECIPIENTS", () => {
    expect(buildNotifyUser(ENV)["limits"]).toStrictEqual({ allowedRecipients: null });
  });

  it.each(NAMES)("throws a ValidationError naming %s when built from an environment without it", (name: string) => {
    expect(process.env[name]).toBeUndefined();
    expect(() => buildNotifyUser()).toThrow(ValidationError);
    expect(() => buildNotifyUser()).toThrow(new RegExp(name));
  });
});

// S14 R13: the send interval is sized for the production SES rate (14/s) shared across the Notifier's concurrent workers.
describe("S14 R13 SEND_INTERVAL_MS", () => {
  // Mirrors the Notifier's maxConcurrency in infrastructure/lib/constructs/NotificationEngine.ts; backend cannot import infrastructure.
  const NOTIFIER_MAX_CONCURRENCY = 2;
  const SES_MAX_SEND_RATE = 14;

  it("S14 R13.1 is 150", () => {
    expect(SEND_INTERVAL_MS).toBe(150);
  });

  it("S14 R13.2 keeps the worst-case combined send rate within the SES maximum", () => {
    expect((NOTIFIER_MAX_CONCURRENCY * 1_000) / SEND_INTERVAL_MS).toBeLessThanOrEqual(SES_MAX_SEND_RATE);
  });
});

// S14 R3.1, R8.1: the Notifier's two use cases come from one build, so they share one paced sender and its spacing.
describe("S14 R8.1 buildNotifier", () => {
  it("builds a NotifyUser and a SendWelcomeEmail from an explicit env", () => {
    const { notifyUser, sendWelcomeEmail } = buildNotifier(ENV);
    expect(notifyUser).toBeInstanceOf(NotifyUser);
    expect(sendWelcomeEmail).toBeInstanceOf(SendWelcomeEmail);
  });

  it("gives both use cases the same PacedEmailSender, so a welcome waits behind an alert's spacing", () => {
    const { notifyUser, sendWelcomeEmail } = buildNotifier(ENV);
    expect(notifyUser["sender"]).toBeInstanceOf(PacedEmailSender);
    expect(sendWelcomeEmail["sender"]).toBe(notifyUser["sender"]);
    const paced: PacedEmailSender = sendWelcomeEmail["sender"] as PacedEmailSender;
    expect(paced["pacing"].minIntervalMs).toBe(SEND_INTERVAL_MS);
  });

  it("sends the welcome from the same address and configuration set as alerts", () => {
    const paced: PacedEmailSender = buildNotifier(ENV).sendWelcomeEmail["sender"] as PacedEmailSender;
    expect((paced["inner"] as SesEmailSender)["config"]).toStrictEqual({
      senderAddress: ENV.SENDER_ADDRESS,
      senderName: "CourtPing",
      configurationSetName: ENV.SES_CONFIGURATION_SET,
    });
  });

  it.each([
    ["preferences", DynamoPreferencesRepository, ENV.USER_PREFERENCES_TABLE],
    ["slots", DynamoSlotRepository, ENV.COURT_AVAILABILITY_TABLE],
    ["notifications", DynamoNotificationRepository, ENV.NOTIFICATION_HISTORY_TABLE],
  ] as const)("passes the welcome use case the %s repository on its own table", (field, type, tableName: string) => {
    const repository: unknown = buildNotifier(ENV).sendWelcomeEmail[field];
    expect(repository).toBeInstanceOf(type);
    expect((repository as { table: { tableName: string } }).table.tableName).toBe(tableName);
  });

  it("passes the welcome use case the EmailComposer, systemClock and the same limits", () => {
    const allowed: ReadonlySet<string> = new Set(["alex@example.com"]);
    const { notifyUser, sendWelcomeEmail } = buildNotifier({ ...ENV, ALLOWED_RECIPIENTS: allowed });
    expect(sendWelcomeEmail["composer"]).toBeInstanceOf(EmailComposer);
    expect(sendWelcomeEmail["clock"]).toBe(systemClock);
    expect(sendWelcomeEmail["limits"]).toStrictEqual({ allowedRecipients: allowed });
    expect(sendWelcomeEmail["limits"]).toStrictEqual(notifyUser["limits"]);
  });

  it.each(NAMES)("throws a ValidationError naming %s when built from an environment without it", (name: string) => {
    expect(process.env[name]).toBeUndefined();
    expect(() => buildNotifier()).toThrow(ValidationError);
    expect(() => buildNotifier()).toThrow(new RegExp(name));
  });
});

// S19 R3.1: the Notifier's third use case comes from the same build, so the saved email waits behind the same pacing.
describe("S19 R3.1 buildNotifier's saved-email use case", () => {
  it("builds a SendSavedEmail", () => {
    expect(buildNotifier(ENV).sendSavedEmail).toBeInstanceOf(SendSavedEmail);
  });
  it("shares the alert's PacedEmailSender, EmailComposer, clock and limits", () => {
    const allowed: ReadonlySet<string> = new Set(["alex@example.com"]);
    const { notifyUser, sendSavedEmail } = buildNotifier({ ...ENV, ALLOWED_RECIPIENTS: allowed });
    expect(sendSavedEmail["sender"]).toBe(notifyUser["sender"]);
    expect(sendSavedEmail["sender"]).toBeInstanceOf(PacedEmailSender);
    expect(sendSavedEmail["composer"]).toBeInstanceOf(EmailComposer);
    expect(sendSavedEmail["clock"]).toBe(systemClock);
    expect(sendSavedEmail["limits"]).toStrictEqual({ allowedRecipients: allowed });
  });
  it.each([
    ["preferences", DynamoPreferencesRepository, ENV.USER_PREFERENCES_TABLE],
    ["slots", DynamoSlotRepository, ENV.COURT_AVAILABILITY_TABLE],
    ["notifications", DynamoNotificationRepository, ENV.NOTIFICATION_HISTORY_TABLE],
  ] as const)("passes it the %s repository on its own table", (field, type, tableName: string) => {
    const repository: unknown = buildNotifier(ENV).sendSavedEmail[field];
    expect(repository).toBeInstanceOf(type);
    expect((repository as { table: { tableName: string } }).table.tableName).toBe(tableName);
  });
  it("shares the alert's NotificationHistory repository (S19 task 14)", () => {
    const { notifyUser, sendSavedEmail } = buildNotifier(ENV);
    expect(sendSavedEmail["notifications"]).toBe(notifyUser["notifications"]);
  });
});
