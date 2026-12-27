import {
  FindSubscribersForOpenedSlots,
  type FindSubscribersResult,
} from "../../../../src/application/use-cases/FindSubscribersForOpenedSlots";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { UserId } from "../../../../src/domain/shared/UserId";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotChange } from "../../../../src/domain/slots/SlotChange";
import { InMemorySubscriptionRepository } from "../../../fakes/InMemorySubscriptionRepository";
import { RecordingUserNotificationQueue } from "../../../fakes/RecordingUserNotificationQueue";
import { buildSlot, type SlotOverrides } from "../../domain/slots/buildSlot";

// 2026-12-27 is a Sunday (day 0) and 2026-12-28 a Monday (day 1), so the keys below can be written as literals.
const SUNDAY = "2026-12-27";
const MONDAY = "2026-12-28";

const ALICE: UserId = UserId.of("11111111-1111-4111-8111-111111111111");
const BOB: UserId = UserId.of("22222222-2222-4222-8222-222222222222");
const CAROL: UserId = UserId.of("33333333-3333-4333-8333-333333333333");

function slot(overrides: SlotOverrides): CourtSlot {
  return buildSlot({ courtId: "highbury-tennis", date: SUNDAY, ...overrides });
}

/** A slot written for the first time, open: an opening. */
function newOpen(overrides: SlotOverrides = {}): SlotChange {
  return new SlotChange(undefined, slot({ ...overrides, isOpen: true }));
}

/** A stored closed slot that is open again: also an opening. */
function reopened(overrides: SlotOverrides = {}): SlotChange {
  return new SlotChange(slot({ ...overrides, isOpen: false }), slot({ ...overrides, isOpen: true }));
}

interface Harness {
  readonly journal: string[];
  readonly subscriptions: InMemorySubscriptionRepository;
  readonly queue: RecordingUserNotificationQueue;
  readonly useCase: FindSubscribersForOpenedSlots;
}

// Rows are seeded through apply and the journal is then cleared, so each case's journal holds only the use case's
// own calls. Both fakes share the journal, so a case can check that every query comes before the one enqueue.
interface SeedRows {
  readonly userId: UserId;
  readonly keys: readonly string[];
}

async function harness(
  rows: readonly SeedRows[] = [],
  fakes: { subscriptions?: InMemorySubscriptionRepository; queue?: RecordingUserNotificationQueue } = {},
): Promise<Harness> {
  const journal: string[] = [];
  const subscriptions: InMemorySubscriptionRepository =
    fakes.subscriptions ?? new InMemorySubscriptionRepository({ journal });
  const queue: RecordingUserNotificationQueue = fakes.queue ?? new RecordingUserNotificationQueue({ journal });
  for (const row of rows) {
    await subscriptions.apply(row.userId, row.keys.map((key: string) => CourtDayHour.parse(key)), []);
  }
  journal.splice(0);
  return { journal, subscriptions, queue, useCase: new FindSubscribersForOpenedSlots(subscriptions, queue) };
}

/** The keys queried, sorted: the queries run in parallel (D16), so their order isn't part of the contract. */
function queriedKeys(journal: readonly string[]): string[] {
  return journal
    .filter((entry: string) => entry.startsWith("userIdsFor "))
    .map((entry: string) => entry.slice("userIdsFor ".length))
    .sort();
}

/** Each enqueue call's user IDs, sorted within the call: the order of users in a call isn't part of the contract. */
function enqueuedUsers(queue: RecordingUserNotificationQueue): string[][] {
  return queue.calls.map((call: readonly UserId[]) => call.map((userId: UserId) => userId.value).sort());
}

