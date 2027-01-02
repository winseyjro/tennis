// The catalogue data: S02's two courts (D1, amended by D33), the third Better court S05 adds (S05 R2.1, R2.2) and the
// five ClubSpark venues S12 adds (S12 R2, design D10). This test changes deliberately whenever the catalogue does.
import * as fc from "fast-check";
import type {
  ClubSparkVenue,
  Court,
} from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { COURTS } from "../../../../src/domain/courts/courts";
import { buildListCourts } from "../../../../src/composition/listCourts";
import { CourtsResponse } from "@tennis/api-contracts";

const LTA_PLAY_PREFIX: string =
  "https://www.lta.org.uk/play/book-a-tennis-court/courts/";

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

function clubSparkCourts(): {
  readonly court: Court;
  readonly venue: ClubSparkVenue;
}[] {
  const found: { readonly court: Court; readonly venue: ClubSparkVenue }[] = [];
  for (const court of COURTS) {
    if (court.venue.system === "clubspark")
      found.push({ court, venue: court.venue });
  }
  return found;
}

// S12 changes the S05 block (S12 R14.6 allows it), because the catalogue now holds eight courts.
describe("R3.1 / S05 R2.1, R2.2 / S12 R2.1, R2.2, R2.3 COURTS holds the three Better courts, then the five ClubSpark courts", () => {
  it("has three courts, in order, with their display names, days ahead and venues", () => {
    expect(
      COURTS.slice(0, 3).map((court: Court) => ({
        id: court.id.value,
        displayName: court.displayName,
        daysAhead: court.daysAhead,
        venue: court.venue,
      })),
    ).toEqual([
      {
        id: "highbury-tennis",
        displayName: "Highbury Fields Tennis",
        daysAhead: 5, // S19: 5 days, plus a 6th from the 22:00 run (extraDayFrom)
        venue: {
          system: "better",
          venueSlug: "islington-tennis-centre",
          activitySlug: "highbury-tennis",
        },
      },
      {
        id: "tennis-court-outdoor",
        displayName: "Islington Outdoor Tennis",
        daysAhead: 5, // S19: 5 days, plus a 6th from the 22:00 run (extraDayFrom)
        venue: {
          system: "better",
          venueSlug: "islington-tennis-centre",
          activitySlug: "tennis-court-outdoor",
        },
      },
      {
        id: "tufnell-park-tennis",
        displayName: "Tufnell Park Tennis",
        daysAhead: 5, // S19: 5 days, plus a 6th from the 22:00 run (extraDayFrom)
        venue: {
          system: "better",
          venueSlug: "islington-tennis-centre",
          activitySlug: "tufnell-park-tennis",
        },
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
    const tufnell: Court | undefined = COURTS.find(
      (court: Court) => court.id.value === "tufnell-park-tennis",
    );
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
      const expected: number =
        venue.advancedBookingDays === 0 ? 7 : venue.advancedBookingDays;
      expect({ id: court.id.value, daysAhead: court.daysAhead }).toEqual({
        id: court.id.value,
        daysAhead: expected,
      });
    }
  });

  it("gives every releaseMinute as a whole minute of the day, 0 to 1439", () => {
    for (const { court, venue } of clubSparkCourts()) {
      expect({
        id: court.id.value,
        integer: Number.isInteger(venue.releaseMinute),
      }).toEqual({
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
      expect({
        id: court.id.value,
        integer: Number.isInteger(court.daysAhead),
      }).toEqual({
        id: court.id.value,
        integer: true,
      });
      expect(court.daysAhead).toBeGreaterThanOrEqual(0);
      expect(court.daysAhead).toBeLessThanOrEqual(14);
    }
  });
});

// S17 D2: location, area and courtCount. Read through a loose view so the tests fail on the missing values, not on types.
interface CourtGeo {
  readonly location?: { readonly lat?: unknown; readonly lng?: unknown };
  readonly area?: unknown;
  readonly courtCount?: unknown;
}

function geo(court: Court): CourtGeo {
  return court as unknown as CourtGeo;
}

const LONDON_AREAS: readonly string[] = [
  "Barking and Dagenham",
  "Barnet",
  "Bexley",
  "Brent",
  "Bromley",
  "Camden",
  "City of London",
  "Croydon",
  "Ealing",
  "Enfield",
  "Greenwich",
  "Hackney",
  "Hammersmith and Fulham",
  "Haringey",
  "Harrow",
  "Havering",
  "Hillingdon",
  "Hounslow",
  "Islington",
  "Kensington and Chelsea",
  "Kingston upon Thames",
  "Lambeth",
  "Lewisham",
  "Merton",
  "Newham",
  "Redbridge",
  "Richmond upon Thames",
  "Southwark",
  "Sutton",
  "Tower Hamlets",
  "Waltham Forest",
  "Wandsworth",
  "Westminster",
];

describe("S17 R1.1 every Court has a location, an area and a court count", () => {
  it("S17 R1.1 gives each court numeric lat and lng, a non-empty area and an integer courtCount from 0 to 100", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...COURTS), async (court: Court) => {
        const { location, area, courtCount } = geo(court);
        expect(typeof location?.lat).toBe("number");
        expect(typeof location?.lng).toBe("number");
        expect(Number.isFinite(location?.lat)).toBe(true);
        expect(Number.isFinite(location?.lng)).toBe(true);
        expect(typeof area).toBe("string");
        expect((area as string).trim()).not.toBe("");
        expect(Number.isInteger(courtCount)).toBe(true);
        expect(courtCount as number).toBeGreaterThanOrEqual(0);
        expect(courtCount as number).toBeLessThanOrEqual(100);
      }),
    );
  });
});

