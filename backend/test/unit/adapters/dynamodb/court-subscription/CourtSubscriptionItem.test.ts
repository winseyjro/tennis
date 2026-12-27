import { CourtSubscriptionItem } from "../../../../../src/adapters/dynamodb/court-subscription/CourtSubscriptionItem";
import { EXAMPLE_ITEM, exampleWithout } from "./exampleItem";

function accepts(item: unknown): boolean {
  return CourtSubscriptionItem.safeParse(item).success;
}

describe("R9.1 CourtSubscriptionItem accepts the DATA_MODEL.md §3.2 shape", () => {
  it("accepts the §3.2 example item unchanged", () => {
    expect(CourtSubscriptionItem.parse(EXAMPLE_ITEM)).toStrictEqual(EXAMPLE_ITEM);
  });

  it.each([
    ["the first day and hour", { courtDayHour: "highbury-tennis#0#0" }],
    ["the last day and hour", { courtDayHour: "highbury-tennis#6#23" }],
    ["a single-digit hour", { courtDayHour: "highbury-tennis#0#9" }],
    // CourtDayHour.parse checks the court ID's format only, so a court outside the catalogue is still a valid row.
    ["a court outside the catalogue", { courtDayHour: "court-2-b#3#18" }],
  ])("accepts %s", (_: string, overrides: Record<string, unknown>) => {
    expect(accepts({ ...EXAMPLE_ITEM, ...overrides })).toBe(true);
  });
});

describe("R9.1 CourtSubscriptionItem rejects anything toItem can't have written (rule 3)", () => {
  // strict(): an extra attribute means the item wasn't written by this adapter, so it must fail loudly.
  it.each(["courtId", "day", "hour", "createdAt", "somethingNew"])(
    "rejects an unknown attribute %s",
    (attribute: string) => {
      expect(accepts({ ...EXAMPLE_ITEM, [attribute]: "x" })).toBe(false);
    },
  );

  it.each(Object.keys(EXAMPLE_ITEM))("rejects an item without %s", (attribute: string) => {
    expect(accepts(exampleWithout(attribute))).toBe(false);
  });

  it.each([
    // Only CourtDayHour.toString's spelling is a key, so "#0#09" would be a second row for "#0#9".
    ["an hour with a leading zero", { courtDayHour: "highbury-tennis#0#09" }],
    ["day 7", { courtDayHour: "highbury-tennis#7#10" }],
    ["hour 24", { courtDayHour: "highbury-tennis#0#24" }],
    ["a missing hour", { courtDayHour: "highbury-tennis#0" }],
    ["a fourth part", { courtDayHour: "highbury-tennis#0#10#x" }],
    ["an invalid court ID", { courtDayHour: "Highbury#0#10" }],
    ["courtDayHour as a number", { courtDayHour: 10 }],
    ["an uppercase userId", { userId: "8C1F2E9A-3B4D-4A6E-9F10-2D7C5B8E1A23" }],
    ["a userId that isn't a UUID", { userId: "not-a-user" }],
    ["userId with a trailing newline", { userId: "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23\n" }],
    ["userId as a number", { userId: 42 }],
  ])("rejects %s", (_: string, overrides: Record<string, unknown>) => {
    expect(accepts({ ...EXAMPLE_ITEM, ...overrides })).toBe(false);
  });

  it.each([
    ["null", null],
    ["a string", "highbury-tennis#0#10"],
    ["an array", [EXAMPLE_ITEM]],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(accepts(value)).toBe(false);
  });
});
