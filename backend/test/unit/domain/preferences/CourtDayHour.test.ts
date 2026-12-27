import { CourtId } from "../../../../src/domain/courts/CourtId";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { SlotId } from "../../../../src/domain/slots/SlotId";

const HIGHBURY: CourtId = CourtId.of("highbury-tennis");

describe("R4.1 CourtDayHour.of accepts day 0-6 and hour 0-23", () => {
  it.each([
    [0, 0],
    [0, 23],
    [6, 9],
    [3, 12],
  ] as const)("accepts day %d, hour %d and keeps its parts", (day: number, hour: number) => {
    const key: CourtDayHour = CourtDayHour.of(HIGHBURY, day, hour);
    expect(key.courtId.equals(HIGHBURY)).toBe(true);
    expect(key.day).toBe(day);
    expect(key.hour).toBe(hour);
  });

  it.each([
    ["day -1", -1, 10],
    ["day 7", 7, 10],
    ["a fractional day", 1.5, 10],
    ["a NaN day", Number.NaN, 10],
    ["hour -1", 0, -1],
    ["hour 24", 0, 24],
    ["a fractional hour", 0, 10.5],
    ["a NaN hour", 0, Number.NaN],
  ] as const)("rejects %s with a ValidationError", (_label: string, day: number, hour: number) => {
    expect(() => CourtDayHour.of(HIGHBURY, day, hour)).toThrow(ValidationError);
  });

  // `of` takes a CourtId, so a bad court ID is rejected by CourtId.of before it gets here; parse (R4.3) checks the
  // court part of a string through CourtId.of.
  it("can't be built from a court ID that fails CourtId.of", () => {
    expect(() => CourtDayHour.of(CourtId.of("Highbury Tennis"), 0, 10)).toThrow(ValidationError);
  });
});

describe("R4.2 CourtDayHour formats as <courtId>#<day>#<hour> without leading zeros", () => {
  it.each([
    [0, 10, "highbury-tennis#0#10"],
    [6, 9, "highbury-tennis#6#9"],
    [3, 0, "highbury-tennis#3#0"],
    [5, 23, "highbury-tennis#5#23"],
  ] as const)("formats day %d, hour %d as %s", (day: number, hour: number, expected: string) => {
    expect(CourtDayHour.of(HIGHBURY, day, hour).toString()).toBe(expected);
  });
});

describe("R4.3 CourtDayHour.parse is the inverse of toString", () => {
  it.each([
    ["highbury-tennis", 0, 10],
    ["highbury-tennis", 6, 9],
    ["tennis-court-outdoor", 3, 0],
    ["a", 5, 23],
  ] as const)("round trips %s, day %d, hour %d", (court: string, day: number, hour: number) => {
    const original: CourtDayHour = CourtDayHour.of(CourtId.of(court), day, hour);
    const parsed: CourtDayHour = CourtDayHour.parse(original.toString());
    expect(parsed.equals(original)).toBe(true);
    expect(parsed.toString()).toBe(original.toString());
  });

  // Only toString's own spelling is accepted, so each key has one string form: "#0#09" and "#0#9" would otherwise
  // be two subscription rows for the same court-day-hour. "1e1" and "+1" are numbers to Number() but not keys.
  it.each([
    ["a leading-zero hour", "highbury-tennis#0#09"],
    ["a leading-zero day", "highbury-tennis#00#10"],
    ["day 7", "highbury-tennis#7#10"],
    ["a negative day", "highbury-tennis#-1#10"],
    ["hour 24", "highbury-tennis#0#24"],
    ["a fractional hour", "highbury-tennis#0#1.5"],
    ["an exponent hour", "highbury-tennis#0#1e1"],
    ["a signed hour", "highbury-tennis#0#+1"],
    ["a space in the day", "highbury-tennis# 0#10"],
    ["an empty hour", "highbury-tennis#0#"],
    ["an empty court", "#0#10"],
    ["a bad court ID", "Highbury#0#10"],
    ["a missing hour", "highbury-tennis#0"],
    ["only a court", "highbury-tennis"],
    ["an extra part", "highbury-tennis#0#10#1"],
    ["a slot ID", "highbury-tennis#2026-12-27#10:00"],
    ["the empty string", ""],
  ] as const)("rejects %s (%j) with a ValidationError", (_label: string, value: string) => {
    expect(() => CourtDayHour.parse(value)).toThrow(ValidationError);
  });
});

describe("R4.4 CourtDayHour.fromSlot uses the slot's London weekday and start hour", () => {
  it.each([
    // The requirement's example: 2026-12-27 is a Sunday, and 10:30 is hour 10 (D4).
    ["highbury-tennis#2026-12-27#10:30", "highbury-tennis#0#10"],
    ["highbury-tennis#2026-12-27#00:00", "highbury-tennis#0#0"],
    ["highbury-tennis#2026-12-26#23:59", "highbury-tennis#6#23"],
    ["tennis-court-outdoor#2026-11-13#07:00", "tennis-court-outdoor#5#7"],
    // Clock-change Sundays (D5): the wall-clock start time gives the hour, so no offset can move it.
    ["highbury-tennis#2026-03-29#01:30", "highbury-tennis#0#1"],
    ["highbury-tennis#2026-10-25#01:30", "highbury-tennis#0#1"],
    ["highbury-tennis#2027-03-28#02:00", "highbury-tennis#0#2"],
    ["highbury-tennis#2027-10-31#00:30", "highbury-tennis#0#0"],
  ] as const)("%s gives %s", (slotId: string, expected: string) => {
    expect(CourtDayHour.fromSlot(SlotId.parse(slotId)).toString()).toBe(expected);
  });

  it("keeps the slot's court ID", () => {
    const key: CourtDayHour = CourtDayHour.fromSlot(SlotId.parse("highbury-tennis#2026-12-27#10:30"));
    expect(key.courtId.equals(HIGHBURY)).toBe(true);
    expect(key.day).toBe(0);
    expect(key.hour).toBe(10);
  });
});

describe("R4.5 CourtDayHour equality", () => {
  const key: CourtDayHour = CourtDayHour.of(HIGHBURY, 0, 10);

  it("is equal to a distinct instance with the same parts", () => {
    expect(key.equals(CourtDayHour.of(CourtId.of("highbury-tennis"), 0, 10))).toBe(true);
  });

  it("differs when any one part differs", () => {
    expect(key.equals(CourtDayHour.of(CourtId.of("tennis-court-outdoor"), 0, 10))).toBe(false);
    expect(key.equals(CourtDayHour.of(HIGHBURY, 1, 10))).toBe(false);
    expect(key.equals(CourtDayHour.of(HIGHBURY, 0, 11))).toBe(false);
  });
});
