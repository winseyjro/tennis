import { CourtSubscriptionItem } from "../../../../../src/adapters/dynamodb/court-subscription/CourtSubscriptionItem";
import { toDomain, toItem } from "../../../../../src/adapters/dynamodb/court-subscription/courtSubscriptionMapper";
import { CourtDayHour } from "../../../../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { EXAMPLE_ITEM, EXAMPLE_KEY, EXAMPLE_USER, exampleWithout } from "./exampleItem";

/** The ValidationError that `toDomain(item)` throws; fails the test if it throws anything else or nothing. */
function rejection(item: unknown): ValidationError {
  try {
    toDomain(item);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error("toDomain accepted the item");
}

describe("R9.2 / AP-13 toItem writes the DATA_MODEL.md §3.2 attributes", () => {
  it("gives exactly the §3.2 example for its key and user", () => {
    // toStrictEqual: no extra attributes and none set to undefined.
    expect(toItem(CourtDayHour.parse(EXAMPLE_KEY), UserId.of(EXAMPLE_USER))).toStrictEqual(EXAMPLE_ITEM);
  });

  it("writes the key with CourtDayHour.toString, without leading zeros", () => {
    const key: CourtDayHour = CourtDayHour.parse("court-2-b#6#9");
    expect(toItem(key, UserId.of(EXAMPLE_USER)).courtDayHour).toBe("court-2-b#6#9");
  });

  it("gives an item that passes CourtSubscriptionItem", () => {
    const item: CourtSubscriptionItem = toItem(CourtDayHour.parse(EXAMPLE_KEY), UserId.of(EXAMPLE_USER));
    expect(CourtSubscriptionItem.safeParse(item).success).toBe(true);
  });
});

describe("R9.2 / AP-04 / AP-12 toDomain reads a stored row back", () => {
  it("reads the §3.2 example as its key and user", () => {
    const row: { key: CourtDayHour; userId: UserId } = toDomain(EXAMPLE_ITEM);
    expect(row.key).toBeInstanceOf(CourtDayHour);
    expect(row.key.toString()).toBe(EXAMPLE_KEY);
    expect(row.key.courtId.value).toBe("highbury-tennis");
    expect(row.key.day).toBe(0);
    expect(row.key.hour).toBe(10);
    expect(row.userId).toBeInstanceOf(UserId);
    expect(row.userId.value).toBe(EXAMPLE_USER);
  });

  it("maps toItem's output back to the same key and user", () => {
    const key: CourtDayHour = CourtDayHour.parse("court-2-b#6#23");
    const userId: UserId = UserId.of("0b6f4c1e-8d2a-4f3b-9c5d-7e8f9a0b1c2d");
    const row: { key: CourtDayHour; userId: UserId } = toDomain(toItem(key, userId));
    expect(row.key.equals(key)).toBe(true);
    expect(row.userId.equals(userId)).toBe(true);
  });
});

describe("R9.3 toDomain rejects an invalid item with a ValidationError naming the key and the fields", () => {
  it("names the key and the attribute for an unknown attribute", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, createdAt: "2026-12-24T10:15:03.000Z" });
    expect(error.message).toContain(EXAMPLE_KEY);
    expect(error.message).toContain(EXAMPLE_USER);
    expect(error.message).toContain("createdAt");
  });

  it("names a courtDayHour that CourtDayHour.parse rejects", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, courtDayHour: "highbury-tennis#0#09" });
    expect(error.message).toContain("highbury-tennis#0#09");
    expect(error.details.some((detail: string) => detail.includes("courtDayHour"))).toBe(true);
  });

  it("names every failing field, not just the first", () => {
    const error: ValidationError = rejection({ courtDayHour: "highbury-tennis#7#10", userId: "NOT-A-USER" });
    expect(error.message).toContain("highbury-tennis#7#10");
    expect(error.message).toContain("NOT-A-USER");
    expect(error.details.some((detail: string) => detail.includes("courtDayHour"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("userId"))).toBe(true);
  });

  it.each(Object.keys(EXAMPLE_ITEM))("names a missing %s", (attribute: string) => {
    expect(rejection(exampleWithout(attribute)).message).toContain(attribute);
  });

  it.each([
    ["null", null],
    ["a string", "not an item"],
    ["an empty object", {}],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(rejection(value)).toBeInstanceOf(ValidationError);
  });
});