describe("S17 R1.2 every Court is in Greater London", () => {
  it("S17 R1.2 puts the location inside lat 51.28 to 51.70 and lng -0.52 to 0.34", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...COURTS), async (court: Court) => {
        const { location } = geo(court);
        expect(location?.lat as number).toBeGreaterThanOrEqual(51.28);
        expect(location?.lat as number).toBeLessThanOrEqual(51.7);
        expect(location?.lng as number).toBeGreaterThanOrEqual(-0.52);
        expect(location?.lng as number).toBeLessThanOrEqual(0.34);
      }),
    );
  });

  it("S17 R1.2 names the area as one of the 32 London boroughs or the City of London", () => {
    expect(LONDON_AREAS).toHaveLength(33);
    for (const court of COURTS) {
      expect({
        id: court.id.value,
        known: LONDON_AREAS.includes(geo(court).area as string),
      }).toEqual({
        id: court.id.value,
        known: true,
      });
    }
  });
});

describe("S17 R1.3 the three Existing_Courts keep their id, display name, venue and days ahead", () => {
  it("S17 R1.3 starts the catalogue with them, unchanged", () => {
    expect(
      COURTS.slice(0, 3).map((court: Court) => ({
        id: court.id.value,
        displayName: court.displayName,
        venue: court.venue,
        daysAhead: court.daysAhead,
      })),
    ).toEqual([
      {
        id: "highbury-tennis",
        displayName: "Highbury Fields Tennis",
        venue: {
          system: "better",
          venueSlug: "islington-tennis-centre",
          activitySlug: "highbury-tennis",
        },
        daysAhead: 5, // S19: 5 days, plus a 6th from the 22:00 run (extraDayFrom)
      },
      {
        id: "tennis-court-outdoor",
        displayName: "Islington Outdoor Tennis",
        venue: {
          system: "better",
          venueSlug: "islington-tennis-centre",
          activitySlug: "tennis-court-outdoor",
        },
        daysAhead: 5, // S19: 5 days, plus a 6th from the 22:00 run (extraDayFrom)
      },
      {
        id: "tufnell-park-tennis",
        displayName: "Tufnell Park Tennis",
        venue: {
          system: "better",
          venueSlug: "islington-tennis-centre",
          activitySlug: "tufnell-park-tennis",
        },
        daysAhead: 5, // S19: 5 days, plus a 6th from the 22:00 run (extraDayFrom)
      },
    ]);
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
      const text: string = `${court.id.value} ${court.displayName} ${venueText}`
        .replace(/[\s_-]/g, "")
        .toLowerCase();
      expect(text).not.toContain("battersea");
      expect(text).not.toContain("hydepark");
      expect(text).not.toContain(BATTERSEA_VENUE_ID.replace(/-/g, ""));
    }
  });
});

