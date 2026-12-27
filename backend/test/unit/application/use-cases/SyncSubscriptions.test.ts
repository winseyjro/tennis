import {
  SyncSubscriptions,
  type SyncSubscriptionsResult,
} from "../../../../src/application/use-cases/SyncSubscriptions";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { type SubscriptionChanges, SubscriptionPlan } from "../../../../src/domain/preferences/SubscriptionPlan";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { UserId } from "../../../../src/domain/shared/UserId";
import { type AppliedSubscription, InMemorySubscriptionRepository } from "../../../fakes/InMemorySubscriptionRepository";

const ALICE: UserId = UserId.of("11111111-1111-4111-8111-111111111111");
const BOB: UserId = UserId.of("22222222-2222-4222-8222-222222222222");

// Built with restore, as S07's decoder will rebuild them from the stream's NewImage: the sync never checks the
// catalogue or the caps (D6), so neither is needed here.
function preferences(
  userId: UserId,
  courts: readonly string[],
  windows: readonly DayTimeWindowProps[],
  active: boolean = true,
): Preferences {
  return Preferences.restore({
    userId,
    email: "player@example.com",
    name: "Alex",
    courts: courts.map((id: string) => CourtId.of(id)),
    windows: windows.map((props: DayTimeWindowProps) => DayTimeWindow.of(props)),
    active,
  });
}

interface Harness {
  readonly journal: string[];
  readonly subscriptions: InMemorySubscriptionRepository;
  readonly useCase: SyncSubscriptions;
}

interface SeedRows {
  readonly userId: UserId;
  readonly keys: readonly string[];
}

// Rows are seeded through apply, then the journal and the applies record are cleared, so each case sees only the
// use case's own calls.
async function harness(
  rows: readonly SeedRows[] = [],
  options: { subscriptions?: InMemorySubscriptionRepository; plan?: SubscriptionPlan } = {},
): Promise<Harness> {
  const journal: string[] = [];
  const subscriptions: InMemorySubscriptionRepository =
    options.subscriptions ?? new InMemorySubscriptionRepository({ journal });
  for (const row of rows) {
    await subscriptions.apply(row.userId, keys(row.keys), []);
  }
  journal.splice(0);
  subscriptions.applies.splice(0);
  return { journal, subscriptions, useCase: new SyncSubscriptions(subscriptions, options.plan) };
}

function keys(values: readonly string[]): CourtDayHour[] {
  return values.map((value: string) => CourtDayHour.parse(value));
}

function strings(values: readonly CourtDayHour[]): string[] {
  return values.map((key: CourtDayHour) => key.toString());
}

/** The applied lists as strings, in the order the use case passed them. */
function appliedLists(
  subscriptions: InMemorySubscriptionRepository,
): { userId: string; add: string[]; remove: string[] }[] {
  return subscriptions.applies.map((applied: AppliedSubscription) => ({
    userId: applied.userId.value,
    add: strings(applied.add),
    remove: strings(applied.remove),
  }));
}

/** A user's stored keys, sorted, since keysFor returns them in any order. */
async function storedKeys(subscriptions: InMemorySubscriptionRepository, userId: UserId): Promise<string[]> {
  return strings(await subscriptions.keysFor(userId)).sort();
}

