// The catalogue data: S02's two courts (D1, amended by D33) and the third Better court S05 adds (S05 R2.1, R2.2).
// This test changes deliberately whenever the catalogue does.
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { COURTS } from "../../../../src/domain/courts/courts";

// S05 renames the S02 R3.1 block (R13.9 allows it), because the catalogue now holds three courts.
describe("R3.1 / S05 R2.1, R2.2 COURTS holds exactly the highbury-tennis, tennis-court-outdoor and tufnell-park-tennis Better courts", () => {
  it("has three courts, in order, all at islington-tennis-centre with their own activity slugs", () => {
    expect(COURTS.map((court: Court) => ({ id: court.id.value, venue: court.venue }))).toEqual([
      {
        id: "highbury-tennis",
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "highbury-tennis" },
      },
      {
        id: "tennis-court-outdoor",
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tennis-court-outdoor" },
      },
      {
        id: "tufnell-park-tennis",
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tufnell-park-tennis" },
      },
    ]);
  });

  it("displays tufnell-park-tennis as Tufnell Park Tennis, as in docs/reference/COURT_CONFIGURATION.md", () => {
    const tufnell: Court | undefined = COURTS.find((court: Court) => court.id.value === "tufnell-park-tennis");
    expect(tufnell?.displayName).toBe("Tufnell Park Tennis");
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
