// The NotificationRepository contract (S03 D21): one set of cases that every implementation must pass, so the
// in-memory fake that NotifyUser and ListNotifications are tested with behaves like S04's DynamoDB repository. Not a
// test file itself: each implementation has a *.test.ts that calls notificationRepositoryContract with a factory
// (inMemoryNotificationRepository.test.ts here; S04 adds the DynamoDB Local run). The example cases encode
// SOFTWARE_ARCHITECTURE.md §6.2 rules 4 (a failed condition is a result) and 6 (a cursor is checked against its
// caller). The example cases are followed by Property 12, a model-based fast-check property over interleaved record,
// latestFor and listFor calls.
//
// Feature: 03-domain-model, Property 12: Notification pages cover the history newest first
import { randomUUID } from "node:crypto";
import * as fc from "fast-check";
import type { NotificationRepository } from "../../src/application/ports/NotificationRepository";
import type { Page } from "../../src/application/ports/Page";
import { type DeliveryStatus, Notification } from "../../src/domain/notifications/Notification";
import { ValidationError } from "../../src/domain/shared/errors";
import { UserId } from "../../src/domain/shared/UserId";
import { SlotId } from "../../src/domain/slots/SlotId";

/** Builds the repository under test. Called before each case; may return the same backing store every time. */
export type NotificationRepositoryFactory = () => NotificationRepository | Promise<NotificationRepository>;

export interface NotificationRepositoryContractOptions {
  /** fast-check runs for Property 12: 100 by default, fewer on DynamoDB Local, as in S02's slot suite. */
  readonly propertyRuns?: number;
}

/** The fields a caller can observe through the port, as plain values so a failing case prints a readable diff. */
interface NotificationView {
  readonly userId: string;
  readonly sentAt: string;
  readonly slotIds: readonly string[];
  readonly slotCount: number;
  readonly deliveryStatus: DeliveryStatus;
  readonly messageId: string | undefined;
}

function view(notification: Notification): NotificationView {
  return {
    userId: notification.userId.value,
    sentAt: notification.sentAt.toISOString(),
    slotIds: notification.slotIds.map((slotId: SlotId) => slotId.toString()),
    slotCount: notification.slotCount,
    deliveryStatus: notification.deliveryStatus,
    messageId: notification.messageId,
  };
}

// Order matters for AP-11, so these keep the page's order rather than sorting.
function sentAts(notifications: readonly Notification[]): string[] {
  return notifications.map((notification: Notification) => notification.sentAt.toISOString());
}

// An implementation may keep one store across cases (S04 uses one DynamoDB Local table per file), so each case works
// on users no other case or earlier run uses. randomUUID gives the lowercase 8-4-4-4-12 form UserId requires.
function freshUser(): UserId {
  return UserId.of(randomUUID());
}

// The DATA_MODEL.md §3.4 example slots, plus one on another court and date.
const SUN_10: string = "highbury-tennis#2026-12-27#10:00";
const SUN_11: string = "highbury-tennis#2026-12-27#11:00";
const FRI_07: string = "tennis-court-outdoor#2026-11-13#07:00";

interface NotificationOverrides {
  readonly slotIds?: readonly string[];
  readonly deliveryStatus?: DeliveryStatus;
  readonly messageId?: string | undefined;
}

/** A valid notification for `user` at `sentAt` (ISO, millisecond precision, the form NotificationHistory stores). */
function notification(user: UserId, sentAt: string, overrides: NotificationOverrides = {}): Notification {
  return Notification.create({
    userId: user,
    sentAt: new Date(sentAt),
    slotIds: (overrides.slotIds ?? [SUN_10]).map((value: string) => SlotId.parse(value)),
    deliveryStatus: overrides.deliveryStatus ?? "sent",
    // `in`, so a case can ask for no message ID (a failed send) rather than getting the default.
    messageId: "messageId" in overrides ? overrides.messageId : `ses-${sentAt}`,
  });
}

/**
 * Awaits `run` and returns the error it rejects with. The port is asynchronous, so a synchronous throw is itself a
 * contract break (a caller using `.catch` would miss it) and fails the case with its own message.
 */
