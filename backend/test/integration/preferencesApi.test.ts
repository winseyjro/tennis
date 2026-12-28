// S07 R6, R7, R8 on DynamoDB Local: the get, put and list handler factories wired as the entry files wire them, but
// on the Dynamo repositories over this file's own fixture tables instead of the production client, so every request
// goes through the real AP-05, AP-10 and AP-11 expressions and the real cursor codec. The production policy (COURTS,
// MAX_COURTS, MAX_SUBSCRIPTION_ROWS) is rebuilt here because composition/savePreferences.ts doesn't export it.
// One table per kind per file (S02 D17); every case uses users no other case uses.
import { randomUUID } from "node:crypto";
import { ErrorResponse, NotificationsResponse, PreferencesResponse } from "@tennis/api-contracts";
import { type DynamoDBDocumentClient, GetCommand, type GetCommandOutput } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import { DynamoNotificationRepository } from "../../src/adapters/dynamodb/notification-history/DynamoNotificationRepository";
import { DynamoPreferencesRepository } from "../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { GetPreferences } from "../../src/application/use-cases/GetPreferences";
import { ListNotifications } from "../../src/application/use-cases/ListNotifications";
import { SavePreferences } from "../../src/application/use-cases/SavePreferences";
import { MAX_COURTS, MAX_SUBSCRIPTION_ROWS } from "../../src/config/preferencePolicy";
import { CourtCatalogue } from "../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../src/domain/courts/CourtId";
import { COURTS } from "../../src/domain/courts/courts";
import { Notification } from "../../src/domain/notifications/Notification";
import type { PreferencePolicy } from "../../src/domain/preferences/Preferences";
import { LondonDate } from "../../src/domain/shared/LondonDate";
import { UserId } from "../../src/domain/shared/UserId";
import { SlotId } from "../../src/domain/slots/SlotId";
import { createGetPreferencesHandler } from "../../src/entrypoints/api/createGetPreferencesHandler";
import { createListNotificationsHandler } from "../../src/entrypoints/api/createListNotificationsHandler";
import { createPutPreferencesHandler } from "../../src/entrypoints/api/createPutPreferencesHandler";
import { FixedClock } from "../fakes/FixedClock";
import { RecordingLogSink } from "../fakes/RecordingLogSink";
import { FIXTURE_EMAIL, FIXTURE_NAME, type HttpEventChanges, type HttpFixture, httpEvent } from "../unit/entrypoints/api/httpEvents";
import { lambdaContext } from "../unit/entrypoints/handlerFixtures";
import {
  createTable,
  deleteTable,
  localDocumentClient,
  NOTIFICATION_HISTORY_FIXTURE,
  readTableFixture,
  USER_PREFERENCES_FIXTURE,
} from "./dynamoLocal";

const POLICY: PreferencePolicy = {
  catalogue: new CourtCatalogue(COURTS),
  maxCourts: MAX_COURTS,
  maxSubscriptionRows: MAX_SUBSCRIPTION_ROWS,
};
const FIRST_SAVE: Date = new Date("2026-12-27T10:00:00.000Z");
const SECOND_SAVE: Date = new Date("2026-12-27T18:30:00.000Z");

/** The response for http-put-preferences.json's body and claims: windows sorted by the domain, courts as sent. */
const FIXTURE_RESPONSE: PreferencesResponse = {
  email: FIXTURE_EMAIL,
  name: FIXTURE_NAME,
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 0, hourStart: 10, hourEnd: 14 },
    { day: 6, hourStart: 10, hourEnd: 14 },
  ],
  active: true,
};

let client: DynamoDBDocumentClient;
let preferencesTable: string;
let notificationsTable: string;

beforeAll(async () => {
  client = localDocumentClient();
  preferencesTable = await createTable(client, "preferences-api", readTableFixture(USER_PREFERENCES_FIXTURE));
  notificationsTable = await createTable(client, "notifications-api", readTableFixture(NOTIFICATION_HISTORY_FIXTURE));
});

