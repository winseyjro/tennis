import {
  courtDate,
  parseCourtDate,
  primaryKey,
} from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityKeys";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { slotId } from "../../../domain/slots/buildSlot";

describe("R7.2 / AP-01 courtDate builds the partition key", () => {
  it("joins the court ID and the London date with #", () => {
    expect(courtDate(CourtId.of("highbury-tennis"), LondonDate.parse("2026-12-27"))).toBe(
      "highbury-tennis#2026-12-27",
    );
  });

  it("keeps digits and hyphens of the court ID as they are", () => {
    expect(courtDate(CourtId.of("court-2-b"), LondonDate.parse("2027-01-03"))).toBe("court-2-b#2027-01-03");
  });
});

describe("R7.2 parseCourtDate reads a partition key back", () => {
  it("returns the court ID and date it was built from", () => {
    const parsed: { courtId: CourtId; date: LondonDate } = parseCourtDate("highbury-tennis#2026-12-27");
    expect(parsed.courtId.value).toBe("highbury-tennis");
    expect(parsed.date.toString()).toBe("2026-12-27");
  });

  // Every rejected value is something toItem can't have written, so reading one means the item is bad (rule 3).
  it.each([
    ["no separator", "highbury-tennis"],
    ["an empty court ID", "#2026-12-27"],
    ["an empty date", "highbury-tennis#"],
    ["an invalid court ID", "Highbury#2026-12-27"],
    ["an invalid date", "highbury-tennis#2026-02-30"],
    ["a non-strict date", "highbury-tennis#2026-2-1"],
    ["a third part", "highbury-tennis#2026-12-27#10:00"],
    ["the empty string", ""],
  ])("rejects %s (%j) with ValidationError", (_: string, value: string) => {
    expect(() => parseCourtDate(value)).toThrow(ValidationError);
  });
});

describe("R7.2 / AP-02 primaryKey builds the item key of a slot", () => {
  it("is exactly courtDate and startTime", () => {
    expect(primaryKey(slotId("10:00"))).toStrictEqual({
      courtDate: "highbury-tennis#2026-12-27",
      startTime: "10:00",
    });
  });

  it("uses the slot's own court and date", () => {
    expect(primaryKey(slotId("07:30", "court-2-b", "2027-01-03"))).toStrictEqual({
      courtDate: "court-2-b#2027-01-03",
      startTime: "07:30",
    });
  });
});
