import { CourtId } from "../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { SlotId } from "../../../../src/domain/slots/SlotId";

const COURT: CourtId = CourtId.of("highbury-tennis");
const DATE: LondonDate = LondonDate.parse("2026-12-27");

describe("R3.6 SlotId formats as <courtId>#<YYYY-MM-DD>#<HH:mm>", () => {
  it("formats the design's example", () => {
    expect(SlotId.of(COURT, DATE, "10:00").toString()).toBe("highbury-tennis#2026-12-27#10:00");
  });

  it("keeps its parts", () => {
    const id: SlotId = SlotId.of(COURT, DATE, "07:30");
    expect(id.courtId.equals(COURT)).toBe(true);
    expect(id.date.equals(DATE)).toBe(true);
    expect(id.startTime).toBe("07:30");
  });
});

describe("R3.5 SlotId.of accepts only HH:mm start times from 00:00 to 23:59", () => {
  const valid: readonly string[] = ["00:00", "07:30", "10:00", "23:59"];
  it.each(valid)("accepts %j", (startTime: string) => {
    expect(SlotId.of(COURT, DATE, startTime).startTime).toBe(startTime);
  });

  // Out-of-range hours and minutes, unpadded hours, seconds, missing colon, whitespace and non-digits. The start
  // time is part of the stored sort key and the dedupe key, so loose formats would create duplicate slots.
  const invalid: readonly string[] = ["24:00", "10:60", "9:00", "10:00:00", "1000", " 10:00", "10:00 ", "ab:cd", ""];
  it.each(invalid)("rejects %j with a ValidationError", (startTime: string) => {
    expect(() => SlotId.of(COURT, DATE, startTime)).toThrow(ValidationError);
  });
});

describe("SlotId equality", () => {
  const id: SlotId = SlotId.of(COURT, DATE, "10:00");

  it("is equal to a distinct instance with the same parts", () => {
    expect(id.equals(SlotId.of(CourtId.of("highbury-tennis"), LondonDate.parse("2026-12-27"), "10:00"))).toBe(true);
  });

  it("differs when any one part differs", () => {
    expect(id.equals(SlotId.of(CourtId.of("clissold-park"), DATE, "10:00"))).toBe(false);
    expect(id.equals(SlotId.of(COURT, LondonDate.parse("2026-12-28"), "10:00"))).toBe(false);
    expect(id.equals(SlotId.of(COURT, DATE, "11:00"))).toBe(false);
  });
});