// S17 D5 and task 2.3: the seven New_Courts, busiest first. Positions are the checked values from task 2.3.
interface NewCourt {
  readonly id: string;
  readonly displayName: string;
  readonly venueSlug: string;
  readonly activitySlug: string;
  readonly area: string;
  readonly courtCount: number;
  readonly lat: number;
  readonly lng: number;
}
const NEW_COURTS: readonly NewCourt[] = [
  {
    id: "islington-indoor-tennis",
    displayName: "Islington Indoor Tennis",
    venueSlug: "islington-tennis-centre",
    activitySlug: "tennis-court-indoor",
    area: "Islington",
    courtCount: 6,
    lat: 51.54624,
    lng: -0.12111,
  },
  {
    id: "lee-valley-indoor-tennis",
    displayName: "Lee Valley Indoor Tennis",
    venueSlug: "lee-valley-hockey-and-tennis-centre",
    activitySlug: "tennis-court-indoor",
    area: "Waltham Forest",
    courtCount: 4,
    lat: 51.55325,
    lng: -0.01615,
  },
  {
    id: "rosemary-gardens-tennis",
    displayName: "Rosemary Gardens Tennis",
    venueSlug: "islington-tennis-centre",
    activitySlug: "rosemary-gardens-tennis",
    area: "Islington",
    courtCount: 2,
    lat: 51.53864,
    lng: -0.08846,
  },
  {
    id: "gunnersbury-park-tennis",
    displayName: "Gunnersbury Park Tennis",
    venueSlug: "gunnersbury-park-sports-hub",
    activitySlug: "tennis-court-outdoor",
    area: "Hounslow",
    courtCount: 8,
    lat: 51.49967,
    lng: -0.29296,
  },
  {
    id: "lee-valley-outdoor-tennis",
    displayName: "Lee Valley Outdoor Tennis",
    venueSlug: "lee-valley-hockey-and-tennis-centre",
    activitySlug: "tennis-court-outdoor",
    area: "Waltham Forest",
    courtCount: 6,
    lat: 51.55325,
    lng: -0.01615,
  },
  {
    id: "whitton-tennis",
    displayName: "Whitton Tennis",
    venueSlug: "whitton-sports-and-fitness-centre",
    activitySlug: "tennis-court-outdoor",
    area: "Richmond upon Thames",
    courtCount: 3,
    lat: 51.44674,
    lng: -0.35016,
  },
  {
    id: "haggerston-tennis",
    displayName: "Haggerston Tennis",
    venueSlug: "hackney-parks",
    activitySlug: "tennis-court-outdoor",
    area: "Hackney",
    courtCount: 3,
    lat: 51.53165,
    lng: -0.06857,
  },
];
const EXISTING_IDS: readonly string[] = [
  "highbury-tennis",
  "tennis-court-outdoor",
  "tufnell-park-tennis",
];
const EXCLUDED_WORDS: readonly string[] = [
  "hampton",
  "teddington",
  "burnt-oak",
  "burntoak",
  "queensmead",
  "new-barnet",
  "newbarnet",
  "waltham-forest-",
  "charlton",
  "britannia",
  "sutton",
];

describe("S17 R3.1 the Catalogue holds the 3 Existing_Courts, then the 7 New_Courts, none ClubSpark", () => {
  it("S17 R3.1 has 10 courts, with the Existing_Courts first and the New_Courts in D5's order", () => {
    expect(COURTS.map((court: Court) => court.id.value)).toEqual([
      ...EXISTING_IDS,
      ...NEW_COURTS.map((c) => c.id),
    ]);
  });
  it("S17 R3.1 has no ClubSpark court", () => {
    expect(
      COURTS.filter((court: Court) => court.venue.system === "clubspark"),
    ).toHaveLength(0);
  });
  it("S17 R3.1 builds a valid CourtCatalogue that finds each New_Court by id", () => {
    const catalogue: CourtCatalogue = new CourtCatalogue(COURTS);
    expect(catalogue.all()).toHaveLength(10);
  });
});

