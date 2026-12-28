// Property test for the list-notifications handler (AP-11): paging returns the caller's own history and nothing
// else, and a cursor the repository refuses (another user's, or one it never issued) gets 400 with no notification.
// The handler runs on a real ListNotifications over InMemoryNotificationRepository, the fake that passes S04's
// repository contract, so the cursor checks are the repository's own. Oracles are loops over the generated data; none
// calls a mapper or a schema to compute what it expects.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { ErrorResponse, NotificationsResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import { ListNotifications } from "../../../../src/application/use-cases/ListNotifications";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { type DeliveryStatus, Notification } from "../../../../src/domain/notifications/Notification";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { createListNotificationsHandler } from "../../../../src/entrypoints/api/createListNotificationsHandler";
import { InMemoryNotificationRepository } from "../../../fakes/InMemoryNotificationRepository";
import { RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { COURT_ID_POOL, londonDateStringArb, startTimeArb, uuidArb } from "../../domain/arbitraries";
import { lambdaContext } from "../handlerFixtures";
import { httpEvent, type HttpEventChanges } from "./httpEvents";

type ListHandler = (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context,
) => Promise<APIGatewayProxyStructuredResultV2>;

const RUNS = 100;
const CONTEXT_NAME: string = "TennisDev-App-ListNotifications";
/** AP-11's fixed page size (DATA_MODEL.md "Limit 20"), written here rather than imported, so the oracle is separate. */
const PAGE_SIZE: number = 20;
/** More pages than any generated history needs (50 notifications), so a walk that never ends fails instead. */
const MAX_PAGES: number = 10;
const START_MS: number = Date.UTC(2026, 11, 27, 8);
// sentAt is drawn from 601 seconds for every user, so two users often share an instant and a leaked notification
// can't be told apart by time alone: the walk compares every field.
const MAX_OFFSET_SECONDS: number = 600;

interface RawNotification {
  readonly offsetSeconds: number;
  /** Distinct `court#date#HH:mm` strings in generation order, so sorting them is Notification.create's job. */
  readonly slots: readonly string[];
  readonly deliveryStatus: DeliveryStatus;
}

/** How the extra request after the caller's walk gets its cursor. */
type CursorChoice =
  | { readonly kind: "none" }
  | { readonly kind: "own"; readonly pick: number }
  | { readonly kind: "foreign"; readonly pick: number }
  | { readonly kind: "broken"; readonly broken: BrokenCursor };

/**
 * A string the repository never issued for the caller, built once the caller's ID is known. Each form fails a
 * different check of the cursor: its alphabet, its JSON, its shape, its key names, or its sentAt spelling. A
 * well-formed key naming the caller is left out on purpose: the repository reads a position from it without looking
 * it up, so it would be accepted, and it isn't something any client receives.
 */
type BrokenCursor =
  | { readonly form: "not base64url"; readonly text: string; readonly bad: string; readonly at: number }
  | { readonly form: "not JSON"; readonly text: string }
  | { readonly form: "not an object"; readonly value: unknown }
  | { readonly form: "wrong keys"; readonly extraKey: string | undefined }
  | { readonly form: "non-canonical sentAt"; readonly sentAt: string };

interface Scenario {
  /** Distinct users: the first is the caller, the second the other user whose cursor may be sent. */
  readonly userIds: readonly string[];
  readonly callerHistory: readonly RawNotification[];
  readonly otherHistory: readonly RawNotification[];
  /** Histories for the users after the second, as many as there are (the rest are unused). */
  readonly extraHistories: readonly (readonly RawNotification[])[];
  readonly cursor: CursorChoice;
}

/** A plain-literal copy of what a 200 body holds for one notification (R8.5). */
interface ExpectedItem {
  readonly sentAt: string;
  readonly slots: readonly { readonly courtId: string; readonly date: string; readonly startTime: string }[];
  readonly slotCount: number;
  readonly deliveryStatus: DeliveryStatus;
}

/** A raw slot string, built with a template literal rather than SlotId.toString. */
const slotStringArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...COURT_ID_POOL), londonDateStringArb, startTimeArb)
  .map(([court, date, startTime]: [string, string, string]): string => `${court}#${date}#${startTime}`);

