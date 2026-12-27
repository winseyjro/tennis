// The S02 catalogue data (D1, amended by D33). This test changes deliberately when S05 adds courts.
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { COURTS } from "../../../../src/domain/courts/courts";

describe("R3.1 COURTS holds exactly the highbury-tennis and tennis-court-outdoor Better courts", () => {
  it("has two courts, in order, both at islington-tennis-centre with their own activity slugs", () => {
    expect(COURTS.map((court: Court) => ({ id: court.id.value, venue: court.venue }))).toEqual([
      {
        id: "highbury-tennis",
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "highbury-tennis" },
      },
      {
        id: "tennis-court-outdoor",
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tennis-court-outdoor" },
      },
    ]);
  });

  it("gives every court a non-empty display name", () => {
    for (const court of COURTS) {
      expect(court.displayName.trim()).not.toBe("");
    }
  });

  it("builds a valid CourtCatalogue", () => {
    expect(new CourtCatalogue(COURTS).all()).toEqual(COURTS);
  });
});
