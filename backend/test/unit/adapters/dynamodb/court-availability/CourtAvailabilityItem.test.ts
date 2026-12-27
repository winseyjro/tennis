import { CourtAvailabilityItem } from "../../../../../src/adapters/dynamodb/court-availability/CourtAvailabilityItem";
import { EXAMPLE_ITEM, exampleWithout } from "./exampleItem";

function accepts(item: unknown): boolean {
  return CourtAvailabilityItem.safeParse(item).success;
}

describe("R7.1 CourtAvailabilityItem accepts the DATA_MODEL.md §3.3 shape", () => {
  it("accepts the §3.3 example item unchanged", () => {
    expect(CourtAvailabilityItem.parse(EXAMPLE_ITEM)).toStrictEqual(EXAMPLE_ITEM);
  });

  it.each([
    ["a closed slot with 0 spaces", { available: false, spaces: 0 }],
    ["a free slot", { cost: 0 }],
    ["a whole-pound cost", { cost: 12 }],
    ["a one-decimal cost", { cost: 12.5 }],
    ["a one-penny cost", { cost: 0.01 }],
    ["the first start time of the day", { startTime: "00:00" }],
    ["the last start time of the day", { startTime: "23:59" }],
  ])("accepts %s", (_: string, overrides: Record<string, unknown>) => {
    expect(accepts({ ...EXAMPLE_ITEM, ...overrides })).toBe(true);
  });
});

describe("R7.6 CourtAvailabilityItem rejects anything toItem can't have written (rule 3)", () => {
  // strict(): a hand-edited or legacy-shaped item must fail loudly, not be read with fields silently dropped.
  it.each(["endTime", "costPence", "lastSeen", "checkRunId", "somethingNew"])(
    "rejects an unknown attribute %s",
    (attribute: string) => {
      expect(accepts({ ...EXAMPLE_ITEM, [attribute]: "x" })).toBe(false);
    },
  );

  it.each(Object.keys(EXAMPLE_ITEM))("rejects an item without %s", (attribute: string) => {
    expect(accepts(exampleWithout(attribute))).toBe(false);
  });

  it.each([
    ["courtDate of another court", { courtDate: "other-court#2026-12-27" }],
    ["courtDate of another date", { courtDate: "highbury-tennis#2026-12-28" }],
    ["courtDate without the date", { courtDate: "highbury-tennis" }],
    ["startTime 24:00", { startTime: "24:00" }],
    ["startTime 9:00", { startTime: "9:00" }],
    ["startTime with seconds", { startTime: "10:00:00" }],
    ["an invalid courtId", { courtId: "Highbury", courtDate: "Highbury#2026-12-27" }],
    ["a non-strict date", { date: "2026-12-7", courtDate: "highbury-tennis#2026-12-7" }],
    ["a date that doesn't exist", { date: "2026-02-30", courtDate: "highbury-tennis#2026-02-30" }],
    ["available as a string", { available: "true" }],
    ["negative spaces", { spaces: -1 }],
    ["fractional spaces", { spaces: 1.5 }],
    ["spaces as a string", { spaces: "2" }],
    ["a negative cost", { cost: -0.01 }],
    ["a cost with 3 decimal places", { cost: 12.855 }],
    ["cost as a string", { cost: "12.85" }],
    ["an http bookingUrl", { bookingUrl: "http://bookings.better.org.uk/x" }],
    ["a bookingUrl that isn't a URL", { bookingUrl: "not a url" }],
    ["a fractional ttl", { ttl: 1798934400.5 }],
    ["ttl as a string", { ttl: "1798934400" }],
    ["updatedAt that isn't a timestamp", { updatedAt: "yesterday" }],
    ["updatedAt with a UTC offset instead of Z", { updatedAt: "2026-12-24T11:15:03.000+01:00" }],
    ["updatedAt as a date only", { updatedAt: "2026-12-24" }],
  ])("rejects %s", (_: string, overrides: Record<string, unknown>) => {
    expect(accepts({ ...EXAMPLE_ITEM, ...overrides })).toBe(false);
  });

  it.each([
    ["null", null],
    ["a string", "highbury-tennis#2026-12-27"],
    ["an array", [EXAMPLE_ITEM]],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(accepts(value)).toBe(false);
  });
});
