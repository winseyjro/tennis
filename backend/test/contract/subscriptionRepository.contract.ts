// The SubscriptionRepository contract (S03 D21): one set of cases that every implementation must pass, so the
// in-memory fake used by the FindSubscribersForOpenedSlots and SyncSubscriptions tests behaves like S04's DynamoDB
// repository over CourtSubscription (DATA_MODEL.md §3.2: PK courtDayHour, SK userId, GSI SubscriptionsByUser).
// Not a test file itself: inMemorySubscriptionRepository.test.ts runs it against the fake, and S04 runs it against
// DynamoDB Local. The example cases are followed by Property 11, a model-based fast-check property whose run count
// each implementation chooses (as S02's slot contract does).
//
// The port is a set of (key, user) pairs read from both sides: by key for the stream handler (AP-04) and by user
// for the sync (AP-12), and written per user with add and remove lists (AP-13).
//
// Feature: 03-domain-model, Property 11: The subscription repository is a set of (key, user) pairs
// **Validates: Requirements 14.1, 14.2, 14.3, 14.4, 14.6**
import { randomUUID } from "node:crypto";
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";
import type { SubscriptionRepository } from "../../src/application/ports/SubscriptionRepository";
import { CourtId } from "../../src/domain/courts/CourtId";
import { CourtDayHour } from "../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../src/domain/shared/errors";
import { UserId } from "../../src/domain/shared/UserId";

/** Builds the repository under test. Called before each case; may return the same backing store every time. */
export type SubscriptionRepositoryFactory = () => SubscriptionRepository | Promise<SubscriptionRepository>;

// An implementation may keep one table across cases and runs (S02 D17), so every case works on court IDs and user
// IDs that no other case or earlier run uses: a key is fresh because its court is, and a user because the UUID is.
// The run suffix guards against a table reused across runs.
const RUN: string = Date.now().toString(36);
let courtCounter: number = 0;
function freshCourt(): string {
  courtCounter += 1;
  return `subscription-${RUN}-${courtCounter}`;
}
function freshUser(): UserId {
  // randomUUID gives lowercase hex, the only spelling UserId accepts.
  return UserId.of(randomUUID());
}

// A new CourtDayHour instance on every call, so the cases only pass if the repository compares keys by value.
function key(court: string, day: number, hour: number): CourtDayHour {
  return CourtDayHour.of(CourtId.of(court), day, hour);
}

// AP-04 and AP-12 return rows in any order, so compare sorted strings; code-unit order keeps it locale-free. Repeats
// are kept, so "each once" is checked by the comparison itself.
function keyStrings(keys: readonly CourtDayHour[]): string[] {
  return keys.map((k: CourtDayHour) => k.toString()).sort();
}
function userStrings(users: readonly UserId[]): string[] {
  return users.map((u: UserId) => u.toString()).sort();
}

export interface SubscriptionRepositoryContractOptions {
  /** fast-check runs for the model-based property: 100 by default, fewer (at least 25) on DynamoDB Local. */
  readonly propertyRuns?: number;
}

