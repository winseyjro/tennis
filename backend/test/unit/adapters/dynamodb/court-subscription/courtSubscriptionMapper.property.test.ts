// Feature: 04-persistence-adapters, Property 1: Items round trip through their mappers
// **Validates: Requirements 9.2**
//
// Subscription part. For any row (key, userId), toItem writes exactly { courtDayHour, userId } with the key in
// CourtDayHour.toString's spelling, the item passes CourtSubscriptionItem, and toDomain reads it back as the same key
// and user. The oracle builds the expected strings from the raw parts with a template literal, so it doesn't call
// toString() to predict toString().
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";

import { CourtSubscriptionItem } from "../../../../../src/adapters/dynamodb/court-subscription/CourtSubscriptionItem";
import { toDomain, toItem } from "../../../../../src/adapters/dynamodb/court-subscription/courtSubscriptionMapper";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { CourtDayHour } from "../../../../../src/domain/preferences/CourtDayHour";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { COURT_ID_POOL, uuidArb } from "../../../domain/arbitraries";

const RUNS: number = 100;

interface RowParts {
  readonly court: string;
  readonly day: number;
  readonly hour: number;
  readonly userId: string;
}

// The shared pool keeps realistic IDs in play; the pattern branch covers the whole CourtId format, including IDs
// made only of digits or hyphens, which sit next to the "#<day>#<hour>" suffix in the stored key.
const courtArb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constantFrom(...COURT_ID_POOL), weight: 1 },
  { arbitrary: fc.stringMatching(/^[a-z0-9-]{1,64}$/), weight: 2 },
);

const rowPartsArb: fc.Arbitrary<RowParts> = fc.record({
  court: courtArb,
  day: fc.integer({ min: 0, max: 6 }),
  hour: fc.integer({ min: 0, max: 23 }),
  userId: uuidArb,
});

function rowOf(parts: RowParts): { key: CourtDayHour; userId: UserId } {
  return { key: CourtDayHour.of(CourtId.of(parts.court), parts.day, parts.hour), userId: UserId.of(parts.userId) };
}

describe("Property 1: Items round trip through their mappers (CourtSubscription)", () => {
  it("R9.2 toItem writes exactly { courtDayHour, userId } and the item passes CourtSubscriptionItem", async () => {
    await fc.assert(
      fc.property(rowPartsArb, (parts: RowParts) => {
        const { key, userId } = rowOf(parts);
        const item: CourtSubscriptionItem = toItem(key, userId);
        // toStrictEqual: no extra attributes and none set to undefined.
        expect(item).toStrictEqual({
          courtDayHour: `${parts.court}#${parts.day}#${parts.hour}`,
          userId: parts.userId,
        });
        expect(CourtSubscriptionItem.safeParse(item).success).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it("R9.2 toDomain(toItem(key, userId)) gives the same key and user", async () => {
    await fc.assert(
      fc.property(rowPartsArb, (parts: RowParts) => {
        const { key, userId } = rowOf(parts);
        const row: { key: CourtDayHour; userId: UserId } = toDomain(toItem(key, userId));
        expect(row.key).toBeInstanceOf(CourtDayHour);
        expect(row.key.toString()).toBe(`${parts.court}#${parts.day}#${parts.hour}`);
        expect(row.key.courtId.value).toBe(parts.court);
        expect(row.key.day).toBe(parts.day);
        expect(row.key.hour).toBe(parts.hour);
        expect(row.key.equals(key)).toBe(true);
        expect(row.userId).toBeInstanceOf(UserId);
        expect(row.userId.value).toBe(parts.userId);
        expect(row.userId.equals(userId)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });
});
