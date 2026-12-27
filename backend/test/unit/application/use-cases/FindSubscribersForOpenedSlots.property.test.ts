// Feature: 03-domain-model, Property 14: Openings reach exactly their subscribers, each once
// **Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.7**
//
// FindSubscribersForOpenedSlots.test.ts pins the named cases. This file checks the use case over any subscription
// rows and any batch mixing openings with the four kinds of non-opening change. The oracle works on plain strings:
// a change opens a slot by its generated kind (not SlotChange.opensSlot), a slot's key is built from the raw court,
// the Date.UTC weekday of the raw date and the first two characters of the start time (not CourtDayHour.fromSlot),
// and the subscribers come from a Set of literal "key|user" rows (not the fake's own lookup).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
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
import { CLOCK_CHANGE_SUNDAYS, londonDateStringArb, uuidArb } from "../../domain/arbitraries";
import { hourOfStartTime, weekdayOfIsoDate } from "../../domain/preferences/arbitraries";
import { buildSlot } from "../../domain/slots/buildSlot";

const RUNS = 100;

// Three short courts, including "a" and "a-1", so keys that share a string prefix come up.
const COURTS: readonly string[] = ["highbury-tennis", "a", "a-1"];
// Subscribed days and hours. Hours 1 and 10 give keys where one is a string prefix of the other ("…#0#1" and
// "…#0#10"), so a prefix or range read in the fake or the use case would pull in the wrong users.
const ROW_DAYS: readonly number[] = [0, 1, 6];
const ROW_HOURS: readonly number[] = [1, 9, 10, 23];
const ROW_KEY_POOL: readonly string[] = COURTS.flatMap((court: string) =>
  ROW_DAYS.flatMap((day: number) => ROW_HOURS.map((hour: number) => `${court}#${day}#${hour}`)),
);

// Mostly a small date pool, so different dates land on one key (every Clock_Change_Sunday and 2026-12-27 are
// Sundays; 2026-12-28 is a Monday; 2027-03-27 is the Saturday before a change), plus any date, whose weekday
// often has no subscribers at all (R17.4).
const dateArb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constantFrom(...CLOCK_CHANGE_SUNDAYS, "2026-12-27", "2026-12-28", "2027-03-27"), weight: 4 },
  { arbitrary: londonDateStringArb, weight: 1 },
);

// Mostly the subscribed hours with minutes 00, 30 and 59, so a 10:00 and a 10:30 opening share a key (R17.2).
const startTimeArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.oneof(
      { arbitrary: fc.constantFrom(...ROW_HOURS), weight: 3 },
      { arbitrary: fc.integer({ min: 0, max: 23 }), weight: 1 },
    ),
    fc.constantFrom(0, 30, 59),
  )
  .map(([hour, minute]: [number, number]): string => `${pad2(hour)}:${pad2(minute)}`);

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

// Two kinds open a slot; the other four are every way a change can fail to (R17.1).
type ChangeKind = "new-open" | "reopen" | "new-closed" | "close" | "open-open" | "closed-closed";
const OPENING_KINDS: ReadonlySet<ChangeKind> = new Set<ChangeKind>(["new-open", "reopen"]);

interface ChangeLiteral {
  readonly kind: ChangeKind;
  readonly courtId: string;
  readonly date: string;
  readonly startTime: string;
}

const changeArb: fc.Arbitrary<ChangeLiteral> = fc.record({
  kind: fc.oneof(
    { arbitrary: fc.constantFrom<ChangeKind>("new-open", "reopen"), weight: 2 },
    { arbitrary: fc.constantFrom<ChangeKind>("new-closed", "close", "open-open", "closed-closed"), weight: 1 },
  ),
  courtId: fc.constantFrom(...COURTS),
  date: dateArb,
  startTime: startTimeArb,
});

interface RowsLiteral {
  readonly userId: string;
  /** Distinct keys from ROW_KEY_POOL; may be empty (a user with no rows). */
  readonly keys: readonly string[];
}