describe("R19.1 / AP-12, AP-13 SyncSubscriptions applies the reconciled add and remove lists", () => {
  it("creates a new user's rows: reads their keys, then adds every subscription key", async () => {
    const { journal, subscriptions, useCase } = await harness();
    const current: Preferences = preferences(
      ALICE,
      ["highbury-tennis", "tennis-court-outdoor"],
      [{ day: 0, hourStart: 10, hourEnd: 12 }],
    );

    const result: SyncSubscriptionsResult = await useCase.execute(ALICE, current);

    expect(journal).toEqual([`keysFor ${ALICE.value}`, `apply ${ALICE.value}`]);
    expect(appliedLists(subscriptions)).toEqual([
      {
        userId: ALICE.value,
        add: [
          "highbury-tennis#0#10",
          "highbury-tennis#0#11",
          "tennis-court-outdoor#0#10",
          "tennis-court-outdoor#0#11",
        ],
        remove: [],
      },
    ]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual(strings(current.subscriptionKeys()));
    expect(result).toEqual({ userId: ALICE.value, added: 4, removed: 0 });
  });

  it("changes a user's rows: adds the new keys, removes the dropped ones and leaves the shared ones", async () => {
    const { subscriptions, useCase } = await harness([
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#0#11"] },
      // Bob holds a key Alice drops, so a sync that read every user's rows would remove or keep the wrong ones.
      { userId: BOB, keys: ["highbury-tennis#0#10", "highbury-tennis#6#9"] },
    ]);
    const current: Preferences = preferences(ALICE, ["highbury-tennis"], [{ day: 0, hourStart: 11, hourEnd: 13 }]);

    const result: SyncSubscriptionsResult = await useCase.execute(ALICE, current);

    expect(appliedLists(subscriptions)).toEqual([
      { userId: ALICE.value, add: ["highbury-tennis#0#12"], remove: ["highbury-tennis#0#10"] },
    ]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual(["highbury-tennis#0#11", "highbury-tennis#0#12"]);
    expect(await storedKeys(subscriptions, BOB)).toEqual(["highbury-tennis#0#10", "highbury-tennis#6#9"]);
    expect(result).toEqual({ userId: ALICE.value, added: 1, removed: 1 });
  });

  it("repairs rows left by an earlier failed sync: removes a stray key and adds a missing one", async () => {
    // As if an earlier apply had partly failed: one desired key missing, one stale key still there.
    const { subscriptions, useCase } = await harness([
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#3#18"] },
    ]);
    const current: Preferences = preferences(ALICE, ["highbury-tennis"], [{ day: 0, hourStart: 10, hourEnd: 12 }]);

    await useCase.execute(ALICE, current);

    expect(appliedLists(subscriptions)).toEqual([
      { userId: ALICE.value, add: ["highbury-tennis#0#11"], remove: ["highbury-tennis#3#18"] },
    ]);
  });

  it("reconciles the preferences' subscription keys against the user's stored keys with the injected plan (D18)", async () => {
    // Records its arguments and delegates, so the case checks what the use case passes without changing the result.
    class RecordingPlan extends SubscriptionPlan {
      readonly calls: { desired: string[]; actual: string[] }[] = [];
      override reconcile(desired: readonly CourtDayHour[], actual: readonly CourtDayHour[]): SubscriptionChanges {
        this.calls.push({ desired: strings(desired), actual: strings(actual).sort() });
        return super.reconcile(desired, actual);
      }
    }
    const plan: RecordingPlan = new RecordingPlan();
    const { subscriptions, useCase } = await harness(
      [
        { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#5#20"] },
        { userId: BOB, keys: ["highbury-tennis#6#9"] },
      ],
      { plan },
    );
    const current: Preferences = preferences(
      ALICE,
      ["highbury-tennis"],
      [
        { day: 0, hourStart: 10, hourEnd: 11 },
        { day: 6, hourStart: 9, hourEnd: 10 },
      ],
    );

    await useCase.execute(ALICE, current);

    expect(plan.calls).toEqual([
      {
        desired: strings(current.subscriptionKeys()),
        actual: ["highbury-tennis#0#10", "highbury-tennis#5#20"],
      },
    ]);
    expect(appliedLists(subscriptions)).toEqual([
      { userId: ALICE.value, add: ["highbury-tennis#6#9"], remove: ["highbury-tennis#5#20"] },
    ]);
  });
});

describe("R19.2 SyncSubscriptions makes no apply call when nothing changes", () => {
  it("only reads the keys when the stored rows already match the preferences", async () => {
    const { journal, subscriptions, useCase } = await harness([
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#0#11"] },
    ]);
    const current: Preferences = preferences(ALICE, ["highbury-tennis"], [{ day: 0, hourStart: 10, hourEnd: 12 }]);

    const result: SyncSubscriptionsResult = await useCase.execute(ALICE, current);

    expect(journal).toEqual([`keysFor ${ALICE.value}`]);
    expect(subscriptions.applies).toEqual([]);
    expect(result).toEqual({ userId: ALICE.value, added: 0, removed: 0 });
  });

  it("makes no apply call on a second run, so a retried sync is a no-op", async () => {
    const { journal, subscriptions, useCase } = await harness([{ userId: ALICE, keys: ["highbury-tennis#2#7"] }]);
    const current: Preferences = preferences(ALICE, ["highbury-tennis"], [{ day: 0, hourStart: 10, hourEnd: 12 }]);
    await useCase.execute(ALICE, current);
    journal.splice(0);

    const second: SyncSubscriptionsResult = await useCase.execute(ALICE, current);

    expect(journal).toEqual([`keysFor ${ALICE.value}`]);
    expect(subscriptions.applies).toHaveLength(1);
    expect(second).toEqual({ userId: ALICE.value, added: 0, removed: 0 });
  });
});

describe("R19.3 SyncSubscriptions removes every row for paused or deleted preferences", () => {
  const ROWS: readonly string[] = ["highbury-tennis#0#10", "highbury-tennis#0#11", "tennis-court-outdoor#4#18"];

  it("removes every row when the preferences are paused", async () => {
    const { subscriptions, useCase } = await harness([
      { userId: ALICE, keys: ROWS },
      { userId: BOB, keys: ["highbury-tennis#0#10"] },
    ]);
    const paused: Preferences = preferences(
      ALICE,
      ["highbury-tennis"],
      [{ day: 0, hourStart: 10, hourEnd: 12 }],
    ).pause();

    const result: SyncSubscriptionsResult = await useCase.execute(ALICE, paused);

    expect(appliedLists(subscriptions)).toEqual([{ userId: ALICE.value, add: [], remove: [...ROWS] }]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([]);
    expect(await storedKeys(subscriptions, BOB)).toEqual(["highbury-tennis#0#10"]);
    expect(result).toEqual({ userId: ALICE.value, added: 0, removed: 3 });
  });

  it("removes every row when the preferences were deleted (null, a stream REMOVE)", async () => {
    const { subscriptions, useCase } = await harness([{ userId: ALICE, keys: ROWS }]);

    const result: SyncSubscriptionsResult = await useCase.execute(ALICE, null);

    expect(appliedLists(subscriptions)).toEqual([{ userId: ALICE.value, add: [], remove: [...ROWS] }]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual([]);
    expect(result).toEqual({ userId: ALICE.value, added: 0, removed: 3 });
  });

  it("makes no apply call for null preferences when the user has no rows", async () => {
    const { journal, subscriptions, useCase } = await harness([{ userId: BOB, keys: ["highbury-tennis#0#10"] }]);

    const result: SyncSubscriptionsResult = await useCase.execute(ALICE, null);

    expect(journal).toEqual([`keysFor ${ALICE.value}`]);
    expect(subscriptions.applies).toEqual([]);
    expect(result).toEqual({ userId: ALICE.value, added: 0, removed: 0 });
  });
});

describe("R19.4 SyncSubscriptions rejects preferences for another user before any repository call", () => {
  it("rejects active preferences whose userId isn't the given user, with nothing read or written", async () => {
    const { journal, subscriptions, useCase } = await harness([{ userId: ALICE, keys: ["highbury-tennis#0#10"] }]);
    const bobs: Preferences = preferences(BOB, ["highbury-tennis"], [{ day: 1, hourStart: 8, hourEnd: 9 }]);

    await expect(useCase.execute(ALICE, bobs)).rejects.toThrow(ValidationError);

    expect(journal).toEqual([]);
    expect(subscriptions.applies).toEqual([]);
    expect(await storedKeys(subscriptions, ALICE)).toEqual(["highbury-tennis#0#10"]);
  });

  it("rejects paused preferences for another user too, rather than removing the given user's rows", async () => {
    const { journal, useCase } = await harness([{ userId: ALICE, keys: ["highbury-tennis#0#10"] }]);
    const bobsPaused: Preferences = preferences(
      BOB,
      ["highbury-tennis"],
      [{ day: 1, hourStart: 8, hourEnd: 9 }],
    ).pause();

    await expect(useCase.execute(ALICE, bobsPaused)).rejects.toThrow(ValidationError);

    expect(journal).toEqual([]);
  });

  it("compares user IDs by value, so a different UserId instance of the same user is accepted", async () => {
    const { subscriptions, useCase } = await harness();
    const current: Preferences = preferences(
      UserId.of(ALICE.value),
      ["highbury-tennis"],
      [{ day: 0, hourStart: 10, hourEnd: 11 }],
    );

    await useCase.execute(ALICE, current);

    expect(appliedLists(subscriptions)).toEqual([
      { userId: ALICE.value, add: ["highbury-tennis#0#10"], remove: [] },
    ]);
  });
});

describe("R19.5 SyncSubscriptions returns the user ID and the applied list lengths", () => {
  it("returns the user ID as a string, with added and removed equal to the applied lists' lengths", async () => {
    const { subscriptions, useCase } = await harness([
      { userId: ALICE, keys: ["highbury-tennis#0#10", "highbury-tennis#1#10", "highbury-tennis#2#10"] },
    ]);
    const current: Preferences = preferences(ALICE, ["highbury-tennis"], [{ day: 0, hourStart: 10, hourEnd: 13 }]);

    const result: SyncSubscriptionsResult = await useCase.execute(ALICE, current);

    const applied: AppliedSubscription | undefined = subscriptions.applies[0];
    expect(result).toEqual({ userId: ALICE.value, added: applied?.add.length, removed: applied?.remove.length });
    expect(result).toEqual({ userId: ALICE.value, added: 2, removed: 2 });
  });
});

describe("R19.6 SyncSubscriptions rejects with the repository's error", () => {
  const current: Preferences = preferences(ALICE, ["highbury-tennis"], [{ day: 0, hourStart: 10, hourEnd: 11 }]);

  it("rejects with the keysFor error and applies nothing", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    class FailingKeysFor extends InMemorySubscriptionRepository {
      override keysFor(): Promise<readonly CourtDayHour[]> {
        return Promise.reject(failure);
      }
    }
    const subscriptions: FailingKeysFor = new FailingKeysFor();
    const { useCase } = await harness([], { subscriptions });

    await expect(useCase.execute(ALICE, current)).rejects.toBe(failure);

    expect(subscriptions.applies).toEqual([]);
  });

  it("rejects with the apply error", async () => {
    const failure: Error = new Error("BatchWriteItem failed");
    class FailingApply extends InMemorySubscriptionRepository {
      override apply(): Promise<void> {
        return Promise.reject(failure);
      }
    }
    const { useCase } = await harness([], { subscriptions: new FailingApply() });

    await expect(useCase.execute(ALICE, current)).rejects.toBe(failure);
  });
});
