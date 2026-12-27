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

// S03 criteria are prefixed "S03" because the S02 cases above use S02's requirement numbers.
// S04's NotificationHistory mapper reads stored slotIds back with parse, so the format stays defined only here.
describe("S03 R2.2 SlotId.parse is the inverse of toString", () => {
  it.each([
    ["highbury-tennis", "2026-12-27", "10:00"],
    ["tennis-court-outdoor", "2026-11-13", "07:30"],
    ["a", "2024-02-29", "00:00"],
    ["court-9", "2027-10-31", "23:59"],
  ] as const)("round trips %s on %s at %s", (court: string, date: string, startTime: string) => {
    const original: SlotId = SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime);
    const parsed: SlotId = SlotId.parse(original.toString());
    expect(parsed.equals(original)).toBe(true);
    expect(parsed.toString()).toBe(original.toString());
  });

  const invalid: ReadonlyArray<readonly [label: string, value: string]> = [
    ["a missing start time", "highbury-tennis#2026-12-27"],
    ["a missing court", "#2026-12-27#10:00"],
    ["an empty start time", "highbury-tennis#2026-12-27#"],
    ["an extra # part", "highbury-tennis#2026-12-27#10:00#x"],
    ["an extra # inside the court", "highbury#tennis#2026-12-27#10:00"],
    ["a bad court ID", "Highbury_Tennis#2026-12-27#10:00"],
    ["a date that doesn't exist", "highbury-tennis#2026-02-30#10:00"],
    ["hour 24", "highbury-tennis#2026-12-27#24:00"],
    ["an unpadded hour", "highbury-tennis#2026-12-27#9:00"],
    ["an empty string", ""],
  ];

  it.each(invalid)("rejects %s (%j) with a ValidationError", (_label: string, value: string) => {
    expect(() => SlotId.parse(value)).toThrow(ValidationError);
  });
});

// startHour is the one place a start time becomes an hour (D4): a 10:30 slot counts as hour 10 for matching.
describe("S03 R2.3 SlotId.startHour is the hour of the start time", () => {
  it.each([
    ["00:00", 0],
    ["07:30", 7],
    ["10:30", 10],
    ["23:59", 23],
  ] as const)("%s gives %i", (startTime: string, expected: number) => {
    expect(SlotId.of(COURT, DATE, startTime).startHour()).toBe(expected);
  });
});