const caseArb: fc.Arbitrary<{ rows: RowsLiteral[]; changes: ChangeLiteral[] }> = fc.record({
  rows: fc
    .uniqueArray(uuidArb, { minLength: 0, maxLength: 4 })
    .chain((users: string[]) =>
      fc.tuple(...users.map(() => fc.subarray([...ROW_KEY_POOL], { maxLength: 8 }))).map((keyLists: string[][]) =>
        users.map((userId: string, i: number): RowsLiteral => ({ userId, keys: keyLists[i] ?? [] })),
      ),
    ),
  changes: fc.array(changeArb, { maxLength: 10 }),
});

function toSlotChange(change: ChangeLiteral): SlotChange {
  const slot = (isOpen: boolean, spaces: number = 2): CourtSlot =>
    buildSlot({ courtId: change.courtId, date: change.date, startTime: change.startTime, isOpen, spaces });
  switch (change.kind) {
    case "new-open":
      return new SlotChange(undefined, slot(true));
    case "reopen":
      return new SlotChange(slot(false), slot(true));
    case "new-closed":
      return new SlotChange(undefined, slot(false));
    case "close":
      return new SlotChange(slot(true), slot(false));
    case "open-open":
      // Still open with fewer spaces: an update, not an opening, so it mustn't be announced again.
      return new SlotChange(slot(true, 2), slot(true, 1));
    case "closed-closed":
      return new SlotChange(slot(false), slot(false));
  }
}

function oracleKey(change: ChangeLiteral): string {
  return `${change.courtId}#${weekdayOfIsoDate(change.date)}#${hourOfStartTime(change.startTime)}`;
}

describe("Feature: 03-domain-model, Property 14: Openings reach exactly their subscribers, each once", () => {
  it("R17.1–R17.4, R17.7 queries each opened key once and enqueues exactly its subscribers once, in one call", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async ({ rows, changes }) => {
        const journal: string[] = [];
        const subscriptions: InMemorySubscriptionRepository = new InMemorySubscriptionRepository({ journal });
        const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue({ journal });
        // Seeded through apply with a fresh UserId and fresh keys per call, so the use case must dedupe by value.
        for (const row of rows) {
          await subscriptions.apply(
            UserId.of(row.userId),
            row.keys.map((key: string) => CourtDayHour.parse(key)),
            [],
          );
        }
        journal.splice(0);

        const result: FindSubscribersResult = await new FindSubscribersForOpenedSlots(subscriptions, queue).execute(
          changes.map(toSlotChange),
        );

        const opened: ChangeLiteral[] = changes.filter((change: ChangeLiteral) => OPENING_KINDS.has(change.kind));
        const expectedKeys: Set<string> = new Set<string>(opened.map(oracleKey));
        const rowSet: Set<string> = new Set<string>(
          rows.flatMap((row: RowsLiteral) => row.keys.map((key: string) => `${key}|${row.userId}`)),
        );
        const expectedUsers: Set<string> = new Set<string>();
        for (const row of rows) {
          for (const key of expectedKeys) {
            if (rowSet.has(`${key}|${row.userId}`)) {
              expectedUsers.add(row.userId);
            }
          }
        }

        // R17.2: one userIdsFor per distinct opened key, any order (D16 runs them in parallel), nothing else read.
        const queried: string[] = journal
          .filter((entry: string) => entry.startsWith("userIdsFor "))
          .map((entry: string) => entry.slice("userIdsFor ".length));
        expect([...queried].sort()).toEqual([...expectedKeys].sort());
        // R17.3/R17.4: one enqueue holding each expected user once, or none; it comes after every query.
        if (expectedUsers.size === 0) {
          expect(queue.calls).toEqual([]);
          expect(journal).toHaveLength(queried.length);
        } else {
          expect(queue.calls).toHaveLength(1);
          expect((queue.calls[0] ?? []).map((userId: UserId) => userId.value).sort()).toEqual(
            [...expectedUsers].sort(),
          );
          expect(journal).toHaveLength(queried.length + 1);
          expect(journal[journal.length - 1]?.startsWith("enqueue users ")).toBe(true);
        }
        expect(result).toEqual({
          slotsOpened: opened.length,
          keysQueried: expectedKeys.size,
          usersQueued: expectedUsers.size,
        });
      }),
      { numRuns: RUNS },
    );
  });
});
