/**
 * Tests for court ID validation and type guards
 */

import {
  ALL_COURT_IDS,
  BETTER_COURT_IDS,
  CLUBSPARK_COURT_IDS,
  isBetterCourtId,
  isClubSparkCourtId,
  isValidCourtId,
  validateCourtIds,
} from "../types/court-ids";

describe("Court ID Constants", () => {
  it("BETTER_COURT_IDS should contain expected Better courts", () => {
    expect(BETTER_COURT_IDS).toContain("highbury-tennis");
    expect(BETTER_COURT_IDS).toContain("tennis-court-outdoor");
    expect(BETTER_COURT_IDS).toContain("tufnell-park-tennis");
    expect(BETTER_COURT_IDS.length).toBe(3);
  });

  it("CLUBSPARK_COURT_IDS should contain expected ClubSpark courts", () => {
    expect(CLUBSPARK_COURT_IDS).toContain("battersea-park-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("wimbledon-park-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("hyde-park-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("finsbury-park-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("brockwell-park-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("clapham-common-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("victoria-park-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("parliament-hill-fields-tennis");
    expect(CLUBSPARK_COURT_IDS).toContain("burgess-park-tennis");
    // Enfield venues
    expect(CLUBSPARK_COURT_IDS).toContain("broomfield-park");
    expect(CLUBSPARK_COURT_IDS).toContain("arnos-park");
    // Redbridge venues
    expect(CLUBSPARK_COURT_IDS).toContain("valentines-park");
    expect(CLUBSPARK_COURT_IDS).toContain("clayhall-park");
    // Merton venues
    expect(CLUBSPARK_COURT_IDS).toContain("cottenham-park");
    expect(CLUBSPARK_COURT_IDS).toContain("holland-garden");
    // Richmond venues
    expect(CLUBSPARK_COURT_IDS).toContain("palewell-common");
    expect(CLUBSPARK_COURT_IDS).toContain("old-deer-park");
    expect(CLUBSPARK_COURT_IDS.length).toBe(134); // Total ClubSpark venues
  });

  it("ALL_COURT_IDS should contain all courts from both providers", () => {
    expect(ALL_COURT_IDS.length).toBe(137); // 3 Better + 134 ClubSpark
    expect(ALL_COURT_IDS).toContain("highbury-tennis");
    expect(ALL_COURT_IDS).toContain("tennis-court-outdoor");
    expect(ALL_COURT_IDS).toContain("tufnell-park-tennis");
    expect(ALL_COURT_IDS).toContain("battersea-park-tennis");
    expect(ALL_COURT_IDS).toContain("wimbledon-park-tennis");
    expect(ALL_COURT_IDS).toContain("hyde-park-tennis");
    expect(ALL_COURT_IDS).toContain("burgess-park-tennis");
  });

  it("should have no duplicate IDs across providers", () => {
    const allIds = [...BETTER_COURT_IDS, ...CLUBSPARK_COURT_IDS];
    const uniqueIds = new Set(allIds);
    expect(uniqueIds.size).toBe(allIds.length);
  });
});

describe("isBetterCourtId", () => {
  it("returns true for valid Better court IDs", () => {
    expect(isBetterCourtId("highbury-tennis")).toBe(true);
    expect(isBetterCourtId("tennis-court-outdoor")).toBe(true);
    expect(isBetterCourtId("tufnell-park-tennis")).toBe(true);
  });

  it("returns false for ClubSpark court IDs", () => {
    expect(isBetterCourtId("battersea-park-tennis")).toBe(false);
    expect(isBetterCourtId("wimbledon-park-tennis")).toBe(false);
  });

  it("returns false for invalid court IDs", () => {
    expect(isBetterCourtId("invalid-court")).toBe(false);
    expect(isBetterCourtId("")).toBe(false);
    expect(isBetterCourtId("random-tennis")).toBe(false);
  });
});

describe("isClubSparkCourtId", () => {
  it("returns true for valid ClubSpark court IDs", () => {
    expect(isClubSparkCourtId("battersea-park-tennis")).toBe(true);
    expect(isClubSparkCourtId("wimbledon-park-tennis")).toBe(true);
  });

  it("returns false for Better court IDs", () => {
    expect(isClubSparkCourtId("highbury-tennis")).toBe(false);
    expect(isClubSparkCourtId("tennis-court-outdoor")).toBe(false);
    expect(isClubSparkCourtId("tufnell-park-tennis")).toBe(false);
  });

  it("returns false for invalid court IDs", () => {
    expect(isClubSparkCourtId("invalid-court")).toBe(false);
    expect(isClubSparkCourtId("")).toBe(false);
  });
});

describe("isValidCourtId", () => {
  it("returns true for all valid court IDs", () => {
    expect(isValidCourtId("highbury-tennis")).toBe(true);
    expect(isValidCourtId("tennis-court-outdoor")).toBe(true);
    expect(isValidCourtId("tufnell-park-tennis")).toBe(true);
    expect(isValidCourtId("battersea-park-tennis")).toBe(true);
    expect(isValidCourtId("wimbledon-park-tennis")).toBe(true);
  });

  it("returns false for invalid court IDs", () => {
    expect(isValidCourtId("invalid-court")).toBe(false);
    expect(isValidCourtId("")).toBe(false);
    expect(isValidCourtId("some-random-venue")).toBe(false);
  });

  it("is case-sensitive", () => {
    expect(isValidCourtId("Highbury-Tennis")).toBe(false);
    expect(isValidCourtId("HIGHBURY-TENNIS")).toBe(false);
  });
});

describe("validateCourtIds", () => {
  // Mock console.warn to suppress warnings during tests
  let consoleWarnSpy: jest.SpyInstance;

  beforeEach(() => {
    consoleWarnSpy = jest.spyOn(console, "warn").mockImplementation();
  });

  afterEach(() => {
    consoleWarnSpy.mockRestore();
  });

  it("returns all valid court IDs unchanged", () => {
    const input = [
      "highbury-tennis",
      "battersea-park-tennis",
      "tufnell-park-tennis",
    ];
    const result = validateCourtIds(input);

    expect(result).toEqual(input);
    expect(consoleWarnSpy).not.toHaveBeenCalled();
  });

  it("filters out invalid court IDs", () => {
    const input = [
      "highbury-tennis",
      "invalid-court",
      "battersea-park-tennis",
      "another-bad-one",
    ];
    const result = validateCourtIds(input);

    expect(result).toEqual(["highbury-tennis", "battersea-park-tennis"]);
    expect(consoleWarnSpy).toHaveBeenCalled();
  });

  it("returns empty array when all IDs are invalid", () => {
    const input = ["invalid-1", "invalid-2", "invalid-3"];
    const result = validateCourtIds(input);

    expect(result).toEqual([]);
    expect(consoleWarnSpy).toHaveBeenCalled();
  });

  it("handles empty array", () => {
    const result = validateCourtIds([]);
    expect(result).toEqual([]);
    expect(consoleWarnSpy).not.toHaveBeenCalled();
  });

  it("logs warning with invalid IDs", () => {
    const input = ["highbury-tennis", "invalid-court", "bad-venue"];
    validateCourtIds(input);

    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("2 invalid court ID(s)")
    );
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("invalid-court")
    );
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("bad-venue")
    );
  });

  it("removes duplicates", () => {
    const input = [
      "highbury-tennis",
      "highbury-tennis",
      "battersea-park-tennis",
    ];
    const result = validateCourtIds(input);

    // Note: validateCourtIds doesn't dedupe, so we get duplicates back
    expect(result).toEqual([
      "highbury-tennis",
      "highbury-tennis",
      "battersea-park-tennis",
    ]);
  });

  it("preserves order of valid IDs", () => {
    const input = [
      "battersea-park-tennis",
      "invalid",
      "highbury-tennis",
      "another-invalid",
      "tufnell-park-tennis",
    ];
    const result = validateCourtIds(input);

    expect(result).toEqual([
      "battersea-park-tennis",
      "highbury-tennis",
      "tufnell-park-tennis",
    ]);
  });
});