const rawNotificationArb: fc.Arbitrary<RawNotification> = fc.record({
  offsetSeconds: fc.integer({ min: 0, max: MAX_OFFSET_SECONDS }),
  slots: fc.uniqueArray(slotStringArb, { minLength: 1, maxLength: 3 }),
  deliveryStatus: fc.constantFrom<DeliveryStatus>("sent", "failed", "bounced"),
});

/**
 * One user's history, unique by sentAt as NotificationHistory's key is. The length is drawn first and uniformly, so
 * multi-page histories are as likely as short ones (an array's default size would rarely pass one page).
 */
function historyArb(minLength: number, maxLength: number): fc.Arbitrary<readonly RawNotification[]> {
  return fc
    .integer({ min: minLength, max: maxLength })
    .chain((length: number) =>
      fc.uniqueArray(rawNotificationArb, {
        selector: (raw: RawNotification): number => raw.offsetSeconds,
        minLength: length,
        maxLength: length,
      }),
    );
}

const brokenCursorArb: fc.Arbitrary<BrokenCursor> = fc.oneof(
  fc.record({
    form: fc.constant("not base64url" as const),
    text: fc.string({ maxLength: 200 }),
    // Outside base64url's alphabet: Node's decoder skips such characters, and the repository then refuses the string.
    bad: fc.constantFrom("!", "+", "/", "=", " ", ".", "%", "~", "é"),
    at: fc.nat(),
  }),
  // A leading "~" is never valid JSON, whatever follows.
  fc.record({ form: fc.constant("not JSON" as const), text: fc.string({ maxLength: 100 }) }),
  fc.record({
    form: fc.constant("not an object" as const),
    value: fc.oneof(
      fc.integer(),
      fc.boolean(),
      fc.constant(null),
      fc.string({ maxLength: 50 }),
      fc.array(fc.integer(), { maxLength: 5 }),
    ),
  }),
  fc.record({
    form: fc.constant("wrong keys" as const),
    // undefined leaves out sentAt; a key adds a third field beside userId and sentAt.
    extraKey: fc.option(
      fc.string({ minLength: 1, maxLength: 20 }).filter((key: string) => key !== "userId" && key !== "sentAt"),
      { nil: undefined },
    ),
  }),
  fc.record({
    form: fc.constant("non-canonical sentAt" as const),
    sentAt: fc.constantFrom(
      "2026-12-27",
      "2026-12-27T08:00:00Z",
      "2026-12-27T08:00:00.000+00:00",
      "2026-12-27T08:00:00.000z",
      "2026-12-27 08:00:00.000Z",
      "not a date",
      "",
    ),
  }),
);

const cursorChoiceArb: fc.Arbitrary<CursorChoice> = fc.oneof(
  fc.constant<CursorChoice>({ kind: "none" }),
  fc.record({ kind: fc.constant("own" as const), pick: fc.nat() }),
  fc.record({ kind: fc.constant("foreign" as const), pick: fc.nat() }),
  fc.record({ kind: fc.constant("broken" as const), broken: brokenCursorArb }),
);

// A cursor is issued only when more follows a full page, so "own" needs a caller and "foreign" another user with more
// than one page. The other user always has something stored, so isolation is checked against real data (R8.7).
const scenarioArb: fc.Arbitrary<Scenario> = cursorChoiceArb.chain((cursor: CursorChoice) =>
  fc.record({
    userIds: fc.uniqueArray(uuidArb, { minLength: 2, maxLength: 4 }),
    callerHistory: historyArb(cursor.kind === "own" ? PAGE_SIZE + 1 : 0, 50),
    otherHistory: historyArb(cursor.kind === "foreign" ? PAGE_SIZE + 1 : 1, 45),
    extraHistories: fc.array(historyArb(0, 25), { minLength: 2, maxLength: 2 }),
    cursor: fc.constant(cursor),
  }),
);

function base64url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

function brokenCursorFor(broken: BrokenCursor, callerId: string): string {
  switch (broken.form) {
    case "not base64url": {
      const at: number = broken.at % (broken.text.length + 1);
      return `${broken.text.slice(0, at)}${broken.bad}${broken.text.slice(at)}`;
    }
    case "not JSON":
      return base64url(`~${broken.text}`);
    case "not an object":
      return base64url(JSON.stringify(broken.value));
    case "wrong keys": {
      const sentAt: string = new Date(START_MS).toISOString();
      const fields: Record<string, unknown> =
        broken.extraKey === undefined ? { userId: callerId } : { userId: callerId, sentAt, [broken.extraKey]: 1 };
      return base64url(JSON.stringify(fields));
    }
    case "non-canonical sentAt":
      return base64url(JSON.stringify({ userId: callerId, sentAt: broken.sentAt }));
  }
}