export function subscriptionRepositoryContract(
  implementation: string,
  create: SubscriptionRepositoryFactory,
  options: SubscriptionRepositoryContractOptions = {},
): void {
  describe(`${implementation} satisfies the SubscriptionRepository contract`, () => {
    let repository: SubscriptionRepository;
    let court: string;

    beforeEach(async () => {
      repository = await create();
      court = freshCourt();
    });

    async function usersOf(k: CourtDayHour): Promise<string[]> {
      return userStrings(await repository.userIdsFor(k));
    }
    async function keysOf(user: UserId): Promise<string[]> {
      return keyStrings(await repository.keysFor(user));
    }

    describe("R14.1 / AP-04 userIdsFor", () => {
      it("returns nothing for a key with no rows", async () => {
        expect(await repository.userIdsFor(key(court, 0, 10))).toEqual([]);
      });

      it("returns every user with a row for the key, each once, as UserIds", async () => {
        const alice: UserId = freshUser();
        const bob: UserId = freshUser();
        await repository.apply(alice, [key(court, 0, 10)], []);
        await repository.apply(bob, [key(court, 0, 10), key(court, 6, 9)], []);
        const users: readonly UserId[] = await repository.userIdsFor(key(court, 0, 10));
        expect(users.every((u: UserId) => u instanceof UserId)).toBe(true);
        expect(userStrings(users)).toEqual(userStrings([alice, bob]));
      });

      it("returns no user of a neighbouring key", async () => {
        // Neighbours a prefix or range read would pick up instead of the exact partition: "#0#1" is a prefix of
        // "#0#10", and "<court>-x" sorts right after "<court>"; the other day and hour differ in one part only.
        const wanted: UserId = freshUser();
        const neighbour: UserId = freshUser();
        await repository.apply(wanted, [key(court, 0, 10)], []);
        await repository.apply(
          neighbour,
          [key(court, 0, 1), key(court, 0, 11), key(court, 1, 10), key(`${court}-x`, 0, 10)],
          [],
        );
        expect(await usersOf(key(court, 0, 10))).toEqual([wanted.toString()]);
        expect(await usersOf(key(court, 0, 1))).toEqual([neighbour.toString()]);
      });
    });

    describe("R14.2 / AP-12 keysFor", () => {
      it("returns nothing for a user with no rows", async () => {
        expect(await repository.keysFor(freshUser())).toEqual([]);
      });

      it("returns every key the user has a row for, each once, as CourtDayHours", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 0, 9), key(court, 0, 10), key(court, 6, 23)], []);
        const keys: readonly CourtDayHour[] = await repository.keysFor(user);
        expect(keys.every((k: CourtDayHour) => k instanceof CourtDayHour)).toBe(true);
        expect(keyStrings(keys)).toEqual([`${court}#0#10`, `${court}#0#9`, `${court}#6#23`]);
      });

      it("returns no key of another user", async () => {
        const user: UserId = freshUser();
        const other: UserId = freshUser();
        await repository.apply(user, [key(court, 0, 10)], []);
        await repository.apply(other, [key(court, 0, 10), key(court, 3, 12)], []);
        expect(await keysOf(user)).toEqual([`${court}#0#10`]);
      });
    });

    describe("R14.3 / AP-13 apply", () => {
      it("adds rows that both lookups then agree on", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 2, 7), key(court, 2, 8)], []);
        expect(await keysOf(user)).toEqual([`${court}#2#7`, `${court}#2#8`]);
        expect(await usersOf(key(court, 2, 7))).toEqual([user.toString()]);
        expect(await usersOf(key(court, 2, 8))).toEqual([user.toString()]);
      });

      it("removes rows from both lookups", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 2, 7), key(court, 2, 8)], []);
        await repository.apply(user, [], [key(court, 2, 7)]);
        expect(await keysOf(user)).toEqual([`${court}#2#8`]);
        expect(await repository.userIdsFor(key(court, 2, 7))).toEqual([]);
      });

      it("adds and removes in one call", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 4, 18)], []);
        await repository.apply(user, [key(court, 4, 19), key(court, 5, 18)], [key(court, 4, 18)]);
        expect(await keysOf(user)).toEqual([`${court}#4#19`, `${court}#5#18`]);
        expect(await repository.userIdsFor(key(court, 4, 18))).toEqual([]);
      });

      it("changes nothing when the same lists are applied again", async () => {
        // The sync is retried after partial failures (DATA_MODEL.md AP-13), so a re-run must be a no-op.
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 1, 6), key(court, 1, 7)], []);
        await repository.apply(user, [key(court, 1, 8)], [key(court, 1, 6)]);
        await repository.apply(user, [key(court, 1, 8)], [key(court, 1, 6)]);
        expect(await keysOf(user)).toEqual([`${court}#1#7`, `${court}#1#8`]);
        expect(await usersOf(key(court, 1, 8))).toEqual([user.toString()]);
        expect(await repository.userIdsFor(key(court, 1, 6))).toEqual([]);
      });

      it("keeps one row when a key the user already has is added", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 0, 12)], []);
        await repository.apply(user, [key(court, 0, 12)], []);
        expect(await keysOf(user)).toEqual([`${court}#0#12`]);
        expect(await usersOf(key(court, 0, 12))).toEqual([user.toString()]);
      });

      it("changes nothing when a key the user has no row for is removed", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 0, 12)], []);
        await repository.apply(user, [], [key(court, 0, 13), key(`${court}-x`, 0, 12)]);
        expect(await keysOf(user)).toEqual([`${court}#0#12`]);
      });

      it("accepts empty add and remove lists and changes nothing", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [], []);
        expect(await repository.keysFor(user)).toEqual([]);
        await repository.apply(user, [key(court, 3, 20)], []);
        await repository.apply(user, [], []);
        expect(await keysOf(user)).toEqual([`${court}#3#20`]);
      });
    });

    describe("R14.4 / AP-13 apply leaves other users' rows unchanged", () => {
      it("keeps another user's rows on the same keys and on other keys", async () => {
        const user: UserId = freshUser();
        const other: UserId = freshUser();
        await repository.apply(other, [key(court, 0, 10), key(court, 0, 11), key(court, 6, 9)], []);
        await repository.apply(user, [key(court, 0, 11)], []);
        // The user adds a key the other user has, and removes keys only the other user has a row for.
        await repository.apply(user, [key(court, 0, 10)], [key(court, 0, 11), key(court, 6, 9)]);
        expect(await keysOf(other)).toEqual([`${court}#0#10`, `${court}#0#11`, `${court}#6#9`]);
        expect(await keysOf(user)).toEqual([`${court}#0#10`]);
        expect(await usersOf(key(court, 0, 10))).toEqual(userStrings([user, other]));
        expect(await usersOf(key(court, 0, 11))).toEqual([other.toString()]);
        expect(await usersOf(key(court, 6, 9))).toEqual([other.toString()]);
      });
    });

    describe("R14.5 / AP-13 a key in both add and remove", () => {
      it("rejects with a ValidationError and changes nothing", async () => {
        const user: UserId = freshUser();
        await repository.apply(user, [key(court, 2, 10)], []);
        // The repeated key is two separate instances, so the check has to compare by value. The call also holds a
        // valid add and a valid remove, which must not be applied either.
        await expect(
          repository.apply(user, [key(court, 2, 11), key(court, 2, 12)], [key(court, 2, 12), key(court, 2, 10)]),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(await keysOf(user)).toEqual([`${court}#2#10`]);
        expect(await repository.userIdsFor(key(court, 2, 11))).toEqual([]);
        expect(await repository.userIdsFor(key(court, 2, 12))).toEqual([]);
      });
    });

    subscriptionRepositorySetProperty(create, options.propertyRuns ?? 100);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Property 11: the subscription repository is a set of (key, user) pairs.

// Each run uses 2 courts × 2 days × 2 hours = 8 keys and 3 users, so applies often touch the same rows and the same
// keys from several users. The pool holds the neighbours an exact-partition read must keep apart: hour 1 is a string
// prefix of hour 10 ("#0#1" / "#0#10"), the second court extends the first's ID ("<court>-x" sorts right after
// "<court>"), and the days and hours differ in one part only.
const POOL_DAYS: readonly number[] = [0, 1];
const POOL_HOURS: readonly number[] = [1, 10];
const KEY_COUNT: number = 2 * POOL_DAYS.length * POOL_HOURS.length;
const USER_COUNT: number = 3;

/** What an apply does to each pool key: nothing, add it, or remove it. One choice per key, so the add and remove
 *  lists never repeat a key or share one. Overlap is R14.5's example case; repeats inside one list are left out
 *  because reconcile never produces them and S04's BatchWriteItem rejects duplicate keys in one batch. */
type KeyChoice = "none" | "add" | "remove";

interface ApplyOp {
  readonly kind: "apply";
  readonly user: number;
  readonly choices: readonly KeyChoice[]; // indexed by pool key
  readonly order: readonly number[]; // a permutation of the pool keys: the order the lists are built in
  readonly repeat: boolean; // apply the same lists a second time straight away (R14.3 idempotence)
}
interface UsersForOp {
  readonly kind: "userIdsFor";
  readonly key: number;
}
interface KeysForOp {
  readonly kind: "keysFor";
  readonly user: number;
}
type SubscriptionOp = ApplyOp | UsersForOp | KeysForOp;

const ALL_KEY_INDICES: readonly number[] = Array.from({ length: KEY_COUNT }, (_: unknown, i: number) => i);
const userIndexArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: USER_COUNT - 1 });
const keyIndexArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: KEY_COUNT - 1 });

