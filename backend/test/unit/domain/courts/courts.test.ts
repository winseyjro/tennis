// The catalogue data: S02's two courts (D1, amended by D33), the third Better court S05 adds (S05 R2.1, R2.2) and the
// five ClubSpark venues S12 adds (S12 R2, design D10). This test changes deliberately whenever the catalogue does.
import type { ClubSparkVenue, Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { COURTS } from "../../../../src/domain/courts/courts";

const LTA_PLAY_PREFIX: string = "https://www.lta.org.uk/play/book-a-tennis-court/courts/";

/** Each catalogue venue's `VenueID` from `GetSettings` (S12 design D10, investigation I15 and I19). */
const VENUE_IDS: Readonly<Record<string, string>> = {
  brockwellpark: "03a2d315-2b9a-411d-8891-1bfde4cb4cf3",
  ClaphamCommon: "2fb20762-62d1-4fc7-961c-f4404d4d1ae8",
  FinsburyPark: "422ffc17-2283-483d-8ec3-65f7fda31a05",
  VictoriaParkTennis: "ad10232d-557e-49d8-a9fe-33cfa275be15",
  WimbledonPark: "b1a2dc34-d3b5-4b01-930e-bbd9c40b2464",
};

/** Battersea Park's `VenueID` (fixtures/clubspark/settings-battersea.json), for R2.6. */
const BATTERSEA_VENUE_ID: string = "b2eed0a9-2cf4-4d9d-95b8-46248117c9ba";

function clubSparkCourts(): { readonly court: Court; readonly venue: ClubSparkVenue }[] {
  const found: { readonly court: Court; readonly venue: ClubSparkVenue }[] = [];
  for (const court of COURTS) {
    if (court.venue.system === "clubspark") found.push({ court, venue: court.venue });
  }
  return found;
}

// S12 changes the S05 block (S12 R14.6 allows it), because the catalogue now holds eight courts.
describe("R3.1 / S05 R2.1, R2.2 / S12 R2.1, R2.2, R2.3 COURTS holds the three Better courts, then the five ClubSpark courts", () => {
  it("has three courts, in order, with their display names, days ahead and venues", () => {
    expect(
      COURTS.map((court: Court) => ({
        id: court.id.value,
        displayName: court.displayName,
        daysAhead: court.daysAhead,
        venue: court.venue,
      })),
    ).toEqual([
      {
        id: "highbury-tennis",
        displayName: "Highbury Fields Tennis",
        daysAhead: 6,
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "highbury-tennis" },
      },
      {
        id: "tennis-court-outdoor",
        displayName: "Islington Outdoor Tennis",
        daysAhead: 6,
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tennis-court-outdoor" },
      },
      {
        id: "tufnell-park-tennis",
        displayName: "Tufnell Park Tennis",
        daysAhead: 6,
        venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tufnell-park-tennis" },
      },
      // The five ClubSpark courts are withheld from COURTS (Cloudflare challenges AWS IPs).
      // {
      //   id: "brockwell-park-tennis",
      //   displayName: "Brockwell Park Tennis",
      //   daysAhead: 7,
      //   venue: {
      //     system: "clubspark",
      //     venueIdentifier: "brockwellpark",
      //     advancedBookingDays: 7,
      //     releaseMinute: 1200,
      //     bookingPageUrl: `${LTA_PLAY_PREFIX}brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/`,
      //   },
      // },
      // {
      //   id: "clapham-common-tennis",
      //   displayName: "Clapham Common Tennis",
      //   daysAhead: 7,
      //   venue: {
      //     system: "clubspark",
      //     venueIdentifier: "ClaphamCommon",
      //     advancedBookingDays: 7,
      //     releaseMinute: 1200,
      //     bookingPageUrl: `${LTA_PLAY_PREFIX}clapham-common_2fb20762-62d1-4fc7-961c-f4404d4d1ae8/`,
      //   },
      // },
      // {
      //   id: "finsbury-park-tennis",
      //   displayName: "Finsbury Park Tennis",
      //   daysAhead: 7,
      //   venue: {
      //     system: "clubspark",
      //     venueIdentifier: "FinsburyPark",
      //     advancedBookingDays: 7,
      //     releaseMinute: 0,
      //     bookingPageUrl: `${LTA_PLAY_PREFIX}finsbury-park_422ffc17-2283-483d-8ec3-65f7fda31a05/`,
      //   },
      // },
      // {
      //   id: "victoria-park-tennis",
      //   displayName: "Victoria Park Tennis",
      //   daysAhead: 7,
      //   venue: {
      //     system: "clubspark",
      //     venueIdentifier: "VictoriaParkTennis",
      //     advancedBookingDays: 7,
      //     releaseMinute: 0,
      //     bookingPageUrl: `${LTA_PLAY_PREFIX}victoria-park-tennis-courts_ad10232d-557e-49d8-a9fe-33cfa275be15/`,
      //   },
      // },
      // {
      //   id: "wimbledon-park-tennis",
      //   displayName: "Wimbledon Park Tennis",
      //   daysAhead: 8,
      //   venue: {
      //     system: "clubspark",
      //     venueIdentifier: "WimbledonPark",
      //     advancedBookingDays: 8,
      //     releaseMinute: 1320,
      //     bookingPageUrl: `${LTA_PLAY_PREFIX}wimbledon-park_b1a2dc34-d3b5-4b01-930e-bbd9c40b2464/`,
      //   },
      // },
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

describe("S12 R2.4 every ClubSpark court's window, release minute and booking page are consistent", () => {
  it("has no ClubSpark courts to check while they are withheld", () => {
    expect(clubSparkCourts()).toHaveLength(0);
  });

  it("checks up to the newest bookable day: daysAhead is advancedBookingDays, or 7 when that is 0", () => {
    for (const { court, venue } of clubSparkCourts()) {
      const expected: number = venue.advancedBookingDays === 0 ? 7 : venue.advancedBookingDays;
      expect({ id: court.id.value, daysAhead: court.daysAhead }).toEqual({ id: court.id.value, daysAhead: expected });
    }
  });

  it("gives every releaseMinute as a whole minute of the day, 0 to 1439", () => {
    for (const { court, venue } of clubSparkCourts()) {
      expect({ id: court.id.value, integer: Number.isInteger(venue.releaseMinute) }).toEqual({
        id: court.id.value,
        integer: true,
      });
      expect(venue.releaseMinute).toBeGreaterThanOrEqual(0);
      expect(venue.releaseMinute).toBeLessThanOrEqual(1439);
    }
  });

  it("links every venue to its LTA Play page, whose path ends with the venue's VenueID", () => {
    for (const { venue } of clubSparkCourts()) {
      const venueId: string | undefined = VENUE_IDS[venue.venueIdentifier];
      expect(venueId).toBeDefined();
      expect(venue.bookingPageUrl.startsWith(LTA_PLAY_PREFIX)).toBe(true);
      expect(venue.bookingPageUrl.endsWith(`_${venueId ?? ""}/`)).toBe(true);
    }
  });
});

describe("S12 R2.5 every court's daysAhead is a whole number from 0 to 14", () => {
  it("holds for each of the eight courts", () => {
    for (const court of COURTS) {
      expect({ id: court.id.value, integer: Number.isInteger(court.daysAhead) }).toEqual({
        id: court.id.value,
        integer: true,
      });
      expect(court.daysAhead).toBeGreaterThanOrEqual(0);
      expect(court.daysAhead).toBeLessThanOrEqual(14);
    }
  });
});

// Battersea's Guest window doesn't match what its users get, and Hyde Park's identifier returns 500 (D10, I16, I19).
describe("S12 R2.6 COURTS holds neither Battersea Park nor Hyde Park", () => {
  it("has no court whose ID, display name, venue identifier or booking page names either park", () => {
    for (const court of COURTS) {
      const venueText: string =
        court.venue.system === "clubspark"
          ? `${court.venue.venueIdentifier} ${court.venue.bookingPageUrl}`
          : `${court.venue.venueSlug} ${court.venue.activitySlug}`;
      const text: string = `${court.id.value} ${court.displayName} ${venueText}`.replace(/[\s_-]/g, "").toLowerCase();
      expect(text).not.toContain("battersea");
      expect(text).not.toContain("hydepark");
      expect(text).not.toContain(BATTERSEA_VENUE_ID.replace(/-/g, ""));
    }
  });
});