describe("R17.1 FindSubscribersForOpenedSlots ignores changes that don't open a slot", () => {
  it("queries nothing and enqueues nothing for a closing, a spaces-only change and a new closed slot", async () => {
    const { journal, queue, useCase } = await harness([
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#0#11", "highbury-tennis#0#12"] },
    ]);
    const changes: SlotChange[] = [
      // open → closed
      new SlotChange(slot({ startTime: "10:00", isOpen: true }), slot({ startTime: "10:00", isOpen: false })),
      // open → open with fewer spaces: not an opening, so it isn't announced again
      new SlotChange(
        slot({ startTime: "11:00", isOpen: true, spaces: 2 }),
        slot({ startTime: "11:00", isOpen: true, spaces: 1 }),
      ),
      // first write, closed
      new SlotChange(undefined, slot({ startTime: "12:00", isOpen: false })),
    ];

    const result: FindSubscribersResult = await useCase.execute(changes);

    expect(journal).toEqual([]);
    expect(queue.calls).toEqual([]);
    expect(result).toEqual({ slotsOpened: 0, keysQueried: 0, usersQueued: 0 });
  });

  it("queries only the keys of the openings in a mixed batch", async () => {
    const { journal, useCase } = await harness();
    const changes: SlotChange[] = [
      new SlotChange(slot({ startTime: "09:00", isOpen: true }), slot({ startTime: "09:00", isOpen: false })),
      newOpen({ startTime: "10:00" }),
      new SlotChange(undefined, slot({ startTime: "11:00", isOpen: false })),
      reopened({ startTime: "12:00" }),
    ];

    await useCase.execute(changes);

    expect(queriedKeys(journal)).toEqual(["highbury-tennis#0#10", "highbury-tennis#0#12"]);
  });
});

describe("R17.2 / AP-04 FindSubscribersForOpenedSlots queries each distinct court-day-hour key once", () => {
  it("shares one query between a 10:00 and a 10:30 opening on the same court and day", async () => {
    const { journal, useCase } = await harness();

    await useCase.execute([newOpen({ startTime: "10:00" }), newOpen({ startTime: "10:30" })]);

    expect(journal.filter((entry: string) => entry.startsWith("userIdsFor "))).toEqual([
      "userIdsFor highbury-tennis#0#10",
    ]);
  });

  it("queries separately for another hour, another day and another court", async () => {
    const { journal, useCase } = await harness();

    await useCase.execute([
      newOpen({ startTime: "10:00" }),
      newOpen({ startTime: "10:30" }),
      newOpen({ startTime: "11:00" }),
      newOpen({ startTime: "10:00", date: MONDAY }),
      newOpen({ startTime: "10:00", courtId: "tennis-court-outdoor" }),
      // the same slot opening twice in one batch (a reopen after a new write) shares the query too
      reopened({ startTime: "10:00" }),
    ]);

    expect(queriedKeys(journal)).toEqual([
      "highbury-tennis#0#10",
      "highbury-tennis#0#11",
      "highbury-tennis#1#10",
      "tennis-court-outdoor#0#10",
    ]);
  });
});

describe("R17.3 FindSubscribersForOpenedSlots enqueues the distinct users across the batch in one call", () => {
  it("enqueues each subscribed user once, after every query, and leaves out users of keys that didn't open", async () => {
    const { journal, queue, useCase } = await harness([
      // Alice is subscribed to both opened keys, so she must still be enqueued once.
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#1#10"] },
      { userId: BOB, keys: ["highbury-tennis#1#10"] },
      // Carol's key has no opening in the batch.
      { userId: CAROL, keys: ["highbury-tennis#0#11"] },
    ]);

    await useCase.execute([newOpen({ startTime: "10:30" }), newOpen({ startTime: "10:00", date: MONDAY })]);

    expect(enqueuedUsers(queue)).toEqual([[ALICE.value, BOB.value].sort()]);
    // Every query is made before the single enqueue, which needs all of their results.
    expect(journal.slice(0, -1).every((entry: string) => entry.startsWith("userIdsFor "))).toBe(true);
    expect(journal[journal.length - 1]?.startsWith("enqueue users ")).toBe(true);
  });

  it("enqueues UserId values, so users compare by value across keys", async () => {
    // Seeded with distinct UserId instances of the same user per key, so a dedupe by instance would enqueue twice.
    const { queue, useCase } = await harness([
      { userId: UserId.of(ALICE.value), keys: ["highbury-tennis#0#10"] },
      { userId: UserId.of(ALICE.value), keys: ["highbury-tennis#0#11"] },
    ]);

    await useCase.execute([newOpen({ startTime: "10:00" }), newOpen({ startTime: "11:00" })]);

    expect(queue.calls).toHaveLength(1);
    expect(queue.calls[0]).toHaveLength(1);
    expect(queue.calls[0]?.[0]).toBeInstanceOf(UserId);
    expect(queue.calls[0]?.[0]?.equals(ALICE)).toBe(true);
  });
});