const subscriptionOpArb: fc.Arbitrary<SubscriptionOp> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("apply" as const),
      user: userIndexArb,
      // "none" weighted up so most applies touch a few keys rather than the whole pool.
      choices: fc.array(fc.constantFrom<KeyChoice>("none", "none", "add", "remove"), {
        minLength: KEY_COUNT,
        maxLength: KEY_COUNT,
      }),
      order: fc.shuffledSubarray([...ALL_KEY_INDICES], { minLength: KEY_COUNT, maxLength: KEY_COUNT }),
      repeat: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("userIdsFor" as const), key: keyIndexArb }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("keysFor" as const), user: userIndexArb }) },
);

function subscriptionRepositorySetProperty(create: SubscriptionRepositoryFactory, numRuns: number): void {
  describe("R14.1, R14.2, R14.3, R14.4, R14.6 Property 11: is a set of (key, user) pairs", () => {
    it(
      "answers userIdsFor and keysFor from the applied pairs, each once, and never changes another user's rows",
      async () => {
        await fc.assert(
          fc.asyncProperty(fc.array(subscriptionOpArb, { minLength: 1, maxLength: 20 }), async (ops) => {
            const repository: SubscriptionRepository = await create();
            // Fresh courts and users per run (and per shrink replay), so a shared DynamoDB table holds nothing from
            // earlier runs or cases.
            const base: string = freshCourt();
            const keyStringsPool: string[] = [];
            for (const court of [base, `${base}-x`]) {
              for (const day of POOL_DAYS) {
                for (const hour of POOL_HOURS) {
                  // Plain literal, so the oracle doesn't depend on CourtDayHour.toString.
                  keyStringsPool.push(`${court}#${day}#${hour}`);
                }
              }
            }
            const userPool: readonly string[] = Array.from({ length: USER_COUNT }, () => freshUser().toString());
            // A new CourtDayHour and UserId on every use, so the repository must compare by value.
            const keyAt = (i: number): CourtDayHour => CourtDayHour.parse(keyStringsPool[i] as string);
            const userAt = (i: number): UserId => UserId.of(userPool[i] as string);

            // The oracle: a Set of "<key>|<user>" pairs. "|" appears in neither part, so a pair has one spelling.
            const model: Set<string> = new Set<string>();
            const expectedUsers = (k: number): string[] =>
              userPool.filter((u: string) => model.has(`${keyStringsPool[k]}|${u}`)).sort();
            const expectedKeys = (u: number): string[] =>
              keyStringsPool.filter((k: string) => model.has(`${k}|${userPool[u]}`)).sort();
            // Sorted, repeats kept, so a repeated row fails the comparison (each once).
            const actualUsers = async (k: number): Promise<string[]> =>
              userStrings(await repository.userIdsFor(keyAt(k)));
            const actualKeys = async (u: number): Promise<string[]> => keyStrings(await repository.keysFor(userAt(u)));

            for (const op of ops) {
              if (op.kind === "apply") {
                const add: CourtDayHour[] = [];
                const remove: CourtDayHour[] = [];
                const added: string[] = [];
                const removed: string[] = [];
                for (const i of op.order) {
                  if (op.choices[i] === "add") {
                    add.push(keyAt(i));
                    added.push(keyStringsPool[i] as string);
                  } else if (op.choices[i] === "remove") {
                    remove.push(keyAt(i));
                    removed.push(keyStringsPool[i] as string);
                  }
                }
                const user: string = userPool[op.user] as string;
                await repository.apply(userAt(op.user), add, remove);
                if (op.repeat) {
                  await repository.apply(userAt(op.user), add, remove);
                }
                for (const k of added) model.add(`${k}|${user}`);
                for (const k of removed) model.delete(`${k}|${user}`);
                // R14.3: the user now holds every added key and none of the removed ones, also after a repeat.
                expect(await actualKeys(op.user)).toEqual(expectedKeys(op.user));
                // R14.4: every other user's rows are what the model held before this call (the model only changed
                // for `user`).
                for (let other: number = 0; other < USER_COUNT; other += 1) {
                  if (other !== op.user) {
                    expect(await actualKeys(other)).toEqual(expectedKeys(other));
                  }
                }
              } else if (op.kind === "userIdsFor") {
                expect(await actualUsers(op.key)).toEqual(expectedUsers(op.key));
              } else {
                expect(await actualKeys(op.user)).toEqual(expectedKeys(op.user));
              }
            }
            // After the whole sequence, both sides of every pair, including keys and users never touched.
            for (let k: number = 0; k < KEY_COUNT; k += 1) {
              expect(await actualUsers(k)).toEqual(expectedUsers(k));
            }
            for (let u: number = 0; u < USER_COUNT; u += 1) {
              expect(await actualKeys(u)).toEqual(expectedKeys(u));
            }
          }),
          { numRuns },
        );
      },
      // DynamoDB Local serves each run's requests in milliseconds, but a cold container can be slower.
      120_000,
    );
  });
}
