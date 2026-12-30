// normalise is what keeps the editor's per-day ranges in the shape the backend accepts: no two ranges on one day may
// share an hour (Preferences.create rejects overlaps), and merging touching ranges too keeps each day's list short
// without changing which hours are watched (S10 R15.3, design "Alerts editor model").
//
// The input is any list of valid ranges in any order, overlapping, touching, repeated or nested. The oracle is the set
// of hours the input covers, worked out with a plain loop, so the test never trusts normalise's own merging.
import * as fc from "fast-check";
import type { HourRange } from "../../../../src/features/alerts/model/editorState";
import { normalise } from "../../../../src/features/alerts/model/normalise";
/** 0 ≤ start < end ≤ 24, end exclusive (R15.1): two distinct boundaries, the smaller one first. */
const rangeArb: fc.Arbitrary<HourRange> = fc
  .uniqueArray(fc.integer({ min: 0, max: 24 }), { minLength: 2, maxLength: 2 })
  .map(([a, b]: number[]) => ({ start: Math.min(a!, b!), end: Math.max(a!, b!) }));
/** Up to 8 ranges, so overlaps, touching pairs and duplicates are all common in a 24-hour day. */
const rangesArb: fc.Arbitrary<HourRange[]> = fc.array(rangeArb, { maxLength: 8 });
/** The hours a list of ranges covers, as a sorted list (a Set would compare equal whatever its insertion order). */
function coveredHours(ranges: readonly HourRange[]): number[] {
  const hours: Set<number> = new Set<number>();
  for (const range of ranges) {
    for (let hour: number = range.start; hour < range.end; hour += 1) {
      hours.add(hour);
    }
  }
  return [...hours].sort((a: number, b: number) => a - b);
}
describe("R15.3 normalise", () => {
  // Feature: 10-frontend-app, Property 1: Normalising time ranges keeps coverage and leaves no overlap
  // **Validates: Requirements 15.3**
  it("Property 1: returns valid ranges sorted by start, none overlapping or touching, covering the same hours, and is idempotent", async () => {
    await fc.assert(
      fc.property(rangesArb, (ranges: HourRange[]) => {
        const result: readonly HourRange[] = normalise(ranges);
        for (const range of result) {
          expect(Number.isInteger(range.start) && Number.isInteger(range.end)).toBe(true);
          expect(range.start).toBeGreaterThanOrEqual(0);
          expect(range.start).toBeLessThan(range.end);
          expect(range.end).toBeLessThanOrEqual(24);
        }
        // A strict gap between neighbours covers sorting, overlap and touching at once: 10–12 then 12–14 fails it.
        for (let i: number = 1; i < result.length; i += 1) {
          expect(result[i - 1]!.end).toBeLessThan(result[i]!.start);
        }
        expect(coveredHours(result)).toEqual(coveredHours(ranges));
        expect(normalise(result)).toEqual(result);
      }),
      { numRuns: 100 },
    );
  });
});
