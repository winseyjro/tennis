// Feature: 03-domain-model, Property 16: Sync leaves exactly the desired rows
// **Validates: Requirements 19.1, 19.2, 19.3**
//
// The preferences stream (S07) runs SyncSubscriptions after every save, and a retry or an earlier partial failure can
// leave the user's CourtSubscription rows anywhere: missing, stale or already right. Whatever the starting rows, one
// run must leave exactly the rows the current preferences ask for (none when paused or deleted), never touch another
// user's rows, and a second run must write nothing. The oracle expands the generator's literal courts and windows into
// `court#day#hour` strings with plain loops, and never reads subscriptionKeys() or reconcile's output.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { SyncSubscriptions, type SyncSubscriptionsResult } from "../../../../src/application/use-cases/SyncSubscriptions";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import { type AppliedSubscription, InMemorySubscriptionRepository } from "../../../fakes/InMemorySubscriptionRepository";
import { uuidArb } from "../../domain/arbitraries";
import {
  type GeneratedPreferences,
  OFF_CATALOGUE_COURT_ID,
  PREFERENCES_COURT_IDS,
  preferencesArb,
} from "../../domain/preferences/arbitraries";

const RUNS = 100;

/** Every court a generated Preferences can list, so stray rows can sit on the user's own courts or on others. */
const ALL_COURTS: readonly string[] = [...PREFERENCES_COURT_IDS, OFF_CATALOGUE_COURT_ID];

/** The oracle's keys for the current preferences: courts × every hour of every window, or none when inactive. */
function desiredStrings(generated: GeneratedPreferences | null): Set<string> {
  const keys: Set<string> = new Set<string>();
  if (generated === null || !generated.active) {
    return keys;
  }
  for (const court of generated.courts) {
    for (const window of generated.windows) {
      for (let hour: number = window.hourStart; hour < window.hourEnd; hour += 1) {
        keys.add(`${court}#${window.day}#${hour}`);
      }
    }
  }
  return keys;
}

/** Any key on the court pool: rows that no current preferences would ask for, or ones they happen to share. */
const strayKeyArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...ALL_COURTS), fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 23 }))
  .map(([court, day, hour]: [string, number, number]): string => `${court}#${day}#${hour}`);

/**
 * Starting rows for one user: part of the desired set plus stray keys. Taking a subset of the desired keys makes
 * "nothing to change", "a few rows missing" and "a few stale rows" all common, which independent keys almost never
 * give, because a Preferences usually covers dozens of keys.
 */
function startingRowsArb(desired: ReadonlySet<string>): fc.Arbitrary<string[]> {
  return fc
    .tuple(
      fc.oneof(
        { arbitrary: fc.constant([...desired]), weight: 1 },
        { arbitrary: fc.subarray([...desired]), weight: 3 },
      ),
      fc.oneof(
        { arbitrary: fc.constant<string[]>([]), weight: 1 },
        { arbitrary: fc.array(strayKeyArb, { maxLength: 6 }), weight: 2 },
      ),
    )
    .map(([kept, stray]: [readonly string[], string[]]): string[] => [...kept, ...stray]);
}

interface Case {
  readonly users: readonly [string, string, string];
  /** The current preferences (active or paused) re-owned by users[0], or null for a REMOVE. */
  readonly current: GeneratedPreferences | null;
  /** Starting rows for each of the three users, as key strings (repeats allowed; the store is a set). */
  readonly rows: readonly [string[], string[], string[]];
}

const caseArb: fc.Arbitrary<Case> = fc
  .record({
    users: fc.uniqueArray(uuidArb, { minLength: 3, maxLength: 3 }),
    current: fc.option(preferencesArb(), { nil: null, freq: 4 }),
  })
  .chain(({ users, current }: { users: string[]; current: GeneratedPreferences | null }) => {
    // Every user's stray rows are steered at the same keys, so other users share keys with the synced user and a
    // remove that ignored the user ID would show up. A paused user's literals still give the active key set here,
    // so a paused user's starting rows are realistic leftovers from before the pause.
    const steer: Set<string> = desiredStrings(current === null ? null : { ...current, active: true });
    return fc
      .tuple(startingRowsArb(steer), startingRowsArb(steer), startingRowsArb(steer))
      .map(
        (rows: [string[], string[], string[]]): Case => ({
          users: [users[0] ?? "", users[1] ?? "", users[2] ?? ""],
          current,
          rows,
        }),
      );
  });

