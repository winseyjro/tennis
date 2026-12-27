import { CourtId } from "../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../src/domain/shared/errors";

describe("R3.4 CourtId.of accepts 1–64 lowercase letters, digits and hyphens", () => {
  const valid: readonly string[] = ["highbury-tennis", "a", "court-1", "0", "a".repeat(64)];

  it.each(valid)("accepts %j", (value: string) => {
    const id: CourtId = CourtId.of(value);
    expect(id.value).toBe(value);
    expect(id.toString()).toBe(value);
  });

  // Each value breaks exactly one rule: length, case, or the allowed alphabet. "#" matters most, because the
  // CourtAvailability key `courtDate` joins court ID and date with it.
  const invalid: readonly string[] = [
    "",
    "a".repeat(65),
    "Highbury-tennis",
    "highbury_tennis",
    "highbury tennis",
    "highbury#tennis",
    "café",
    " highbury-tennis",
  ];

  it.each(invalid)("rejects %j with a ValidationError", (value: string) => {
    expect(() => CourtId.of(value)).toThrow(ValidationError);
  });
});

describe("CourtId equality", () => {
  it("is equal for the same value and not equal for a different one", () => {
    expect(CourtId.of("highbury-tennis").equals(CourtId.of("highbury-tennis"))).toBe(true);
    expect(CourtId.of("highbury-tennis").equals(CourtId.of("clissold-park"))).toBe(false);
  });
});