function sentAtMs(raw: RawNotification): number {
  return START_MS + raw.offsetSeconds * 1000;
}

function notificationOf(userId: string, raw: RawNotification): Notification {
  return Notification.create({
    userId: UserId.of(userId),
    sentAt: new Date(sentAtMs(raw)),
    slotIds: raw.slots.map((value: string): SlotId => {
      const [court, date, startTime] = value.split("#") as [string, string, string];
      return SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime);
    }),
    deliveryStatus: raw.deliveryStatus,
    messageId: undefined,
  });
}

/** The user's history as the list returns it: newest first, slots in code-unit order of their string form. */
function expectedItems(history: readonly RawNotification[]): ExpectedItem[] {
  return [...history]
    .sort((a: RawNotification, b: RawNotification) => b.offsetSeconds - a.offsetSeconds)
    .map((raw: RawNotification): ExpectedItem => ({
      sentAt: new Date(sentAtMs(raw)).toISOString(),
      slots: [...raw.slots].sort().map((value: string) => {
        const [courtId, date, startTime] = value.split("#") as [string, string, string];
        return { courtId, date, startTime };
      }),
      slotCount: raw.slots.length,
      deliveryStatus: raw.deliveryStatus,
    }));
}

function request(
  handler: ListHandler,
  userId: string,
  cursor: string | undefined,
): Promise<APIGatewayProxyStructuredResultV2> {
  // With no cursor the query is left out, as API Gateway omits it when there is no query string.
  const claims: Record<string, unknown> = { sub: userId, "cognito:username": userId };
  const changes: HttpEventChanges = cursor === undefined ? { claims } : { claims, query: { cursor } };
  return handler(httpEvent("http-list-notifications", changes), lambdaContext(CONTEXT_NAME));
}

/** A 200 body, after checking it is sent as JSON (R9.2), passes NotificationsResponse (R10.3) and fits one page. */
function okPage(result: APIGatewayProxyStructuredResultV2): NotificationsResponse {
  expect(result.statusCode).toBe(200);
  expect(result.headers?.["content-type"]).toBe("application/json");
  const body: unknown = JSON.parse(result.body ?? "") as unknown;
  expect(NotificationsResponse.safeParse(body).success).toBe(true);
  const page: NotificationsResponse = body as NotificationsResponse;
  expect(page.items.length).toBeLessThanOrEqual(PAGE_SIZE);
  return page;
}

/** Every page from `cursor` (or the first page) to the one with no next cursor. */
async function walk(
  handler: ListHandler,
  userId: string,
  cursor: string | undefined,
): Promise<NotificationsResponse[]> {
  const pages: NotificationsResponse[] = [];
  let next: string | undefined = cursor;
  do {
    if (pages.length === MAX_PAGES) throw new Error(`no last page after ${MAX_PAGES} pages`);
    const page: NotificationsResponse = okPage(await request(handler, userId, next));
    pages.push(page);
    next = page.nextCursor ?? undefined;
  } while (next !== undefined);
  return pages;
}

function itemsOf(pages: readonly NotificationsResponse[]): unknown[] {
  return pages.flatMap((page: NotificationsResponse) => page.items);
}

/** The next cursors the pages carried, in order. */
function cursorsOf(pages: readonly NotificationsResponse[]): string[] {
  return pages.flatMap((page: NotificationsResponse) => (page.nextCursor === null ? [] : [page.nextCursor]));
}

/**
 * Checks a refused cursor's response: 400 as JSON with an Error_Response from the repository's ValidationError
 * (R8.4, R9.2), no `items` key, and no sentAt or user ID of anyone else in the body text (R8.7).
 */