afterAll(async () => {
  await deleteTable(client, preferencesTable);
  await deleteTable(client, notificationsTable);
  client.destroy();
});

function preferencesRepository(): DynamoPreferencesRepository {
  return new DynamoPreferencesRepository(new DynamoTable(client, preferencesTable));
}

function notificationRepository(): DynamoNotificationRepository {
  return new DynamoNotificationRepository(new DynamoTable(client, notificationsTable));
}

/** One fixture event for `userId`, with any other changes applied on top. */
function eventFor(
  fixture: HttpFixture,
  userId: string,
  changes: HttpEventChanges = {},
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return httpEvent(fixture, { ...changes, claims: { sub: userId, ...changes.claims } });
}

function getPreferences(userId: string): Promise<APIGatewayProxyStructuredResultV2> {
  const handler = createGetPreferencesHandler({
    getPreferences: new GetPreferences(preferencesRepository()),
    logger: new RecordingLogSink(),
  });
  return handler(eventFor("http-get-preferences", userId), lambdaContext("TennisDev-App-GetPreferences"));
}

/** A PUT of the fixture body at `at`; `changes` can drop or replace claims. */
function putPreferences(
  userId: string,
  at: Date,
  changes: HttpEventChanges = {},
): Promise<APIGatewayProxyStructuredResultV2> {
  const handler = createPutPreferencesHandler({
    savePreferences: new SavePreferences(preferencesRepository(), POLICY, new FixedClock(at)),
    logger: new RecordingLogSink(),
  });
  return handler(eventFor("http-put-preferences", userId, changes), lambdaContext("TennisDev-App-PutPreferences"));
}

function listNotifications(userId: string, cursor?: string): Promise<APIGatewayProxyStructuredResultV2> {
  const handler = createListNotificationsHandler({
    listNotifications: new ListNotifications(notificationRepository()),
    logger: new RecordingLogSink(),
  });
  const query: HttpEventChanges["query"] = cursor === undefined ? null : { cursor };
  return handler(eventFor("http-list-notifications", userId, { query }), lambdaContext("TennisDev-App-ListNotifications"));
}

function bodyOf(response: APIGatewayProxyStructuredResultV2): unknown {
  return JSON.parse(response.body ?? "");
}

async function rawPreferences(userId: string): Promise<Record<string, unknown> | undefined> {
  const { Item: item }: GetCommandOutput = await client.send(
    new GetCommand({ TableName: preferencesTable, Key: { userId } }),
  );
  return item;
}

describe("R6.1, R6.3, R7.1 / AP-09, AP-10 get and put on DynamoDB Local", () => {
  it("answers 404 before a save, 200 with the saved body to the PUT, and the same body to a later GET", async () => {
    const userId: string = randomUUID();

    const before: APIGatewayProxyStructuredResultV2 = await getPreferences(userId);
    expect(before.statusCode).toBe(404);
    expect(ErrorResponse.safeParse(bodyOf(before)).success).toBe(true);

    const saved: APIGatewayProxyStructuredResultV2 = await putPreferences(userId, FIRST_SAVE);
    expect(saved.statusCode).toBe(200);
    expect(PreferencesResponse.parse(bodyOf(saved))).toStrictEqual(FIXTURE_RESPONSE);

    const after: APIGatewayProxyStructuredResultV2 = await getPreferences(userId);
    expect(after.statusCode).toBe(200);
    expect(PreferencesResponse.parse(bodyOf(after))).toStrictEqual(FIXTURE_RESPONSE);
  });

  it("removes the stored name when a later PUT carries no name claim", async () => {
    const userId: string = randomUUID();
    expect((await putPreferences(userId, FIRST_SAVE)).statusCode).toBe(200);
    expect(await rawPreferences(userId)).toHaveProperty("name", FIXTURE_NAME);

    const unnamed: APIGatewayProxyStructuredResultV2 = await putPreferences(userId, SECOND_SAVE, {
      claims: { name: undefined },
    });
    const withoutName: PreferencesResponse = {
      email: FIXTURE_RESPONSE.email,
      courts: FIXTURE_RESPONSE.courts,
      dayTimeWindows: FIXTURE_RESPONSE.dayTimeWindows,
      active: FIXTURE_RESPONSE.active,
    };
    expect(unnamed.statusCode).toBe(200);
    expect(PreferencesResponse.parse(bodyOf(unnamed))).toStrictEqual(withoutName);

    expect(await rawPreferences(userId)).not.toHaveProperty("name");
    const after: APIGatewayProxyStructuredResultV2 = await getPreferences(userId);
    expect(after.statusCode).toBe(200);
    expect(PreferencesResponse.parse(bodyOf(after))).toStrictEqual(withoutName);
  });
});

