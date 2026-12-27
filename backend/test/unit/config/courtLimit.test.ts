import { COURT_LIMIT } from "../../../src/config/courtLimit";
import { COURTS } from "../../../src/domain/courts/courts";

// Nothing at runtime reads COURT_LIMIT (D5): this test is the guard. Adding a court past the limit fails verify, so
// the worker cost estimate is redone before the limit is raised.

/** The failure message for a catalogue over the limit, or undefined when the catalogue fits. */
function courtLimitProblem(size: number, limit: number): string | undefined {
  return size > limit
    ? `COURTS holds ${size} courts, more than COURT_LIMIT ${limit}: redo the worker cost estimate (INFRASTRUCTURE.md §6.4) before raising the limit`
    : undefined;
}

describe("R2.3 COURT_LIMIT", () => {
  it("is 8", () => {
    expect(COURT_LIMIT).toBe(8);
  });
});

describe("R2.4 COURTS holds no more courts than COURT_LIMIT", () => {
  it("the catalogue fits the limit", () => {
    // Comparing the helper's result to undefined makes a failure print the message naming both numbers.
    expect(courtLimitProblem(COURTS.length, COURT_LIMIT)).toBeUndefined();
  });

  it("the failure message names the catalogue size and the limit, and a catalogue at the limit passes", () => {
    const message: string | undefined = courtLimitProblem(9, 8);
    expect(message).toBe(
      "COURTS holds 9 courts, more than COURT_LIMIT 8: redo the worker cost estimate (INFRASTRUCTURE.md §6.4) before raising the limit",
    );
    expect(message).toContain("9 courts");
    expect(message).toContain("COURT_LIMIT 8");
    expect(courtLimitProblem(8, 8)).toBeUndefined();
  });
});