async function rejectionOf(run: () => Promise<unknown>): Promise<unknown> {
  let pending: Promise<unknown>;
  try {
    pending = run();
  } catch (error: unknown) {
    throw new Error(`threw synchronously instead of returning a rejected promise: ${String(error)}`, {
      cause: error,
    });
  }
  try {
    await pending;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("resolved, but a rejection was expected");
}

async function expectValidationRejection(run: () => Promise<unknown>): Promise<void> {
  expect(await rejectionOf(run)).toBeInstanceOf(ValidationError);
}

/** Every page from the first, following nextCursor until it is null. Stops after `maxPages` so a loop fails fast. */
async function allPages(
  repository: NotificationRepository,
  user: UserId,
  limit: number,
  maxPages: number,
): Promise<Page<Notification>[]> {
  const pages: Page<Notification>[] = [];
  let cursor: string | undefined;
  do {
    const page: Page<Notification> = await repository.listFor(
      user,
      cursor === undefined ? { limit } : { limit, cursor },
    );
    pages.push(page);
    cursor = page.nextCursor ?? undefined;
    if (pages.length > maxPages && cursor !== undefined) {
      throw new Error(`still returning a nextCursor after ${maxPages} pages`);
    }
  } while (cursor !== undefined);
  return pages;
}

export function notificationRepositoryContract(
  implementation: string,
  create: NotificationRepositoryFactory,
  options: NotificationRepositoryContractOptions = {},
): void {
  describe(`${implementation} satisfies the NotificationRepository contract`, () => {
    let repository: NotificationRepository;
    let user: UserId;

    beforeEach(async () => {
      repository = await create();
      user = freshUser();
    });

    async function recordAll(notifications: readonly Notification[]): Promise<void> {
      for (const n of notifications) {
        expect(await repository.record(n)).toBe(true);
      }
    }

    describe("R15.1 / AP-07 latestFor", () => {
      it("returns null for a user with no notification", async () => {
        expect(await repository.latestFor(user)).toBeNull();
      });

      it("returns the notification with the latest sentAt, whatever order they were recorded in", async () => {
        await recordAll([
          notification(user, "2026-12-24T10:15:09.412Z"),
          notification(user, "2026-12-24T22:05:00.000Z", { slotIds: [SUN_10, SUN_11] }),
          notification(user, "2026-12-20T07:00:00.000Z"),
        ]);

        const latest: Notification | null = await repository.latestFor(user);

        expect(latest).toBeInstanceOf(Notification);
        expect(latest === null ? null : view(latest)).toEqual({
          userId: user.value,
          sentAt: "2026-12-24T22:05:00.000Z",
          slotIds: [SUN_10, SUN_11],
          slotCount: 2,
          deliveryStatus: "sent",
          messageId: "ses-2026-12-24T22:05:00.000Z",
        });
      });

      it("orders by sentAt to the millisecond", async () => {
        await recordAll([
          notification(user, "2026-12-24T10:15:09.413Z"),
          notification(user, "2026-12-24T10:15:09.412Z"),
        ]);

        const latest: Notification | null = await repository.latestFor(user);

        expect(latest?.sentAt.toISOString()).toBe("2026-12-24T10:15:09.413Z");
      });

      it("never returns another user's notification", async () => {
        const other: UserId = freshUser();
        await recordAll([
          notification(user, "2026-12-24T10:15:09.412Z"),
          notification(other, "2026-12-25T10:15:09.412Z"),
        ]);

        expect((await repository.latestFor(user))?.userId.value).toBe(user.value);
        expect(await repository.latestFor(freshUser())).toBeNull();
      });
    });

    describe("R15.2 / AP-08 record", () => {
      it("stores a new notification with every field, and returns true", async () => {
        // Slots given out of order and a failed send with no message ID: the stored value keeps both as created.
        const failed: Notification = notification(user, "2026-12-24T10:15:09.412Z", {
          slotIds: [FRI_07, SUN_11, SUN_10],
          deliveryStatus: "failed",
          messageId: undefined,
        });

        expect(await repository.record(failed)).toBe(true);

        const latest: Notification | null = await repository.latestFor(user);
        expect(latest === null ? null : view(latest)).toEqual({
          userId: user.value,
          sentAt: "2026-12-24T10:15:09.412Z",
          slotIds: [SUN_10, SUN_11, FRI_07],
          slotCount: 3,
          deliveryStatus: "failed",
          messageId: undefined,
        });
      });

      it("returns false for a second notification with the same user and sentAt, and changes nothing", async () => {
        const first: Notification = notification(user, "2026-12-24T10:15:09.412Z", { slotIds: [SUN_10] });
        expect(await repository.record(first)).toBe(true);

        const repeat: Notification = notification(user, "2026-12-24T10:15:09.412Z", {
          slotIds: [SUN_11, FRI_07],
          deliveryStatus: "bounced",
          messageId: "ses-other",
        });

        expect(await repository.record(repeat)).toBe(false);
        const latest: Notification | null = await repository.latestFor(user);
        expect(latest === null ? null : view(latest)).toEqual(view(first));
        const page: Page<Notification> = await repository.listFor(user, { limit: 10 });
        expect(page.items.map(view)).toEqual([view(first)]);
      });

      it("treats the same sentAt for another user as a new notification", async () => {
        const other: UserId = freshUser();
        expect(await repository.record(notification(user, "2026-12-24T10:15:09.412Z"))).toBe(true);

        expect(await repository.record(notification(other, "2026-12-24T10:15:09.412Z"))).toBe(true);

        expect((await repository.latestFor(other))?.userId.value).toBe(other.value);
      });
    });

    describe("R15.3 / AP-11 listFor pages newest first", () => {
      // Recorded out of order, so a store that returns insertion order fails.
      const SENT_ATS: readonly string[] = [
        "2026-12-22T07:00:00.000Z",
        "2026-12-24T22:05:00.000Z",
        "2026-12-20T07:00:00.000Z",
        "2026-12-24T10:15:09.412Z",
        "2026-12-23T12:30:00.000Z",
      ];
      const NEWEST_FIRST: readonly string[] = [
        "2026-12-24T22:05:00.000Z",
        "2026-12-24T10:15:09.412Z",
        "2026-12-23T12:30:00.000Z",
        "2026-12-22T07:00:00.000Z",
        "2026-12-20T07:00:00.000Z",
      ];

      it("returns an empty last page for a user with no notification", async () => {
        const page: Page<Notification> = await repository.listFor(user, { limit: 20 });

        expect(page.items).toEqual([]);
        expect(page.nextCursor).toBeNull();
      });

      it("returns the whole history in one page, newest first, when it is shorter than the limit", async () => {
        await recordAll(SENT_ATS.map((sentAt: string) => notification(user, sentAt)));

        const page: Page<Notification> = await repository.listFor(user, { limit: 20 });

        expect(sentAts(page.items)).toEqual(NEWEST_FIRST);
        expect(page.items.every((n: Notification) => n instanceof Notification)).toBe(true);
        expect(page.nextCursor).toBeNull();
      });

      it.each([1, 2, 3, 5])(
        "with limit %i, following nextCursor returns each notification once, newest first, then null",
        async (limit: number) => {
          await recordAll(SENT_ATS.map((sentAt: string) => notification(user, sentAt)));

          const pages: Page<Notification>[] = await allPages(repository, user, limit, SENT_ATS.length + 1);

          // The first page holds the `limit` newest. Later pages may end with an empty one: DynamoDB returns a
          // LastEvaluatedKey after a full page even when nothing follows, so the contract allows it.
          expect(sentAts(pages[0]?.items ?? [])).toEqual(NEWEST_FIRST.slice(0, limit));
          for (const page of pages) {
            expect(page.items.length).toBeLessThanOrEqual(limit);
          }
          expect(sentAts(pages.flatMap((page: Page<Notification>) => [...page.items]))).toEqual(NEWEST_FIRST);
          expect(pages[pages.length - 1]?.nextCursor).toBeNull();
        },
      );

      it("returns every field of each listed notification", async () => {
        await recordAll([
          notification(user, "2026-12-24T10:15:09.412Z", { slotIds: [SUN_11, SUN_10] }),
          notification(user, "2026-12-24T22:05:00.000Z", { deliveryStatus: "bounced", messageId: "ses-bounced" }),
        ]);

        const page: Page<Notification> = await repository.listFor(user, { limit: 20 });

        expect(page.items.map(view)).toEqual([
          {
            userId: user.value,
            sentAt: "2026-12-24T22:05:00.000Z",
            slotIds: [SUN_10],
            slotCount: 1,
            deliveryStatus: "bounced",
            messageId: "ses-bounced",
          },
          {
            userId: user.value,
            sentAt: "2026-12-24T10:15:09.412Z",
            slotIds: [SUN_10, SUN_11],
            slotCount: 2,
            deliveryStatus: "sent",
            messageId: "ses-2026-12-24T10:15:09.412Z",
          },
        ]);
      });

      it("lists only the caller's notifications", async () => {
        const other: UserId = freshUser();
        await recordAll([
          notification(user, "2026-12-24T10:15:09.412Z"),
          notification(other, "2026-12-24T22:05:00.000Z"),
          notification(other, "2026-12-23T12:30:00.000Z"),
        ]);

        const page: Page<Notification> = await repository.listFor(user, { limit: 20 });

        expect(page.items.map((n: Notification) => n.userId.value)).toEqual([user.value]);
      });
    });

    describe("R15.4 / AP-11 listFor rejects a cursor it didn't issue for the caller", () => {
      // None of these can be a cursor an implementation issued: not base64url JSON, or JSON with no position in it.
      it.each([
        ["plain text", "not-a-cursor"],
        ["characters outside base64url", "%%%%"],
        ["base64url of a JSON array", Buffer.from("[]").toString("base64url")],
        ["base64url of an empty JSON object", Buffer.from("{}").toString("base64url")],
      ])("rejects a malformed cursor (%s) with a ValidationError", async (_label: string, cursor: string) => {
        await recordAll([notification(user, "2026-12-24T10:15:09.412Z")]);

        await expectValidationRejection(() => repository.listFor(user, { limit: 20, cursor }));
      });

      it("rejects a cursor issued for another user with a ValidationError", async () => {
        const other: UserId = freshUser();
        // Both users have notifications at the same times, so the cursor's position is valid in either history.
        for (const owner of [user, other]) {
          await recordAll([
            notification(owner, "2026-12-24T22:05:00.000Z"),
            notification(owner, "2026-12-24T10:15:09.412Z"),
            notification(owner, "2026-12-23T12:30:00.000Z"),
          ]);
        }
        const first: Page<Notification> = await repository.listFor(other, { limit: 1 });
        expect(first.nextCursor).not.toBeNull();
        const cursor: string = first.nextCursor ?? "";

        await expectValidationRejection(() => repository.listFor(user, { limit: 1, cursor }));
        // The owner can still follow it, so the rejection is about the caller, not the cursor.
        const second: Page<Notification> = await repository.listFor(other, { limit: 1, cursor });
        expect(sentAts(second.items)).toEqual(["2026-12-24T10:15:09.412Z"]);
      });
    });

    describe("R15.5 / AP-11 listFor limit is an integer from 1 to 100", () => {
      it.each([0, 101, 1.5, -1, Number.NaN])("rejects limit %p with a ValidationError", async (limit: number) => {
        await recordAll([notification(user, "2026-12-24T10:15:09.412Z")]);

        await expectValidationRejection(() => repository.listFor(user, { limit }));
      });

      it.each([1, 100])("accepts limit %i", async (limit: number) => {
        await recordAll([
          notification(user, "2026-12-24T10:15:09.412Z"),
          notification(user, "2026-12-24T22:05:00.000Z"),
        ]);

        const page: Page<Notification> = await repository.listFor(user, { limit });

        expect(sentAts(page.items)).toEqual(["2026-12-24T22:05:00.000Z", "2026-12-24T10:15:09.412Z"].slice(0, limit));
      });
    });

    notificationHistoryProperty(create, options.propertyRuns ?? 100);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Property 12: notification pages cover the history newest first.

// Three users per run, so every listing has neighbours whose items it must leave out, and a foreign cursor always
// has another user to be tried by.
type UserIndex = 0 | 1 | 2;
const USER_INDEXES: readonly UserIndex[] = [0, 1, 2];
const userIndexArb: fc.Arbitrary<UserIndex> = fc.constantFrom<UserIndex>(0, 1, 2);

// Millisecond offsets from the run's base instant. A small pool, so records often repeat a (user, sentAt) pair
// (R15.2), and it includes neighbours 1 ms apart, so ordering must use the full precision of sentAt.
const SENT_AT_OFFSETS_MS: readonly number[] = [0, 1, 2, 999, 1_000, 60_000, 3_600_000, 86_400_000];

// Base instants from 2000 to 2099, so base + the largest offset stays inside the 2000–2100 range of the S03
// generators and every sentAt has the plain YYYY-MM-DDTHH:mm:ss.sssZ ISO form a cursor may carry.
const baseMsArb: fc.Arbitrary<number> = fc.integer({
  min: Date.UTC(2000, 0, 1),
  max: Date.UTC(2099, 11, 31),
});

const SLOT_POOL: readonly string[] = [SUN_10, SUN_11, FRI_07];

interface RecordOp {
  readonly kind: "record";
  readonly user: UserIndex;
  readonly offset: number;
  readonly slotIds: readonly string[];
  readonly deliveryStatus: DeliveryStatus;
  // undefined for a failed send with no SES message ID, so the stored value must keep the absence.
  readonly messageId: string | undefined;
}
interface LatestOp {
  readonly kind: "latest";
  readonly user: UserIndex;
}
interface ListOp {
  readonly kind: "list";
  readonly user: UserIndex;
  readonly limit: number;
}
interface ForeignCursorOp {
  readonly kind: "foreign";
  readonly owner: UserIndex;
  // 1 or 2 users after the owner (mod 3), so the caller is never the owner.
  readonly callerShift: 1 | 2;
  readonly limit: number;
}
type HistoryOp = RecordOp | LatestOp | ListOp | ForeignCursorOp;

// R15.5 allows 1–100. Histories here hold at most 8 items per user, so most of that range gives one page; small
// limits are weighted in so following several cursors, and a full last page, come up in most runs.
const limitArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 4 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 100 }) },
);