describe("R7.6 / AP-10 saving the same body twice", () => {
  it("leaves the stored item equal to the first save's in every attribute but updatedAt", async () => {
    const userId: string = randomUUID();
    expect((await putPreferences(userId, FIRST_SAVE)).statusCode).toBe(200);
    const first: Record<string, unknown> | undefined = await rawPreferences(userId);
    expect(first).toMatchObject({ createdAt: FIRST_SAVE.toISOString(), updatedAt: FIRST_SAVE.toISOString() });

    expect((await putPreferences(userId, SECOND_SAVE)).statusCode).toBe(200);

    expect(await rawPreferences(userId)).toStrictEqual({ ...first, updatedAt: SECOND_SAVE.toISOString() });
  });
});

describe("R8.1, R8.7 / AP-11 list on DynamoDB Local", () => {
  const START: number = Date.parse("2026-12-27T08:00:00.000Z");
  const MINUTE: number = 60_000;

  /** `count` notifications for `userId`, one a minute from `start`, recorded through the real repository. */
  async function storeHistory(userId: string, count: number, start: number): Promise<string[]> {
    const sentAt: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const notification: Notification = Notification.create({
        userId: UserId.of(userId),
        sentAt: new Date(start + index * MINUTE),
        slotIds: [SlotId.of(CourtId.of("highbury-tennis"), LondonDate.parse("2026-12-28"), "10:00")],
        deliveryStatus: "sent",
        messageId: `msg-${userId}-${index}`,
      });
      expect(await notificationRepository().record(notification)).toBe(true);
      sentAt.push(notification.sentAt.toISOString());
    }
    return sentAt;
  }

  it("pages 25 stored notifications as 20 then 5, newest first, and refuses the cursor from another user", async () => {
    const caller: string = randomUUID();
    const other: string = randomUUID();
    const callerSentAt: string[] = await storeHistory(caller, 25, START);
    // The other user's history sits half a minute after the caller's, so a leak would show in sentAt.
    await storeHistory(other, 3, START + 30_000);

    const first: APIGatewayProxyStructuredResultV2 = await listNotifications(caller);
    expect(first.statusCode).toBe(200);
    const firstPage: NotificationsResponse = NotificationsResponse.parse(bodyOf(first));
    expect(firstPage.items).toHaveLength(20);
    expect(firstPage.nextCursor).not.toBeNull();

    const second: APIGatewayProxyStructuredResultV2 = await listNotifications(caller, firstPage.nextCursor as string);
    expect(second.statusCode).toBe(200);
    const secondPage: NotificationsResponse = NotificationsResponse.parse(bodyOf(second));
    expect(secondPage.items).toHaveLength(5);
    expect(secondPage.nextCursor).toBeNull();

    const listed: string[] = [...firstPage.items, ...secondPage.items].map((item) => item.sentAt);
    expect(listed).toStrictEqual([...callerSentAt].reverse());

    const foreign: APIGatewayProxyStructuredResultV2 = await listNotifications(other, firstPage.nextCursor as string);
    expect(foreign.statusCode).toBe(400);
    const refused: unknown = bodyOf(foreign);
    expect(ErrorResponse.safeParse(refused).success).toBe(true);
    expect(refused).not.toHaveProperty("items");
  });
});
