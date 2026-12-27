import { CourtAvailabilityItem } from "../../../../../src/adapters/dynamodb/court-availability/CourtAvailabilityItem";
import {
  toDomain,
  toItem,
  ttlFor,
} from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityMapper";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import { buildSlot, DEFAULT_URL } from "../../../domain/slots/buildSlot";
import { EXAMPLE_ITEM, EXAMPLE_WRITE_TIME, exampleWithout } from "./exampleItem";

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

describe("R7.1 / R7.2 / AP-02 toItem writes the DATA_MODEL.md §3.3 attributes", () => {
  it("gives exactly the §3.3 example for the same slot and write time", () => {
    // toStrictEqual: no extra attributes and none set to undefined.
    expect(toItem(buildSlot(), EXAMPLE_WRITE_TIME)).toStrictEqual(EXAMPLE_ITEM);
  });

  it("writes a closed slot with available false", () => {
    expect(toItem(buildSlot({ isOpen: false, spaces: 0 }), EXAMPLE_WRITE_TIME)).toMatchObject({
      available: false,
      spaces: 0,
    });
  });

  // D12: integer pence in the domain, pounds in the item.
  it.each([
    [1285, 12.85],
    [0, 0],
    [1, 0.01],
    [1005, 10.05],
    [1200, 12],
    [100000, 1000],
  ])("writes costPence %d as cost %d", (costPence: number, cost: number) => {
    expect(toItem(buildSlot({ costPence }), EXAMPLE_WRITE_TIME).cost).toBe(cost);
  });

  it("writes updatedAt as ISO 8601 UTC, whatever the London offset", () => {
    expect(toItem(buildSlot(), new Date("2026-07-01T09:00:00+01:00")).updatedAt).toBe("2026-07-01T08:00:00.000Z");
  });

  it("takes ttl from the slot date, not the write time", () => {
    expect(toItem(buildSlot(), new Date("2026-12-30T23:59:59.999Z")).ttl).toBe(1798934400);
  });

  it("gives an item that passes CourtAvailabilityItem", () => {
    expect(CourtAvailabilityItem.safeParse(toItem(buildSlot(), EXAMPLE_WRITE_TIME)).success).toBe(true);
  });
});

describe("R7.2 ttlFor is UTC midnight at the start of the slot date + 7 days (D12)", () => {
  it.each([
    ["2026-12-27", 1798934400, "across the year end"], // 2027-01-03T00:00Z
    ["2026-01-28", 1770163200, "across a month end"], // 2026-02-04T00:00Z
    ["2028-02-25", 1835654400, "across a leap February"], // 2028-03-03T00:00Z
    ["2027-02-28", 1804377600, "across a non-leap February"], // 2027-03-07T00:00Z
    // UTC midnight, not London midnight: the clock changes don't shift it by an hour.
    ["2026-03-29", 1775347200, "from the March clock change"], // 2026-04-05T00:00Z
    ["2026-10-25", 1793491200, "from the October clock change"], // 2026-11-01T00:00Z
  ])("%s gives %d (%s)", (date: string, expected: number) => {
    expect(ttlFor(LondonDate.parse(date))).toBe(expected);
  });
});

describe("R7.5 / R7.6 / AP-01 toDomain reads a stored item back", () => {
  it("reads the §3.3 example as the slot it was written from", () => {
    const slot: CourtSlot = toDomain(EXAMPLE_ITEM);
    expect(slot.id.toString()).toBe("highbury-tennis#2026-12-27#10:00");
    expect(slot.isOpen).toBe(true);
    expect(slot.spaces).toBe(2);
    expect(slot.costPence).toBe(1285);
    expect(slot.bookingUrl).toBe(DEFAULT_URL);
  });

  it("reads a closed slot", () => {
    const slot: CourtSlot = toDomain({ ...EXAMPLE_ITEM, available: false, spaces: 0 });
    expect(slot.isOpen).toBe(false);
    expect(slot.spaces).toBe(0);
  });

  // 0.29 * 100 is 28.999999999999996 and 10.05 * 100 is 1005.0000000000001 in floating point, so the read must round.
  it.each([
    [12.85, 1285],
    [0.29, 29],
    [10.05, 1005],
    [0.07, 7],
    [0, 0],
  ])("reads cost %d as costPence %d", (cost: number, costPence: number) => {
    expect(toDomain({ ...EXAMPLE_ITEM, cost }).costPence).toBe(costPence);
  });

  it("maps toItem's output back to an equal slot", () => {
    const slot: CourtSlot = buildSlot({ startTime: "18:00", isOpen: false, spaces: 0, costPence: 1005 });
    const read: CourtSlot = toDomain(toItem(slot, EXAMPLE_WRITE_TIME));
    expect(read.id.equals(slot.id)).toBe(true);
    expect(read).toEqual(slot);
  });
});

describe("R7.6 toDomain rejects an invalid item with a ValidationError naming the key and the fields", () => {
  it("names the key and the attribute for an unknown attribute", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, endTime: "11:00" });
    expect(error.message).toContain("highbury-tennis#2026-12-27");
    expect(error.message).toContain("10:00");
    expect(error.message).toContain("endTime");
  });

  it("names every failing field, not just the first", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, spaces: -1, cost: "12.85" });
    expect(error.message).toContain("highbury-tennis#2026-12-27");
    expect(error.message).toContain("spaces");
    expect(error.message).toContain("cost");
    expect(error.details.some((detail: string) => detail.includes("spaces"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("cost"))).toBe(true);
  });

  it("names a missing attribute", () => {
    expect(rejection(exampleWithout("available")).message).toContain("available");
  });

  it("names courtDate when it doesn't match courtId and date", () => {
    expect(rejection({ ...EXAMPLE_ITEM, courtDate: "highbury-tennis#2026-12-28" }).message).toContain("courtDate");
  });

  it.each([
    ["null", null],
    ["a string", "not an item"],
    ["an empty object", {}],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(rejection(value)).toBeInstanceOf(ValidationError);
  });
});
