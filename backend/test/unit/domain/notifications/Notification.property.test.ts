// Feature: 03-domain-model, Property 9: Notification dedupe ignores order and repeats
// **Validates: Requirements 11.2, 11.3, 11.4**
//
// NotifyUser skips an email when the latest notification covers the same slot set (AP-07), and NotificationHistory
// stores slotIds sorted (DATA_MODEL.md §3.4). The oracle works on the raw `court#date#HH:mm` strings with plain arrays
// and Sets and an explicit code-unit comparator, never on SlotId or Notification methods. Every SlotId is built fresh
// from its raw parts each time it is used, so equality has to be by value: an implementation comparing instances
// would fail. Courts and dates come from small pools so slot strings share prefixes and sort close together.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { COURT_ID_POOL, CLOCK_CHANGE_SUNDAYS, startTimeArb } from "../arbitraries";

const RUNS = 100;
const USER: UserId = UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23");
const SENT_AT: Date = new Date("2026-12-24T10:15:09.412Z");

// Three dates only, so two slots on the same court and date (differing only by start time) come up often.
const DATE_POOL: readonly string[] = ["2026-12-27", CLOCK_CHANGE_SUNDAYS[1] as string, "2026-11-13"];

/** A raw slot string `court#date#HH:mm`, built with a template literal rather than SlotId.toString. */
const slotStringArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...COURT_ID_POOL), fc.constantFrom(...DATE_POOL), startTimeArb)
  .map(([court, date, startTime]: [string, string, string]): string => `${court}#${date}#${startTime}`);

/** 1–8 distinct slot strings: the valid input to Notification.create. */
const distinctSlotsArb: fc.Arbitrary<string[]> = fc.uniqueArray(slotStringArb, { minLength: 1, maxLength: 8 });

/** A fresh SlotId from the raw parts, via SlotId.of rather than SlotId.parse. */
function slotIdOf(raw: string): SlotId {
  const [court, date, startTime] = raw.split("#") as [string, string, string];
  return SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime);
}

function slotIdsOf(raws: readonly string[]): SlotId[] {
  return raws.map(slotIdOf);
}

function notificationOf(raws: readonly string[]): Notification {
  return Notification.create({
    userId: USER,
    sentAt: SENT_AT,
    slotIds: slotIdsOf(raws),
    deliveryStatus: "sent",
    messageId: "0102018d-example",
  });
}

/** Code-unit order, written out so the oracle doesn't share the implementation's default sort. */
function codeUnitOrder(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left: Set<string> = new Set<string>(a);
  const right: Set<string> = new Set<string>(b);
  return left.size === right.size && [...left].every((value: string) => right.has(value));
}

/** The list, and a permutation of it with 0–8 extra copies of its own members mixed in. */
const listAndRepeatsArb: fc.Arbitrary<{ list: string[]; argument: string[] }> = distinctSlotsArb.chain(
  (list: string[]) =>
    fc
      .array(fc.constantFrom(...list), { maxLength: 8 })
      .chain((extras: string[]) => {
        const all: string[] = [...list, ...extras];
        return fc.shuffledSubarray(all, { minLength: all.length, maxLength: all.length });
      })
      .map((argument: string[]) => ({ list, argument })),
);

describe("Feature: 03-domain-model, Property 9: Notification dedupe ignores order and repeats", () => {
  it("R11.2 create holds the distinct slot IDs sorted by their strings, with slotCount their number", async () => {
    await fc.assert(
      fc.property(distinctSlotsArb, (list: string[]) => {
        const notification: Notification = notificationOf(list);
        const expected: string[] = [...list].sort(codeUnitOrder);
        expect(notification.slotIds.map((slotId: SlotId) => slotId.toString())).toEqual(expected);
        expect(notification.slotCount).toBe(list.length);
      }),
      { numRuns: RUNS },
    );
  });

  it("R11.3 coversSameSlotsAs is true for any permutation of the list with repeats added", async () => {
    await fc.assert(
      fc.property(listAndRepeatsArb, ({ list, argument }: { list: string[]; argument: string[] }) => {
        expect(notificationOf(list).coversSameSlotsAs(slotIdsOf(argument))).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it("R11.4 adding one slot not in the list makes coversSameSlotsAs false", async () => {
    const arb = fc.tuple(listAndRepeatsArb, slotStringArb).filter(([{ list }, extra]) => !list.includes(extra));
    await fc.assert(
      fc.property(arb, ([{ list, argument }, extra]: [{ list: string[]; argument: string[] }, string]) => {
        expect(notificationOf(list).coversSameSlotsAs(slotIdsOf([...argument, extra]))).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it("R11.4 removing one slot (every copy of it) makes coversSameSlotsAs false", async () => {
    const arb = listAndRepeatsArb.chain(({ list, argument }: { list: string[]; argument: string[] }) =>
      fc.constantFrom(...list).map((removed: string) => ({ list, argument, removed })),
    );
    await fc.assert(
      fc.property(arb, ({ list, argument, removed }: { list: string[]; argument: string[]; removed: string }) => {
        // Repeats of the removed slot must go too, or the argument would still hold it.
        const without: string[] = argument.filter((raw: string) => raw !== removed);
        expect(notificationOf(list).coversSameSlotsAs(slotIdsOf(without))).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it("R11.3 coversSameSlotsAs agrees with set equality of the strings for any argument", async () => {
    // Argument members are drawn mostly from the list and sometimes from the pools, so equal, subset, superset and
    // disjoint sets all come up.
    const arb = distinctSlotsArb.chain((list: string[]) =>
      fc.tuple(
        fc.constant(list),
        fc.array(
          fc.oneof({ arbitrary: fc.constantFrom(...list), weight: 3 }, { arbitrary: slotStringArb, weight: 1 }),
          { maxLength: 10 },
        ),
      ),
    );
    await fc.assert(
      fc.property(arb, ([list, argument]: [string[], string[]]) => {
        expect(notificationOf(list).coversSameSlotsAs(slotIdsOf(argument))).toBe(sameSet(list, argument));
      }),
      { numRuns: RUNS },
    );
  });
});