function expectRefused(result: APIGatewayProxyStructuredResultV2, forbidden: readonly string[]): void {
  expect(result.statusCode).toBe(400);
  expect(result.headers?.["content-type"]).toBe("application/json");
  const text: string = result.body ?? "";
  const body: unknown = JSON.parse(text) as unknown;
  expect(ErrorResponse.safeParse(body).success).toBe(true);
  const error: ErrorResponse = body as ErrorResponse;
  expect(error.message).toBe("Invalid page request");
  expect(error.details?.length ?? 0).toBeGreaterThan(0);
  expect(Object.keys(body as object)).not.toContain("items");
  expect(forbidden.filter((value: string) => text.includes(value))).toEqual([]);
}

// Feature: 07-auth-and-preferences-api, Property 5: The list returns the caller's own pages, and a foreign or broken cursor is refused
// **Validates: Requirements 5.1, 8.1, 8.4, 8.5, 8.7, 9.2, 10.3**
//
// Every run walks the caller's history from the first page and checks it item by item against the generated data,
// then sends one more request whose cursor is none (the walk alone), one the caller was issued (the walk resumed from
// that page), one issued to the other user while paging their history, or a string never issued. Only the token's
// `sub` changes between callers, so whose history is read comes from the claims alone (R5.1).
describe("Feature: 07-auth-and-preferences-api, Property 5: The list returns the caller's own pages, and a foreign or broken cursor is refused", () => {
  it("R5.1 R8.1 R8.4 R8.5 R8.7 R9.2 R10.3 paging gives exactly the caller's history newest first, and a refused cursor gives 400 with no notification", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario: Scenario) => {
        const [callerId, otherId, ...extraIds] = scenario.userIds as [string, string, ...string[]];
        const histories: [string, readonly RawNotification[]][] = [
          [callerId, scenario.callerHistory],
          [otherId, scenario.otherHistory],
          ...extraIds.map((id: string, i: number): [string, readonly RawNotification[]] => [
            id,
            scenario.extraHistories[i] ?? [],
          ]),
        ];
        const initial: Notification[] = histories.flatMap(([id, history]: [string, readonly RawNotification[]]) =>
          history.map((raw: RawNotification) => notificationOf(id, raw)),
        );
        const handler: ListHandler = createListNotificationsHandler({
          listNotifications: new ListNotifications(new InMemoryNotificationRepository({ initial })),
          logger: new RecordingLogSink(),
        });
        const expected: ExpectedItem[] = expectedItems(scenario.callerHistory);

        const pages: NotificationsResponse[] = await walk(handler, callerId, undefined);
        expect(itemsOf(pages)).toEqual(expected);

        const choice: CursorChoice = scenario.cursor;
        switch (choice.kind) {
          case "none":
            return;
          case "own": {
            const cursors: string[] = cursorsOf(pages);
            expect(cursors.length).toBeGreaterThan(0);
            const k: number = choice.pick % cursors.length;
            // Pages 0..k came before cursor k, so the resumed walk holds what follows them.
            let seen: number = 0;
            for (let i = 0; i <= k; i++) seen += pages[i]?.items.length ?? 0;
            const resumed: NotificationsResponse[] = await walk(handler, callerId, cursors[k]);
            expect(itemsOf(resumed)).toEqual(expected.slice(seen));
            return;
          }
          case "foreign": {
            const otherCursors: string[] = cursorsOf(await walk(handler, otherId, undefined));
            expect(otherCursors.length).toBeGreaterThan(0);
            const cursor: string = otherCursors[choice.pick % otherCursors.length] as string;
            const otherSentAts: string[] = expectedItems(scenario.otherHistory).map(
              (item: ExpectedItem) => item.sentAt,
            );
            expectRefused(await request(handler, callerId, cursor), [otherId, ...otherSentAts]);
            return;
          }
          case "broken": {
            const cursor: string = brokenCursorFor(choice.broken, callerId);
            // Every form stays within the query check's 512 characters, so it is the repository that refuses it.
            expect(cursor.length).toBeGreaterThan(0);
            expect(cursor.length).toBeLessThanOrEqual(512);
            const everySentAt: string[] = histories.flatMap(([, history]: [string, readonly RawNotification[]]) =>
              expectedItems(history).map((item: ExpectedItem) => item.sentAt),
            );
            expectRefused(await request(handler, callerId, cursor), [otherId, ...extraIds, ...everySentAt]);
            return;
          }
        }
      }),
      { numRuns: RUNS },
    );
  });
});
