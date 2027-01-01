// Tests build their own catalogues instead of using COURTS, so they keep working when S05 adds courts.
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../src/domain/shared/errors";

function betterCourt(id: string): Court {
  return {
    id: CourtId.of(id),
    displayName: `Court ${id}`,
    venue: { system: "better", venueSlug: `${id}-venue`, activitySlug: id },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };
}

describe("CourtCatalogue.all and get", () => {
  const first: Court = betterCourt("court-a");
  const second: Court = betterCourt("court-b");
  const catalogue: CourtCatalogue = new CourtCatalogue([first, second]);

  it("all() returns every court in the order given", () => {
    expect(catalogue.all()).toEqual([first, second]);
  });

  it("get() returns the court with an equal ID, not only the same instance", () => {
    expect(catalogue.get(CourtId.of("court-b"))).toBe(second);
  });
});

describe("R3.2 CourtCatalogue.get rejects a court ID that isn't in the catalogue", () => {
  it("throws a ValidationError whose message names the ID", () => {
    const catalogue: CourtCatalogue = new CourtCatalogue([betterCourt("court-a")]);
    const get = (): Court => catalogue.get(CourtId.of("court-z"));
    expect(get).toThrow(ValidationError);
    expect(get).toThrow(/court-z/);
  });
});

describe("R3.3 CourtCatalogue rejects duplicate court IDs", () => {
  it("throws a ValidationError when two courts share an ID", () => {
    expect(() => new CourtCatalogue([betterCourt("court-a"), betterCourt("court-a")])).toThrow(ValidationError);
  });
});

// S03 criteria are prefixed "S03" because the S02 cases above use S02's requirement numbers.
// Preferences.create collects every unknown court and EmailComposer falls back to the ID, so neither can use get().
describe("S03 R2.4 CourtCatalogue.find returns the court or undefined without throwing", () => {
  const first: Court = betterCourt("court-a");
  const second: Court = betterCourt("court-b");
  const catalogue: CourtCatalogue = new CourtCatalogue([first, second]);

  it("returns the court with an equal ID, not only the same instance", () => {
    expect(catalogue.find(CourtId.of("court-b"))).toBe(second);
  });

  it("returns undefined for an ID not in the catalogue", () => {
    expect(() => catalogue.find(CourtId.of("court-z"))).not.toThrow();
    expect(catalogue.find(CourtId.of("court-z"))).toBeUndefined();
  });

  it("returns undefined for any ID in an empty catalogue", () => {
    expect(new CourtCatalogue([]).find(CourtId.of("court-a"))).toBeUndefined();
  });
});
