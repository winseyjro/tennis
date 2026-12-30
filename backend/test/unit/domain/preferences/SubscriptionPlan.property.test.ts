// Feature: 03-domain-model, Property 6: Reconciling makes actual equal desired
// **Validates: Requirements 9.1, 9.2, 9.3, 9.4**
//
// SyncSubscriptions (S07) turns `add` and `remove` into CourtSubscription writes, so a key missing from `add` is a
// lost notification and a key wrongly in `remove` deletes a row the user still wants. The oracle works on the raw
// `court#day#hour` strings with Sets and a code-unit comparator, never on reconcile's own output order. Keys come from
// a pool of 18, so repeats within a list and overlaps between the two lists come up in most runs; the hours 9 and 10
// sit either side of the "#9" / "#10" string-order trap, and "a" / "a-1" share a prefix.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { type SubscriptionChanges, SubscriptionPlan } from "../../../../src/domain/preferences/SubscriptionPlan";
import { COURT_ID_POOL } from "../arbitraries";
const RUNS = 100;
interface KeyParts {
  readonly court: string;
  readonly day: number;
  readonly hour: number;
}
// Three courts from the shared pool (one realistic, two that share a prefix) × two days × three hours.
const POOL_COURTS: readonly string[] = COURT_ID_POOL.filter((court: string): boolean =>
  ["highbury-tennis", "a", "a-1"].includes(court),
);
const keyPartsArb: fc.Arbitrary<KeyParts> = fc.record({
  court: fc.constantFrom(...POOL_COURTS),
  day: fc.constantFrom(0, 6),
  hour: fc.constantFrom(9, 10, 23),
});
const keyListArb: fc.Arbitrary<readonly KeyParts[]> = fc.array(keyPartsArb, { maxLength: 12 });
/**
 * `desired` and `actual` either drawn independently or with `actual` built from part of `desired` plus extra keys,
 * shuffled, so both the "mostly the same rows" case of a small preferences edit and unrelated sets come up.
 */
