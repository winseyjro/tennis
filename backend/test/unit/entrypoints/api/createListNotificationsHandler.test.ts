import { ErrorResponse, NotificationsResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import type { Page } from "../../../../src/application/ports/Page";
import { ListNotifications } from "../../../../src/application/use-cases/ListNotifications";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { createListNotificationsHandler } from "../../../../src/entrypoints/api/createListNotificationsHandler";
import { InMemoryNotificationRepository } from "../../../fakes/InMemoryNotificationRepository";
import { RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { lambdaContext } from "../handlerFixtures";
import { FIXTURE_SUB, httpEvent } from "./httpEvents";

type ListHandler = (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context,
) => Promise<APIGatewayProxyStructuredResultV2>;

const CONTEXT_NAME: string = "TennisDev-App-ListNotifications";
const CALLER: UserId = UserId.of(FIXTURE_SUB);
const OTHER: UserId = UserId.of("5f6e7d8c-9b0a-4c1d-8e2f-3a4b5c6d7e8f");
const START: number = Date.parse("2026-12-27T08:00:00.000Z");
const MINUTE: number = 60_000;
// The other user's notifications sit half a minute after the caller's, so one leaking into a page shows in sentAt.
const OTHER_OFFSET: number = 30_000;

/** `count` notifications for `userId`, one a minute from `start`, so the newest has the highest index. */
function history(userId: UserId, count: number, start: number): Notification[] {
  return Array.from({ length: count }, (_unused: unknown, index: number) =>
    Notification.create({
      userId,
      sentAt: new Date(start + index * MINUTE),
      slotIds: [SlotId.of(CourtId.of("highbury-tennis"), LondonDate.parse("2026-12-28"), "10:00")],
      deliveryStatus: "sent",
      messageId: `msg-${userId.value}-${index}`,
    }),
  );
}

function iso(epochMillis: number): string {
  return new Date(epochMillis).toISOString();
}

interface ExecuteCall {
  readonly userId: string;
  readonly cursor: string | undefined;
}

/** The real use case, with each call's arguments recorded, so a test can see what the handler passed (R8.2). */
class RecordingListNotifications implements Pick<ListNotifications, "execute"> {
  readonly calls: ExecuteCall[] = [];

  constructor(private readonly inner: Pick<ListNotifications, "execute">) { }

  execute(userId: UserId, cursor?: string): Promise<Page<Notification>> {
    this.calls.push({ userId: userId.value, cursor });
    return this.inner.execute(userId, cursor);
  }
}

interface Setup {
  readonly handler: ListHandler;
  readonly repository: InMemoryNotificationRepository;
  readonly listNotifications: RecordingListNotifications;
  /** Every repository call, in order. */
  readonly journal: string[];
}

// No default for `initial`: a default would also apply to an explicit undefined and hide a test bug.
function setup(initial: readonly Notification[]): Setup {
  const journal: string[] = [];
  const repository: InMemoryNotificationRepository = new InMemoryNotificationRepository({ journal, initial });
  const listNotifications: RecordingListNotifications = new RecordingListNotifications(
    new ListNotifications(repository),
  );
  const handler: ListHandler = createListNotificationsHandler({
    listNotifications,
    logger: new RecordingLogSink(),
  });
  return { handler, repository, listNotifications, journal };
}

function invoke(
  handler: ListHandler,
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyStructuredResultV2> {
  return handler(event, lambdaContext(CONTEXT_NAME));
}

/** The parsed body, after checking it is sent as JSON (R9.2). */
function jsonBody(result: APIGatewayProxyStructuredResultV2): unknown {
  expect(result.headers?.["content-type"]).toBe("application/json");
  return JSON.parse(result.body ?? "") as unknown;
}

/** A 200 body, after checking it passes the Notifications_Response schema (R10.3). */
function okBody(result: APIGatewayProxyStructuredResultV2): NotificationsResponse {
  expect(result.statusCode).toBe(200);
  const body: unknown = jsonBody(result);
  expect(NotificationsResponse.safeParse(body).success).toBe(true);
  return body as NotificationsResponse;
}

/** An error body, after checking the status and that it passes the Error_Response schema (R9.2). */
function errorBody(result: APIGatewayProxyStructuredResultV2, status: number): unknown {
  expect(result.statusCode).toBe(status);
  const body: unknown = jsonBody(result);
  expect(ErrorResponse.safeParse(body).success).toBe(true);
  return body;
}

function sentAtTimes(body: NotificationsResponse): string[] {
  return body.items.map((item: NotificationsResponse["items"][number]) => item.sentAt);
}

describe("R8.1 no cursor gives the caller's first page, newest first, at most 20", () => {
  it("answers 200 with the caller's 20 newest notifications and a next cursor, and none of another user's", async () => {
    const { handler, listNotifications } = setup([
      ...history(CALLER, 25, START),
      ...history(OTHER, 25, START + OTHER_OFFSET),
    ]);

    const body: NotificationsResponse = okBody(await invoke(handler, httpEvent("http-list-notifications")));

    expect(sentAtTimes(body)).toEqual(
      Array.from({ length: 20 }, (_unused: unknown, i: number) => iso(START + (24 - i) * MINUTE)),
    );
    expect(typeof body.nextCursor).toBe("string");
    expect(listNotifications.calls).toEqual([{ userId: FIXTURE_SUB, cursor: undefined }]);
  });

  it("maps each notification as sentAt, slots as court ID, date and start time, slot count and status (R8.5)", async () => {
    const { handler } = setup(history(CALLER, 1, START));

    const body: NotificationsResponse = okBody(await invoke(handler, httpEvent("http-list-notifications")));

    expect(body).toStrictEqual({
      items: [
        {
          sentAt: iso(START),
          slots: [{ courtId: "highbury-tennis", date: "2026-12-28", startTime: "10:00" }],
          slotCount: 1,
          deliveryStatus: "sent",
        },
      ],
      nextCursor: null,
    });
  });

  it("an empty history gives { items: [], nextCursor: null }", async () => {
    const { handler } = setup(history(OTHER, 3, START));

    const body: NotificationsResponse = okBody(await invoke(handler, httpEvent("http-list-notifications")));

    expect(body).toStrictEqual({ items: [], nextCursor: null });
  });
});

describe("R8.2 the cursor query parameter reaches ListNotifications unchanged", () => {
  it("the first page's cursor gives the next page, and the use case receives that exact cursor", async () => {
    const { handler, listNotifications } = setup(history(CALLER, 25, START));
    const first: NotificationsResponse = okBody(await invoke(handler, httpEvent("http-list-notifications")));
    const cursor: string = first.nextCursor as string;

    const second: NotificationsResponse = okBody(
      await invoke(handler, httpEvent("http-list-notifications", { query: { cursor } })),
    );

    expect(listNotifications.calls[1]).toEqual({ userId: FIXTURE_SUB, cursor });
    expect(sentAtTimes(second)).toEqual(
      Array.from({ length: 5 }, (_unused: unknown, i: number) => iso(START + (4 - i) * MINUTE)),
    );
    expect(second.nextCursor).toBeNull();
  });

  // `+`, `/` and `=` are percent-encoded in the query string, so this checks the handler decodes it exactly once.
  it("a cursor with characters the query string encodes reaches the use case as sent", async () => {
    const { handler, listNotifications } = setup([]);
    const cursor: string = "ab+cd/ef==";

    await invoke(handler, httpEvent("http-list-notifications", { query: { cursor } }));

    expect(listNotifications.calls).toEqual([{ userId: FIXTURE_SUB, cursor }]);
  });
});

describe("R8.3 an empty cursor or one over 512 characters gets 400 before any read", () => {
  it.each([
    ["an empty cursor (`cursor=`)", ""],
    ["a 513-character cursor", "a".repeat(513)],
  ])("%s gives 400 and no use-case or repository call", async (_label: string, cursor: string) => {
    const { handler, listNotifications, journal } = setup(history(CALLER, 3, START));

    const result: APIGatewayProxyStructuredResultV2 = await invoke(
      handler,
      httpEvent("http-list-notifications", { query: { cursor } }),
    );

    expect(errorBody(result, 400)).toStrictEqual({
      message: "Invalid request",
      details: ["cursor must be 1-512 characters"],
    });
    expect(listNotifications.calls).toEqual([]);
    expect(journal).toEqual([]);
  });

  it("a 512-character cursor passes the query check and reaches the use case", async () => {
    const { handler, listNotifications } = setup(history(CALLER, 3, START));
    const cursor: string = "a".repeat(512);

    const result: APIGatewayProxyStructuredResultV2 = await invoke(
      handler,
      httpEvent("http-list-notifications", { query: { cursor } }),
    );

    expect(listNotifications.calls).toEqual([{ userId: FIXTURE_SUB, cursor }]);
    // It isn't a cursor the repository issued, so the repository refuses it (R8.4), not the query check.
    expect(errorBody(result, 400)).toMatchObject({ message: "Invalid page request" });
  });
});

describe("R8.4 a cursor ListNotifications rejects gets 400 and no notification", () => {
  const notJson: string = Buffer.from("not a cursor", "utf8").toString("base64url");

  it.each([
    ["not base64url", "!!!!", "cursor is not base64url"],
    ["base64url of text that isn't JSON", notJson, "cursor is not JSON"],
  ])(
    "a malformed cursor (%s) gives 400 with the repository's reason",
    async (_label: string, cursor: string, reason: string) => {
      const { handler } = setup(history(CALLER, 25, START));

      const result: APIGatewayProxyStructuredResultV2 = await invoke(
        handler,
        httpEvent("http-list-notifications", { query: { cursor } }),
      );

      expect(errorBody(result, 400)).toStrictEqual({ message: "Invalid page request", details: [reason] });
    },
  );

  it("another user's cursor gives 400 and none of either user's notifications", async () => {
    const { handler, repository, listNotifications } = setup([
      ...history(CALLER, 25, START),
      ...history(OTHER, 25, START + OTHER_OFFSET),
    ]);
    const othersCursor: string = (await repository.listFor(OTHER, { limit: 20 })).nextCursor as string;

    const result: APIGatewayProxyStructuredResultV2 = await invoke(
      handler,
      httpEvent("http-list-notifications", { query: { cursor: othersCursor } }),
    );

    expect(errorBody(result, 400)).toStrictEqual({
      message: "Invalid page request",
      details: ["cursor was not issued for this user"],
    });
    // The caller is the token's sub, whatever the cursor names (R5.1).
    expect(listNotifications.calls).toEqual([{ userId: FIXTURE_SUB, cursor: othersCursor }]);
  });
});

describe("R5.2 an access token gets 401", () => {
  it("answers 401 with an Error_Response and makes no use-case or repository call", async () => {
    const { handler, listNotifications, journal } = setup(history(CALLER, 3, START));

    const result: APIGatewayProxyStructuredResultV2 = await invoke(
      handler,
      httpEvent("http-list-notifications", { claims: { token_use: "access" } }),
    );

    expect(errorBody(result, 401)).toStrictEqual({ message: "an ID token is required" });
    expect(listNotifications.calls).toEqual([]);
    expect(journal).toEqual([]);
  });
});