describe("S17 R3.2 each New_Court has the fields in design D5", () => {
  for (const expected of NEW_COURTS) {
    it(`S17 R3.2 ${expected.id}: Better venue, daysAhead 5, area, courtCount and checked position`, () => {
      const court: Court | undefined = COURTS.find(
        (c: Court) => c.id.value === expected.id,
      );
      expect(court).toBeDefined();
      if (court === undefined) return;
      expect(court.displayName).toBe(expected.displayName);
      expect(court.venue).toEqual({
        system: "better",
        venueSlug: expected.venueSlug,
        activitySlug: expected.activitySlug,
      });
      // S19: the catalogue checks today + 5, and one more day from the 22:00 run (extraDayFrom), not a fixed 6.
      expect(court.daysAhead).toBe(5);
      expect(geo(court).area).toBe(expected.area);
      expect(geo(court).courtCount).toBe(expected.courtCount);
      expect(geo(court).location).toEqual({
        lat: expected.lat,
        lng: expected.lng,
      });
    });
  }
  it("S17 R3.2 keeps the Existing_Courts' checked positions, areas and counts (task 2.3)", () => {
    expect(
      COURTS.slice(0, 3).map((c: Court) => ({
        id: c.id.value,
        location: geo(c).location,
        area: geo(c).area,
        courtCount: geo(c).courtCount,
      })),
    ).toEqual([
      {
        id: "highbury-tennis",
        location: { lat: 51.5512, lng: -0.099 },
        area: "Islington",
        courtCount: 11,
      },
      {
        id: "tennis-court-outdoor",
        location: { lat: 51.54568, lng: -0.12249 },
        area: "Islington",
        courtCount: 2,
      },
      {
        id: "tufnell-park-tennis",
        location: { lat: 51.55849, lng: -0.13291 },
        area: "Islington",
        courtCount: 2,
      },
    ]);
  });
});

describe("S17 R3.3 no two courts share an id, or a Better venue and activity pair", () => {
  it("S17 R3.3 has unique ids", () => {
    const ids: string[] = COURTS.map((c: Court) => c.id.value);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(10);
  });
  it("S17 R3.3 has unique venueSlug and activitySlug pairs", () => {
    const pairs: string[] = COURTS.flatMap((c: Court) =>
      c.venue.system === "better"
        ? [`${c.venue.venueSlug}/${c.venue.activitySlug}`]
        : [],
    );
    expect(pairs).toHaveLength(10);
    expect(new Set(pairs).size).toBe(pairs.length);
  });
});

describe("S17 R3.4 the Catalogue holds none of the excluded venues", () => {
  it("S17 R3.4 names none of them in an id, display name or venue slug", () => {
    expect(COURTS).toHaveLength(10);
    for (const court of COURTS) {
      const venueText: string =
        court.venue.system === "better"
          ? `${court.venue.venueSlug} ${court.venue.activitySlug}`
          : "";
      const text: string = `${court.id.value} ${court.displayName} ${venueText}`
        .toLowerCase()
        .replace(/\s/g, "-");
      for (const word of EXCLUDED_WORDS) {
        expect({
          id: court.id.value,
          word,
          found: text.includes(word),
        }).toEqual({ id: court.id.value, word, found: false });
      }
    }
  });
});

describe("S17 R2.3 the API limits hold with 10 courts", () => {
  it("S17 R2.3 lets CourtsResponse carry the whole Catalogue, and keeps maxCourts 10 and maxSubscriptionRows 50", () => {
    const { courts, limits } = buildListCourts().listCourts.execute();
    expect(courts).toHaveLength(10);
    expect(limits).toStrictEqual({ maxCourts: 10, maxSubscriptionRows: 50 });
    expect(COURTS.length).toBeLessThanOrEqual(50);
    const view = (i: number) => ({
      id: `court-${i}`,
      name: "Court",
      providerName: "Better",
      bookingUrlTemplate: "https://example.test/{date}",
      lat: 51.5,
      lng: -0.1,
      area: "Islington",
      courtCount: 1,
    });
    const withCount = (n: number) => ({ courts: Array.from({ length: n }, (_, i) => view(i)), limits });
    const response = withCount(courts.length);
    expect(CourtsResponse.safeParse(response).success).toBe(true);
    expect(CourtsResponse.safeParse(withCount(50)).success).toBe(true);
    expect(CourtsResponse.safeParse(withCount(51)).success).toBe(false);
  });
});