const pairArb: fc.Arbitrary<readonly [readonly KeyParts[], readonly KeyParts[]]> = fc.oneof(
  fc.tuple(keyListArb, keyListArb),
  keyListArb.chain((desired: readonly KeyParts[]) =>
    fc
      .tuple(fc.subarray([...desired]), keyListArb)
      .chain(([kept, extra]: [KeyParts[], readonly KeyParts[]]) =>
        fc.shuffledSubarray([...kept, ...extra], { minLength: kept.length + extra.length }),
      )
      .map((actual: KeyParts[]): readonly [readonly KeyParts[], readonly KeyParts[]] => [desired, actual]),
  ),
);
function rawKey(parts: KeyParts): string {
  return `${parts.court}#${parts.day}#${parts.hour}`;
}
/** Fresh instances on every call, so reconcile has to compare keys by value. */
function build(list: readonly KeyParts[]): CourtDayHour[] {
  return list.map((parts: KeyParts) => CourtDayHour.of(CourtId.of(parts.court), parts.day, parts.hour));
}
function asStrings(list: readonly CourtDayHour[]): string[] {
  return list.map((key: CourtDayHour) => key.toString());
}
function codeUnitSorted(values: Iterable<string>): string[] {
  return [...values].sort((a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0));
}
function rawSet(list: readonly KeyParts[]): Set<string> {
  return new Set(list.map(rawKey));
}
/** First occurrence of each raw key, in input order. */
function withoutRepeats(list: readonly KeyParts[]): KeyParts[] {
  const seen: Set<string> = new Set<string>();
  return list.filter((parts: KeyParts): boolean => {
    const key: string = rawKey(parts);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
function reconcile(desired: readonly CourtDayHour[], actual: readonly CourtDayHour[]): SubscriptionChanges {
  return new SubscriptionPlan().reconcile(desired, actual);
}
describe("Property 6: Reconciling makes actual equal desired", () => {
  it("R9.1 add is desired − actual and remove is actual − desired, each once, sorted by code unit", async () => {
    await fc.assert(
      fc.property(pairArb, ([desired, actual]: readonly [readonly KeyParts[], readonly KeyParts[]]) => {
        const desiredSet: Set<string> = rawSet(desired);
        const actualSet: Set<string> = rawSet(actual);
        const changes: SubscriptionChanges = reconcile(build(desired), build(actual));
        expect(asStrings(changes.add)).toEqual(
          codeUnitSorted([...desiredSet].filter((key: string): boolean => !actualSet.has(key))),
        );
        expect(asStrings(changes.remove)).toEqual(
          codeUnitSorted([...actualSet].filter((key: string): boolean => !desiredSet.has(key))),
        );
      }),
      { numRuns: RUNS },
    );
  });
  it("R9.2 repeats in either input don't change the result", async () => {
    await fc.assert(
      fc.property(pairArb, ([desired, actual]: readonly [readonly KeyParts[], readonly KeyParts[]]) => {
        const withRepeats: SubscriptionChanges = reconcile(build(desired), build(actual));
        const without: SubscriptionChanges = reconcile(build(withoutRepeats(desired)), build(withoutRepeats(actual)));
        expect(asStrings(withRepeats.add)).toEqual(asStrings(without.add));
        expect(asStrings(withRepeats.remove)).toEqual(asStrings(without.remove));
      }),
      { numRuns: RUNS },
    );
  });
  it("R9.3 the same keys in any order and with any repeats give empty lists", async () => {
    const sameKeysArb: fc.Arbitrary<readonly [readonly KeyParts[], readonly KeyParts[]]> = keyListArb.chain(
      (desired: readonly KeyParts[]) =>
        fc
          // Every distinct desired key at least once, plus repeats of any of them, shuffled.
          .tuple(
            fc.shuffledSubarray(withoutRepeats(desired), { minLength: withoutRepeats(desired).length }),
            desired.length === 0 ? fc.constant<KeyParts[]>([]) : fc.array(fc.constantFrom(...desired), { maxLength: 6 }),
          )
          .chain(([all, repeats]: [KeyParts[], KeyParts[]]) =>
            fc.shuffledSubarray([...all, ...repeats], { minLength: all.length + repeats.length }),
          )
          .map((actual: KeyParts[]): readonly [readonly KeyParts[], readonly KeyParts[]] => [desired, actual]),
    );
    await fc.assert(
      fc.property(sameKeysArb, ([desired, actual]: readonly [readonly KeyParts[], readonly KeyParts[]]) => {
        const changes: SubscriptionChanges = reconcile(build(desired), build(actual));
        expect(changes.add).toEqual([]);
        expect(changes.remove).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
  it("R9.4 (actual − remove) ∪ add equals desired as a set, and reconciling again changes nothing", async () => {
    await fc.assert(
      fc.property(pairArb, ([desired, actual]: readonly [readonly KeyParts[], readonly KeyParts[]]) => {
        const desiredSet: Set<string> = rawSet(desired);
        const actualSet: Set<string> = rawSet(actual);
        const changes: SubscriptionChanges = reconcile(build(desired), build(actual));
        const add: string[] = asStrings(changes.add);
        const remove: string[] = asStrings(changes.remove);
        // add only holds new desired keys and remove only stored keys nobody wants, so the two never overlap and
        // apply's "key in both lists" guard (R14.5) can't fire on reconcile's output.
        expect(add.every((key: string): boolean => desiredSet.has(key) && !actualSet.has(key))).toBe(true);
        expect(remove.every((key: string): boolean => actualSet.has(key) && !desiredSet.has(key))).toBe(true);
        expect(add.some((key: string): boolean => remove.includes(key))).toBe(false);
        expect(new Set(add).size).toBe(add.length);
        expect(new Set(remove).size).toBe(remove.length);
        const after: Set<string> = new Set<string>([...actualSet].filter((key: string): boolean => !remove.includes(key)));
        for (const key of add) {
          after.add(key);
        }
        expect(codeUnitSorted(after)).toEqual(codeUnitSorted(desiredSet));
        // A retried sync that reads the rows the first one wrote finds nothing to do.
        const again: SubscriptionChanges = reconcile(build(desired), [...changes.add, ...build(actual)].filter(
          (key: CourtDayHour): boolean => !remove.includes(key.toString()),
        ));
        expect(again.add).toEqual([]);
        expect(again.remove).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});