/** The generated preferences re-owned by `userId`. restore, as S04's mapper rebuilds what the stream carries (D6). */
function ownedBy(userId: UserId, generated: GeneratedPreferences): Preferences {
  const p: Preferences = generated.preferences;
  return Preferences.restore({
    userId,
    email: p.email,
    name: p.name,
    courts: p.courts,
    windows: p.windows,
    active: p.active,
  });
}

/** Fresh CourtDayHour instances from strings, so the repository and use case must compare keys by value. */
function keys(strings: readonly string[]): CourtDayHour[] {
  return strings.map((s: string): CourtDayHour => {
    const [court, day, hour] = s.split("#");
    return CourtDayHour.of(CourtId.of(court ?? ""), Number(day), Number(hour));
  });
}

async function storedStrings(repository: InMemorySubscriptionRepository, user: string): Promise<string[]> {
  const stored: readonly CourtDayHour[] = await repository.keysFor(UserId.of(user));
  return stored.map((key: CourtDayHour) => key.toString()).sort();
}

function sortedSet(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

describe("R19.1, R19.2, R19.3 Property 16: sync leaves exactly the desired rows", () => {
  it("leaves the user's rows equal to the current keys, keeps other users' rows, and a rerun writes nothing", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async ({ users, current, rows }: Case) => {
        const repository: InMemorySubscriptionRepository = new InMemorySubscriptionRepository();
        for (const [index, user] of users.entries()) {
          await repository.apply(UserId.of(user), keys(rows[index] ?? []), []);
        }
        const seeded: number = repository.applies.length;

        const target: UserId = UserId.of(users[0]);
        const preferences: Preferences | null = current === null ? null : ownedBy(target, current);
        const desired: Set<string> = desiredStrings(current);
        const before: Set<string> = new Set<string>(rows[0]);
        const sync: SyncSubscriptions = new SyncSubscriptions(repository);

        const first: SyncSubscriptionsResult = await sync.execute(target, preferences);

        // R19.1 / R19.3: exactly the desired rows remain, none for paused or deleted preferences.
        expect(await storedStrings(repository, users[0])).toEqual(sortedSet(desired));
        // Other users' rows are untouched, including rows on the same keys.
        expect(await storedStrings(repository, users[1])).toEqual(sortedSet(rows[1]));
        expect(await storedStrings(repository, users[2])).toEqual(sortedSet(rows[2]));
        // R19.2: one apply exactly when the starting rows differ from the desired set, for this user only.
        const differs: boolean =
          before.size !== desired.size || [...desired].some((key: string) => !before.has(key));
        const firstApplies: AppliedSubscription[] = repository.applies.slice(seeded);
        expect(firstApplies.length).toBe(differs ? 1 : 0);
        for (const applied of firstApplies) {
          expect(applied.userId.value).toBe(users[0]);
        }
        expect(first).toEqual({
          userId: users[0],
          added: [...desired].filter((key: string) => !before.has(key)).length,
          removed: [...before].filter((key: string) => !desired.has(key)).length,
        });

        // R19.2: a second run with the same input finds nothing to change and makes no apply call.
        const afterFirst: number = repository.applies.length;
        const second: SyncSubscriptionsResult = await sync.execute(target, preferences);
        expect(repository.applies.length).toBe(afterFirst);
        expect(second).toEqual({ userId: users[0], added: 0, removed: 0 });
        expect(await storedStrings(repository, users[0])).toEqual(sortedSet(desired));
      }),
      { numRuns: RUNS },
    );
  });
});