describe("R17.4 FindSubscribersForOpenedSlots makes no enqueue call when nobody is queued", () => {
  it("queries the opened keys but doesn't enqueue when no user is subscribed to them", async () => {
    const { journal, queue, useCase } = await harness([{ userId: ALICE, keys: ["highbury-tennis#0#11"] }]);

    await useCase.execute([newOpen({ startTime: "10:00" })]);

    expect(journal).toEqual(["userIdsFor highbury-tennis#0#10"]);
    expect(queue.calls).toEqual([]);
  });

  it("queries nothing and doesn't enqueue for an empty batch", async () => {
    const { journal, queue, useCase } = await harness([{ userId: ALICE, keys: ["highbury-tennis#0#10"] }]);

    const result: FindSubscribersResult = await useCase.execute([]);

    expect(journal).toEqual([]);
    expect(queue.calls).toEqual([]);
    expect(result).toEqual({ slotsOpened: 0, keysQueried: 0, usersQueued: 0 });
  });
});

describe("R17.5 FindSubscribersForOpenedSlots returns the counts", () => {
  it("counts opening changes, distinct keys and distinct users", async () => {
    const { useCase } = await harness([
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#0#11"] },
      { userId: BOB, keys: ["highbury-tennis#0#10"] },
      { userId: CAROL, keys: ["tennis-court-outdoor#0#10"] },
    ]);

    const result: FindSubscribersResult = await useCase.execute([
      newOpen({ startTime: "10:00" }),
      newOpen({ startTime: "10:30" }),
      reopened({ startTime: "11:00" }),
      // not an opening, so not counted
      new SlotChange(slot({ startTime: "12:00", isOpen: true }), slot({ startTime: "12:00", isOpen: false })),
      // an opening whose key nobody is subscribed to: counted as opened and queried, adds no user
      newOpen({ startTime: "10:00", date: MONDAY }),
    ]);

    expect(result).toEqual({ slotsOpened: 4, keysQueried: 3, usersQueued: 2 });
  });

  it("reports zero users queued when the opened keys have no subscribers", async () => {
    const { useCase } = await harness();

    const result: FindSubscribersResult = await useCase.execute([newOpen({ startTime: "10:00" })]);

    expect(result).toEqual({ slotsOpened: 1, keysQueried: 1, usersQueued: 0 });
  });
});

describe("R17.6 FindSubscribersForOpenedSlots rejects with the port's error", () => {
  it("rejects with the repository's error and enqueues nothing", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    // Fails AP-04 for one key only, so the other key's query still succeeds.
    class FailingForOneKey extends InMemorySubscriptionRepository {
      override userIdsFor(key: CourtDayHour): Promise<readonly UserId[]> {
        return key.toString() === "highbury-tennis#0#11" ? Promise.reject(failure) : super.userIdsFor(key);
      }
    }
    const subscriptions: FailingForOneKey = new FailingForOneKey();
    const { queue, useCase } = await harness([{ userId: ALICE, keys: ["highbury-tennis#0#10"] }], { subscriptions });

    await expect(useCase.execute([newOpen({ startTime: "10:00" }), newOpen({ startTime: "11:00" })])).rejects.toBe(
      failure,
    );

    expect(queue.calls).toEqual([]);
  });

  it("rejects with the queue's error", async () => {
    const failure: Error = new Error("SQS unavailable");
    class FailingQueue extends RecordingUserNotificationQueue {
      override enqueue(userIds: readonly UserId[]): Promise<void> {
        return super.enqueue(userIds).then(() => Promise.reject(failure));
      }
    }
    const queue: FailingQueue = new FailingQueue();
    const { useCase } = await harness([{ userId: ALICE, keys: ["highbury-tennis#0#10"] }], { queue });

    await expect(useCase.execute([newOpen({ startTime: "10:00" })])).rejects.toBe(failure);

    expect(enqueuedUsers(queue)).toEqual([[ALICE.value]]);
  });
});
