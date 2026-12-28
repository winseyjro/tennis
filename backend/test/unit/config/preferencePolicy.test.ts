import * as preferencePolicy from "../../../src/config/preferencePolicy";
import { MAX_COURTS, MAX_SUBSCRIPTION_ROWS } from "../../../src/config/preferencePolicy";

// The caps are defined once here (D14); composition/savePreferences.ts builds the policy object from them next to
// the catalogue, so config/ holds only values.

describe("R7.5 preference policy caps", () => {
  it("MAX_COURTS is 10", () => {
    expect(MAX_COURTS).toBe(10);
  });

  // With the three catalogue courts, 3 × 17 hours = 51 rows already passes this cap, so it is the one that can bite
  // today.
  it("MAX_SUBSCRIPTION_ROWS is 50", () => {
    expect(MAX_SUBSCRIPTION_ROWS).toBe(50);
  });

  it("the module exports the two caps and nothing else", () => {
    expect(Object.keys(preferencePolicy).sort()).toEqual(["MAX_COURTS", "MAX_SUBSCRIPTION_ROWS"]);
  });
});
