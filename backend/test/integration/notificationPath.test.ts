// S06 R4.2, R6.3, R6.4, R6.7, R6.10 on DynamoDB Local: the path from a slot opening to a stored notification. The
// stream handler and the notifier are built as their entry files build them (the real decodeSlotChange,
// FindSubscribersForOpenedSlots and NotifyUser), but on the Dynamo repositories over this file's own fixture tables,
// a recording queue and RecordingEmailSender, so nothing reaches SQS or SES. Rows, preferences and slots are written
// with the S04 repositories; each stream record wraps an item DynamoSlotRepository actually stored, and each notifier
// body is encoded as SqsUserNotificationQueue encodes it. One table per kind per file (S02 D17).
import { randomUUID } from "node:crypto";
import {
  type DynamoDBDocumentClient,
  GetCommand,
  type GetCommandOutput,
  QueryCommand,
  type QueryCommandOutput,
} from "@aws-sdk/lib-dynamodb";
import type { DynamoDBBatchResponse, DynamoDBRecord, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { DynamoSlotRepository } from "../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoSubscriptionRepository } from "../../src/adapters/dynamodb/court-subscription/DynamoSubscriptionRepository";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import { DynamoNotificationRepository } from "../../src/adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { decodeSlotChange } from "../../src/adapters/dynamodb/streams/decodeSlotChange";
import { DynamoPreferencesRepository } from "../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import type { OutgoingEmail } from "../../src/application/ports/EmailSender";
import { UserNotificationMessage } from "../../src/application/ports/UserNotificationQueue";
import { EmailComposer } from "../../src/application/services/EmailComposer";
import { FindSubscribersForOpenedSlots } from "../../src/application/use-cases/FindSubscribersForOpenedSlots";
import { NotifyUser } from "../../src/application/use-cases/NotifyUser";
import { SendSavedEmail } from "../../src/application/use-cases/SendSavedEmail";
import { SendWelcomeEmail } from "../../src/application/use-cases/SendWelcomeEmail";
import { CourtCatalogue } from "../../src/domain/courts/CourtCatalogue";
import { COURTS } from "../../src/domain/courts/courts";
import type { Preferences } from "../../src/domain/preferences/Preferences";
import type { UserId } from "../../src/domain/shared/UserId";
import type { CourtSlot } from "../../src/domain/slots/CourtSlot";
import { createNotifierHandler } from "../../src/entrypoints/engine/createNotifierHandler";
import { createStreamHandler } from "../../src/entrypoints/engine/createStreamHandler";
import { FixedClock } from "../fakes/FixedClock";
import { RecordingEmailSender } from "../fakes/RecordingEmailSender";
import { type LogEntry, RecordingLogSink } from "../fakes/RecordingLogSink";
import { RecordingUserNotificationQueue } from "../fakes/RecordingUserNotificationQueue";
import { toImage } from "../unit/adapters/dynamodb/streams/streamFixtures";
import { examplePreferences } from "../unit/adapters/dynamodb/user-preferences/exampleItem";
import { buildSlot } from "../unit/domain/slots/buildSlot";
import { lambdaContext, loadEventFixture } from "../unit/entrypoints/handlerFixtures";
import {
  COURT_AVAILABILITY_FIXTURE,
  COURT_SUBSCRIPTION_FIXTURE,
  createTable,
  deleteTable,
  localDocumentClient,
  NOTIFICATION_HISTORY_FIXTURE,
  readTableFixture,
  USER_PREFERENCES_FIXTURE,
} from "./dynamoLocal";

// Sunday 2026-12-27 is GMT, so these instants are the same times in London and the notification week starts that day.
const PREFERENCES_SAVED_AT: Date = new Date("2026-12-24T10:00:00.000Z");
const SLOTS_WRITTEN_AT: Date = new Date("2026-12-27T09:45:00.000Z");
const SENT_AT: Date = new Date("2026-12-27T10:00:00.000Z");
const REPEAT_AT: Date = new Date("2026-12-27T10:05:00.000Z");
const TTL_SECONDS: number = 90 * 86_400;

const ALEX: string = randomUUID();
const SAM: string = randomUUID();
const PAT: string = randomUUID();

// Alex: both courts, Sunday 10:00–13:59 starts. Sam: highbury only, Sunday 10:00–10:59. Pat: tufnell only, Saturday
// evenings, so none of the openings below is Pat's.
const ALEX_PREFERENCES: Preferences = examplePreferences({
  userId: ALEX,
  email: "alex@example.com",
  name: "Alex",
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  windows: [{ day: 0, hourStart: 10, hourEnd: 14 }],
});
const SAM_PREFERENCES: Preferences = examplePreferences({
  userId: SAM,
  email: "sam@example.com",
  name: "Sam",
  courts: ["highbury-tennis"],
  windows: [{ day: 0, hourStart: 10, hourEnd: 11 }],
});
const PAT_PREFERENCES: Preferences = examplePreferences({
  userId: PAT,
  email: "pat@example.com",
  name: "Pat",
  courts: ["tufnell-park-tennis"],
  windows: [{ day: 6, hourStart: 18, hourEnd: 20 }],
});

// Openings the stream batch carries. 10:00 and 10:30 on highbury share one AP-04 key.
const HIGHBURY_1000: CourtSlot = buildSlot({ courtId: "highbury-tennis", date: "2026-12-27", startTime: "10:00" });
const HIGHBURY_1030: CourtSlot = buildSlot({ courtId: "highbury-tennis", date: "2026-12-27", startTime: "10:30" });
const TUFNELL_1300: CourtSlot = buildSlot({ courtId: "tufnell-park-tennis", date: "2026-12-27", startTime: "13:00" });
// Opened, but in nobody's window or on nobody's court: their keys are queried and return no user.
const HIGHBURY_1500: CourtSlot = buildSlot({ courtId: "highbury-tennis", date: "2026-12-27", startTime: "15:00" });
const OUTDOOR_1000: CourtSlot = buildSlot({ courtId: "tennis-court-outdoor", date: "2026-12-27", startTime: "10:00" });
const OPENINGS: readonly CourtSlot[] = [HIGHBURY_1000, HIGHBURY_1030, TUFNELL_1300, HIGHBURY_1500, OUTDOOR_1000];
// Stored but not in the batch: in Alex's and Sam's windows, but closed, or on the Sunday before the notification week.
const HIGHBURY_1100_CLOSED: CourtSlot = buildSlot({
  courtId: "highbury-tennis",
  date: "2026-12-27",
  startTime: "11:00",
  isOpen: false,
  spaces: 0,
});
const HIGHBURY_LAST_WEEK: CourtSlot = buildSlot({ courtId: "highbury-tennis", date: "2026-12-20", startTime: "10:00" });

const COMPOSER: EmailComposer = new EmailComposer(new CourtCatalogue(COURTS), "https://dev.courtping.net");

let client: DynamoDBDocumentClient;
let availabilityTable: string;
let preferencesTable: string;
let subscriptionsTable: string;
let historyTable: string;
let sequence: number = 0;

// What the first pass produced, read by the cases below.
let streamResponse: DynamoDBBatchResponse;
let streamLogger: RecordingLogSink;
let queue: RecordingUserNotificationQueue;
let bodies: string[];
let notifierResponse: SQSBatchResponse;
let sender: RecordingEmailSender;

beforeAll(async () => {
  client = localDocumentClient();
  availabilityTable = await createTable(client, "path-availability", readTableFixture(COURT_AVAILABILITY_FIXTURE));
  preferencesTable = await createTable(client, "path-preferences", readTableFixture(USER_PREFERENCES_FIXTURE));
  subscriptionsTable = await createTable(client, "path-subscriptions", readTableFixture(COURT_SUBSCRIPTION_FIXTURE));
  historyTable = await createTable(client, "path-history", readTableFixture(NOTIFICATION_HISTORY_FIXTURE));

  // AP-10 and AP-13, as the preferences API and the subscription sync write them.
  const subscriptions: DynamoSubscriptionRepository = new DynamoSubscriptionRepository(
    new DynamoTable(client, subscriptionsTable),
  );
  for (const preferences of [ALEX_PREFERENCES, SAM_PREFERENCES, PAT_PREFERENCES]) {
    await preferencesRepository().save(preferences, PREFERENCES_SAVED_AT);
    await subscriptions.apply(preferences.userId, preferences.subscriptionKeys(), []);
  }
  // AP-02, as the worker writes them.
  for (const slot of [...OPENINGS, HIGHBURY_1100_CLOSED, HIGHBURY_LAST_WEEK]) {
    await slotRepository().save(slot, SLOTS_WRITTEN_AT);
  }

  streamLogger = new RecordingLogSink();
  queue = new RecordingUserNotificationQueue();
  const streamHandler = createStreamHandler({
    decode: decodeSlotChange,
    findSubscribers: new FindSubscribersForOpenedSlots(subscriptions, queue),
    logger: streamLogger,
  });
  const records: DynamoDBRecord[] = [];
  for (const slot of OPENINGS) records.push(insertRecord(await storedSlotItem(slot)));
  streamResponse = await streamHandler({ Records: records }, lambdaContext("TennisDev-App-StreamHandler"));

  // Each enqueued user as the body SqsUserNotificationQueue sends, in enqueue order.
  bodies = queue.calls.flat().map((userId: UserId) =>
    JSON.stringify(UserNotificationMessage.parse({ userId: userId.value })),
  );
  sender = new RecordingEmailSender();
  notifierResponse = await notify(SENT_AT, sender, new RecordingLogSink(), bodies);
});

afterAll(async () => {
  for (const table of [availabilityTable, preferencesTable, subscriptionsTable, historyTable]) {
    await deleteTable(client, table);
  }
  client.destroy();
});

function preferencesRepository(): DynamoPreferencesRepository {
  return new DynamoPreferencesRepository(new DynamoTable(client, preferencesTable));
}

function notificationRepository(): DynamoNotificationRepository {
  return new DynamoNotificationRepository(new DynamoTable(client, historyTable));
}
function slotRepository(): DynamoSlotRepository {
  return new DynamoSlotRepository(new DynamoTable(client, availabilityTable));
}

/** The item AP-02 stored for `slot`, exactly as a stream image would carry it. */
async function storedSlotItem(slot: CourtSlot): Promise<Record<string, unknown>> {
  const key = { courtDate: `${slot.id.courtId.value}#${slot.id.date.toString()}`, startTime: slot.id.startTime };
  const { Item: item }: GetCommandOutput = await client.send(new GetCommand({ TableName: availabilityTable, Key: key }));
  if (item === undefined) throw new Error(`no CourtAvailability item for ${slot.id.toString()}`);
  return item;
}

/** A NEW_AND_OLD_IMAGES CourtAvailability INSERT, each with its own increasing sequence number. */
function insertRecord(item: Record<string, unknown>): DynamoDBRecord {
  sequence += 1;
  return {
    eventID: `path-integration-${sequence}`,
    eventName: "INSERT",
    eventVersion: "1.1",
    eventSource: "aws:dynamodb",
    awsRegion: "eu-west-2",
    dynamodb: {
      Keys: toImage({ courtDate: item["courtDate"], startTime: item["startTime"] }),
      NewImage: toImage(item),
      SequenceNumber: `7${String(sequence).padStart(20, "0")}`,
      SizeBytes: 1,
      StreamViewType: "NEW_AND_OLD_IMAGES",
    },
    eventSourceARN: "arn:aws:dynamodb:eu-west-2:123456789012:table/CourtAvailability/stream/2026-12-01T00:00:00.000",
  };
}

/** One notifier invocation at `at` over `messageBodies`, on the three Dynamo repositories and `emailSender`. */
function notify(
  at: Date,
  emailSender: RecordingEmailSender,
  logger: RecordingLogSink,
  messageBodies: readonly string[],
): Promise<SQSBatchResponse> {
  const notifyUser: NotifyUser = new NotifyUser(
    preferencesRepository(),
    slotRepository(),
    new DynamoNotificationRepository(new DynamoTable(client, historyTable)),
    emailSender,
    COMPOSER,
    new FixedClock(at),
    { allowedRecipients: null },
  );
  const template: SQSRecord = (loadEventFixture("sqs-user-notification") as SQSEvent).Records[0] as SQSRecord;
  const event: SQSEvent = {
    Records: messageBodies.map((body: string, index: number) => ({ ...template, messageId: `path-${index}`, body })),
  };
  // The S06 cases send no welcome message, so a welcome here is a test error (S14 D5).
  const sendWelcomeEmail: Pick<SendWelcomeEmail, "execute"> = {
    execute: () => Promise.reject(new Error("unexpected welcome message")),
  };
  const sendSavedEmail: Pick<SendSavedEmail, "execute"> = {
    execute: () => Promise.reject(new Error("unexpected saved message")),
  };
  return createNotifierHandler({ notifyUser, sendWelcomeEmail, sendSavedEmail, logger })(
    event,
    lambdaContext("TennisDev-App-Notifier"),
  );
}

/** Every NotificationHistory item stored for `userId`, read with a raw Query rather than the repository. */
async function historyFor(userId: string): Promise<Record<string, unknown>[]> {
  const page: QueryCommandOutput = await client.send(
    new QueryCommand({
      TableName: historyTable,
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": userId },
    }),
  );
  return page.Items ?? [];
}

function emailTo(address: string): OutgoingEmail | undefined {
  return sender.sent.find((email: OutgoingEmail) => email.to === address);
}

/** The SES message ID RecordingEmailSender returned for the email to `address` (msg-1, msg-2, … in send order). */
function messageIdFor(address: string): string {
  return `msg-${sender.sent.findIndex((email: OutgoingEmail) => email.to === address) + 1}`;
}

describe("R4.2 / AP-04 a stream batch of stored openings on DynamoDB Local", () => {
  it("queries each distinct opened key once and enqueues each subscribed user exactly once", () => {
    expect(streamResponse).toStrictEqual({ batchItemFailures: [] });
    expect(queue.calls).toHaveLength(1);
    expect(queue.calls.flat().map((userId: UserId) => userId.value).sort()).toEqual([ALEX, SAM].sort());
    expect(streamLogger.withMessage("subscribers queued").map((entry: LogEntry) => entry.attributes)).toEqual([
      { slotsOpened: 5, keysQueried: 4, usersQueued: 2 },
    ]);
  });
});

describe("R6.3, R6.4 / AP-05, AP-06 the notifier on each enqueued body", () => {
  it("sends each user one email with exactly their open, wanted slots of the notification week", () => {
    expect(notifierResponse).toStrictEqual({ batchItemFailures: [] });
    expect(sender.sent).toHaveLength(2);
    // Not the closed 11:00, the 15:00 outside both windows, the court nobody named, or the Sunday before the week.
    expect(emailTo("alex@example.com")).toStrictEqual(
      COMPOSER.compose(ALEX_PREFERENCES, [HIGHBURY_1000, HIGHBURY_1030, TUFNELL_1300]),
    );
    expect(emailTo("sam@example.com")).toStrictEqual(COMPOSER.compose(SAM_PREFERENCES, [HIGHBURY_1000, HIGHBURY_1030]));
  });
});

describe("R6.7 / AP-08 the stored NotificationHistory item", () => {
  it.each([
    [
      "Alex",
      ALEX,
      "alex@example.com",
      [
        "highbury-tennis#2026-12-27#10:00",
        "highbury-tennis#2026-12-27#10:30",
        "tufnell-park-tennis#2026-12-27#13:00",
      ],
    ],
    ["Sam", SAM, "sam@example.com", ["highbury-tennis#2026-12-27#10:00", "highbury-tennis#2026-12-27#10:30"]],
  ])("for %s holds the sorted slot IDs, count, status, SES message ID and a 90-day ttl", async (
    _name: string,
    userId: string,
    address: string,
    slotIds: string[],
  ) => {
    expect(await historyFor(userId)).toStrictEqual([
      {
        userId,
        sentAt: SENT_AT.toISOString(),
        slotIds,
        slotCount: slotIds.length,
        deliveryStatus: "sent",
        sesMessageId: messageIdFor(address),
        ttl: Math.floor(SENT_AT.getTime() / 1000) + TTL_SECONDS,
      },
    ]);
  });

  it("is stored for no user the batch didn't enqueue", async () => {
    expect(await historyFor(PAT)).toEqual([]);
  });
});

// S14 R3.1, R8.1: a first save queues one welcome message, and the notifier sends it on the same repositories. These
// users and this Saturday are outside the alert cases above (Alex and Sam want Sundays), so those cases are unchanged.
const WREN: string = randomUUID();
const QUINN: string = randomUUID();
const WREN_PREFERENCES: Preferences = examplePreferences({
  userId: WREN,
  email: "wren@example.com",
  name: "Wren",
  courts: ["highbury-tennis"],
  windows: [{ day: 6, hourStart: 10, hourEnd: 12 }],
});
// Wants a court and a day with no slot stored, so the welcome has no courts to list.
const QUINN_PREFERENCES: Preferences = examplePreferences({
  userId: QUINN,
  email: "quinn@example.com",
  name: "Quinn",
  courts: ["tennis-court-outdoor"],
  windows: [{ day: 3, hourStart: 10, hourEnd: 12 }],
});
// Saturday 2027-01-02 is in the notification week that starts on SENT_AT's Sunday, and in Wren's window.
const HIGHBURY_SATURDAY: CourtSlot = buildSlot({ courtId: "highbury-tennis", date: "2027-01-02", startTime: "10:00" });

/** One notifier invocation over welcome messages for `userIds`, with both use cases on the Dynamo repositories. */
function notifyWelcome(
  emailSender: RecordingEmailSender,
  logger: RecordingLogSink,
  userIds: readonly string[],
  at: Date = SENT_AT,
): Promise<SQSBatchResponse> {
  const notifications: DynamoNotificationRepository = new DynamoNotificationRepository(
    new DynamoTable(client, historyTable),
  );
  const clock: FixedClock = new FixedClock(at);
  const notifyUser: NotifyUser = new NotifyUser(
    preferencesRepository(),
    slotRepository(),
    notifications,
    emailSender,
    COMPOSER,
    clock,
    { allowedRecipients: null },
  );
  const sendWelcomeEmail: SendWelcomeEmail = new SendWelcomeEmail(
    preferencesRepository(),
    slotRepository(),
    notifications,
    emailSender,
    COMPOSER,
    clock,
    { allowedRecipients: null },
  );
  const template: SQSRecord = (loadEventFixture("sqs-user-notification") as SQSEvent).Records[0] as SQSRecord;
  const event: SQSEvent = {
    Records: userIds.map((userId: string, index: number) => ({
      ...template,
      messageId: `welcome-${index}`,
      body: JSON.stringify(UserNotificationMessage.parse({ userId, kind: "welcome" })),
    })),
  };
  const sendSavedEmail: Pick<SendSavedEmail, "execute"> = {
    execute: () => Promise.reject(new Error("unexpected saved message")),
  };
  return createNotifierHandler({ notifyUser, sendWelcomeEmail, sendSavedEmail, logger })(
    event,
    lambdaContext("TennisDev-App-Notifier"),
  );
}

describe("S14 R3.1, R8.1 a first save's welcome message on DynamoDB Local", () => {
  beforeAll(async () => {
    await preferencesRepository().save(WREN_PREFERENCES, PREFERENCES_SAVED_AT);
    await preferencesRepository().save(QUINN_PREFERENCES, PREFERENCES_SAVED_AT);
    await slotRepository().save(HIGHBURY_SATURDAY, SLOTS_WRITTEN_AT);
  });

  it("with a matching open slot sends one welcome that lists it, and stores one notification", async () => {
    const welcomeSender: RecordingEmailSender = new RecordingEmailSender();
    const logger: RecordingLogSink = new RecordingLogSink();

    expect(await notifyWelcome(welcomeSender, logger, [WREN])).toStrictEqual({ batchItemFailures: [] });

    expect(welcomeSender.sent).toStrictEqual([COMPOSER.composeWelcome(WREN_PREFERENCES, [HIGHBURY_SATURDAY])]);
    expect(logger.withMessage("welcome sent").map((entry: LogEntry) => entry.attributes)).toEqual([
      { userId: WREN, slotCount: 1, sesMessageId: "msg-1" },
    ]);
    expect(await historyFor(WREN)).toStrictEqual([
      {
        userId: WREN,
        sentAt: SENT_AT.toISOString(),
        slotIds: ["highbury-tennis#2027-01-02#10:00"],
        slotCount: 1,
        deliveryStatus: "sent",
        sesMessageId: "msg-1",
        ttl: Math.floor(SENT_AT.getTime() / 1000) + TTL_SECONDS,
      },
    ]);
  });

  it("run again, skips as already-emailed and sends nothing more", async () => {
    const repeatSender: RecordingEmailSender = new RecordingEmailSender();
    const logger: RecordingLogSink = new RecordingLogSink();

    expect(await notifyWelcome(repeatSender, logger, [WREN], REPEAT_AT)).toStrictEqual({ batchItemFailures: [] });

    expect(repeatSender.sent).toEqual([]);
    expect(logger.withMessage("welcome skipped").map((entry: LogEntry) => entry.attributes)).toEqual([
      { userId: WREN, reason: "already-emailed" },
    ]);
    expect(await historyFor(WREN)).toHaveLength(1);
  });

  it("with no matching open slot sends the no-courts welcome and stores no notification", async () => {
    const welcomeSender: RecordingEmailSender = new RecordingEmailSender();
    const logger: RecordingLogSink = new RecordingLogSink();

    expect(await notifyWelcome(welcomeSender, logger, [QUINN])).toStrictEqual({ batchItemFailures: [] });

    expect(welcomeSender.sent).toStrictEqual([COMPOSER.composeWelcome(QUINN_PREFERENCES, [])]);
    expect(logger.withMessage("welcome sent").map((entry: LogEntry) => entry.attributes)).toEqual([
      { userId: QUINN, slotCount: 0, sesMessageId: "msg-1" },
    ]);
    expect(await historyFor(QUINN)).toEqual([]);
  });
});

// S19 R3.1, R3.3, R4.4, R5.2: a saved message on the same repositories. Rune has a free matching slot; Skye wants a court and
// day with none. Neither has been emailed. A saved email that lists slots is recorded (task 14); the no-courts form is not.
const RUNE: string = randomUUID();
const SKYE: string = randomUUID();
const RUNE_PREFERENCES: Preferences = examplePreferences({
  userId: RUNE,
  email: "rune@example.com",
  name: "Rune",
  courts: ["highbury-tennis"],
  windows: [{ day: 6, hourStart: 10, hourEnd: 12 }],
});
const SKYE_PREFERENCES: Preferences = examplePreferences({
  userId: SKYE,
  email: "skye@example.com",
  name: "Skye",
  courts: ["tennis-court-outdoor"],
  windows: [{ day: 3, hourStart: 10, hourEnd: 12 }],
});
/** One notifier invocation over saved messages for `userIds`, with the saved use case on the Dynamo repositories. */
function notifySaved(
  emailSender: RecordingEmailSender,
  logger: RecordingLogSink,
  userIds: readonly string[],
): Promise<SQSBatchResponse> {
  const notifyUser: Pick<NotifyUser, "execute"> = {
    execute: () => Promise.reject(new Error("unexpected alert message")),
  };
  const sendWelcomeEmail: Pick<SendWelcomeEmail, "execute"> = {
    execute: () => Promise.reject(new Error("unexpected welcome message")),
  };
  const sendSavedEmail: SendSavedEmail = new SendSavedEmail(
    preferencesRepository(),
    slotRepository(),
    notificationRepository(),
    emailSender,
    COMPOSER,
    new FixedClock(SENT_AT),
    { allowedRecipients: null },
  );
  const template: SQSRecord = (loadEventFixture("sqs-user-notification") as SQSEvent).Records[0] as SQSRecord;
  const event: SQSEvent = {
    Records: userIds.map((userId: string, index: number) => ({
      ...template,
      messageId: `saved-${index}`,
      body: JSON.stringify(UserNotificationMessage.parse({ userId, kind: "saved" })),
    })),
  };
  return createNotifierHandler({ notifyUser, sendWelcomeEmail, sendSavedEmail, logger })(
    event,
    lambdaContext("TennisDev-App-Notifier"),
  );
}
describe("S19 R3.1, R3.3, R4.4, R5.2 a save's saved message on DynamoDB Local", () => {
  beforeAll(async () => {
    await preferencesRepository().save(RUNE_PREFERENCES, PREFERENCES_SAVED_AT);
    await preferencesRepository().save(SKYE_PREFERENCES, PREFERENCES_SAVED_AT);
  });
  it("with a matching open slot sends one saved email that lists it, and records one sent History item", async () => {
    const savedSender: RecordingEmailSender = new RecordingEmailSender();
    const logger: RecordingLogSink = new RecordingLogSink();
    expect(await notifySaved(savedSender, logger, [RUNE])).toStrictEqual({ batchItemFailures: [] });
    expect(savedSender.sent).toStrictEqual([COMPOSER.composeSaved(RUNE_PREFERENCES, [HIGHBURY_SATURDAY])]);
    expect(logger.withMessage("saved email sent").map((entry: LogEntry) => entry.attributes)).toEqual([
      { userId: RUNE, slotCount: 1, sesMessageId: "msg-1" },
    ]);
    expect(await historyFor(RUNE)).toStrictEqual([
      {
        userId: RUNE,
        sentAt: SENT_AT.toISOString(),
        slotIds: ["highbury-tennis#2027-01-02#10:00"],
        slotCount: 1,
        deliveryStatus: "sent",
        sesMessageId: "msg-1",
        ttl: Math.floor(SENT_AT.getTime() / 1000) + TTL_SECONDS,
      },
    ]);
  });
  it("sent again, sends again (no already-emailed check) and stores no second item for the same instant", async () => {
    const savedSender: RecordingEmailSender = new RecordingEmailSender();
    expect(await notifySaved(savedSender, new RecordingLogSink(), [RUNE])).toStrictEqual({ batchItemFailures: [] });
    expect(savedSender.sent).toHaveLength(1);
    expect(await historyFor(RUNE)).toHaveLength(1);
  });
  it("with no matching open slot sends the no-courts form and leaves NotificationHistory empty", async () => {
    const savedSender: RecordingEmailSender = new RecordingEmailSender();
    const logger: RecordingLogSink = new RecordingLogSink();
    expect(await notifySaved(savedSender, logger, [SKYE])).toStrictEqual({ batchItemFailures: [] });
    expect(savedSender.sent).toStrictEqual([COMPOSER.composeSaved(SKYE_PREFERENCES, [])]);
    expect(logger.withMessage("saved email sent").map((entry: LogEntry) => entry.attributes)).toEqual([
      { userId: SKYE, slotCount: 0, sesMessageId: "msg-1" },
    ]);
    expect(await historyFor(SKYE)).toEqual([]);
  });
});
// Last in the file: it runs the notifier a second time over the state the first pass left.
describe("R6.10 / AP-07 the same bodies again, with the stored state unchanged", () => {
  it("send nothing and store nothing", async () => {
    const before: Record<string, unknown>[][] = [await historyFor(ALEX), await historyFor(SAM)];
    const repeatSender: RecordingEmailSender = new RecordingEmailSender();
    const logger: RecordingLogSink = new RecordingLogSink();

    expect(await notify(REPEAT_AT, repeatSender, logger, bodies)).toStrictEqual({ batchItemFailures: [] });

    expect(repeatSender.sent).toEqual([]);
    expect(
      logger
        .withMessage("notification skipped")
        .map((entry: LogEntry) => entry.attributes)
        .sort((a, b) => String(a["userId"]).localeCompare(String(b["userId"]))),
    ).toEqual(
      [
        { userId: ALEX, reason: "already-notified", slotCount: 3 },
        { userId: SAM, reason: "already-notified", slotCount: 2 },
      ].sort((a, b) => a.userId.localeCompare(b.userId)),
    );
    expect([await historyFor(ALEX), await historyFor(SAM)]).toStrictEqual(before);
  });
});