const historyOpArb: fc.Arbitrary<HistoryOp> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("record" as const),
      user: userIndexArb,
      offset: fc.constantFrom(...SENT_AT_OFFSETS_MS),
      slotIds: fc.shuffledSubarray([...SLOT_POOL], { minLength: 1 }),
      deliveryStatus: fc.constantFrom<DeliveryStatus>("sent", "failed", "bounced"),
      messageId: fc.option(fc.constantFrom("ses-a", "ses-b"), { nil: undefined }),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("latest" as const), user: userIndexArb }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("list" as const), user: userIndexArb, limit: limitArb }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("foreign" as const),
      owner: userIndexArb,
      callerShift: fc.constantFrom<1 | 2>(1, 2),
      limit: fc.integer({ min: 1, max: 3 }),
    }),
  },
);

function notificationHistoryProperty(create: NotificationRepositoryFactory, numRuns: number): void {
  describe("R15.1, R15.3, R15.4, R15.6 Property 12: notification pages cover the history newest first", () => {
    it(
      "agrees with a per-user model keyed by sentAt across interleaved record, latestFor and listFor calls",
      async () => {
        await fc.assert(
          fc.asyncProperty(
            baseMsArb,
            fc.array(historyOpArb, { minLength: 1, maxLength: 30 }),
            limitArb,
            async (baseMs: number, ops: readonly HistoryOp[], finalLimit: number) => {
              const repository: NotificationRepository = await create();
              // Fresh users per run (and per shrink replay), so a shared DynamoDB table holds nothing from earlier
              // runs or cases.
              const users: readonly [UserId, UserId, UserId] = [freshUser(), freshUser(), freshUser()];

              // The oracle: per user, the view of the first notification recorded at each sentAt millisecond. A
              // repeated (user, sentAt) must return false and leave the first in place (R15.2, rule 4).
              const model: Map<number, NotificationView>[] = USER_INDEXES.map(
                () => new Map<number, NotificationView>(),
              );
              function newestFirst(user: UserIndex): NotificationView[] {
                return [...(model[user]?.entries() ?? [])]
                  .sort(([a]: [number, NotificationView], [b]: [number, NotificationView]) => b - a)
                  .map(([, stored]: [number, NotificationView]) => stored);
              }

              async function checkLatest(user: UserIndex): Promise<void> {
                const latest: Notification | null = await repository.latestFor(users[user]);
                expect(latest === null ? null : view(latest)).toEqual(newestFirst(user)[0] ?? null);
              }

              async function checkListing(user: UserIndex, limit: number): Promise<void> {
                const expected: NotificationView[] = newestFirst(user);
                // Every page but the last holds at least one item, so a correct implementation needs at most
                // expected.length + 1 pages; more means the cursor isn't making progress.
                const pages: Page<Notification>[] = await allPages(
                  repository,
                  users[user],
                  limit,
                  expected.length + 1,
                );
                pages.forEach((page: Page<Notification>, index: number) => {
                  expect(page.items.length).toBeLessThanOrEqual(limit);
                  // Only the last page may be empty: DynamoDB can return a LastEvaluatedKey after a full page
                  // even when nothing follows.
                  if (index < pages.length - 1) {
                    expect(page.items.length).toBeGreaterThan(0);
                  }
                });
                // Each notification once, newest first, every field: the concatenation is the model exactly.
                expect(pages.flatMap((page: Page<Notification>) => page.items.map(view))).toEqual(expected);
                expect(pages[pages.length - 1]?.nextCursor).toBeNull();
              }

              for (const op of ops) {
                switch (op.kind) {
                  case "record": {
                    const sentAtMs: number = baseMs + op.offset;
                    const created: Notification = Notification.create({
                      userId: users[op.user],
                      sentAt: new Date(sentAtMs),
                      slotIds: op.slotIds.map((value: string) => SlotId.parse(value)),
                      deliveryStatus: op.deliveryStatus,
                      messageId: op.messageId,
                    });
                    const history: Map<number, NotificationView> | undefined = model[op.user];
                    const isNew: boolean = history?.has(sentAtMs) !== true;
                    expect(await repository.record(created)).toBe(isNew);
                    if (isNew) {
                      history?.set(sentAtMs, view(created));
                    }
                    break;
                  }
                  case "latest":
                    await checkLatest(op.user);
                    break;
                  case "list":
                    await checkListing(op.user, op.limit);
                    break;
                  case "foreign": {
                    const caller: UserIndex = ((op.owner + op.callerShift) % 3) as UserIndex;
                    const first: Page<Notification> = await repository.listFor(users[op.owner], {
                      limit: op.limit,
                    });
                    // With no cursor issued there is nothing to misuse; a cursor can only be absent when the
                    // owner's whole history fits on the first page.
                    if (first.nextCursor === null) {
                      expect(newestFirst(op.owner).length).toBeLessThanOrEqual(op.limit);
                    } else {
                      const cursor: string = first.nextCursor;
                      await expectValidationRejection(() =>
                        repository.listFor(users[caller], { limit: op.limit, cursor }),
                      );
                    }
                    break;
                  }
                }
              }

              // After the whole sequence, every user in the run, including ones nothing was recorded for.
              for (const user of USER_INDEXES) {
                await checkLatest(user);
                await checkListing(user, finalLimit);
              }
            },
          ),
          { numRuns },
        );
      },
      // DynamoDB Local serves each run's requests in milliseconds, but a cold container can be slower.
      120_000,
    );
  });
}
