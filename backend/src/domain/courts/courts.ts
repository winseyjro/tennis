import type { Court } from "./Court";
import { CourtId } from "./CourtId";
// const LTA_PLAY_COURTS: string = "https://www.lta.org.uk/play/book-a-tennis-court/courts/";
/**
 * The catalogue data: the three Islington Better courts (S02 D1, amended by D33; S05 D3), then the five ClubSpark
 * venues S12 adds (S12 D10). The ClubSpark booking windows are the Guest role's `GetSettings` values recorded on
 * 2026-12-29, and each `bookingPageUrl` ends with the venue's `VenueID` (docs/reference/
 * CLUBSPARK_PROVIDER_INVESTIGATION.md, I15, I16, I19). Each ClubSpark court's daysAhead equals its window, so the
 * newest bookable day is checked (S12 D5); the Better courts check 6 dates, and a 7th from the 22:00 run (S19).
 */
export const COURTS: readonly Court[] = [
  {
    id: CourtId.of("highbury-tennis"),
    displayName: "Highbury Fields Tennis", // as in docs/reference/COURT_CONFIGURATION.md
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "highbury-tennis" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.5512, lng: -0.099 }, // centre of the 8 tennis pitches OSM maps at Highbury Fields (2026-12-31)
    area: "Islington",
    courtCount: 11,
  },
  // D33: Highbury listed no sessions at all over Christmas 2026, so the dev deploy couldn't show a scheduled run
  // writing items (R17.4, R17.5). This court, at the same venue, was the one Better listed bookable slots for.
  {
    id: CourtId.of("tennis-court-outdoor"),
    displayName: "Islington Outdoor Tennis", // as in docs/reference/COURT_CONFIGURATION.md
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tennis-court-outdoor" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.54568, lng: -0.12249 }, // the 2 outdoor pitches OSM maps at Islington Tennis Centre; Better's venue point was 110 m away
    area: "Islington",
    courtCount: 2,
  },
  // S05 D3: the legacy stack already polls this court at the same venue, and SPEC.md FR1 names it.
  {
    id: CourtId.of("tufnell-park-tennis"),
    displayName: "Tufnell Park Tennis", // as in docs/reference/COURT_CONFIGURATION.md
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tufnell-park-tennis" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.55849, lng: -0.13291 }, // centre of the 2 tennis pitches OSM maps at Tufnell Park Playing Fields
    area: "Islington",
    courtCount: 2,
  },
  // S17 D5: seven more Better courts, busiest first. Positions are the checked values from S17 task 2.3.
  {
    id: CourtId.of("islington-indoor-tennis"),
    displayName: "Islington Indoor Tennis",
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tennis-court-indoor" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.54624, lng: -0.12111 }, // Better's venue point
    area: "Islington",
    courtCount: 6,
  },
  {
    id: CourtId.of("lee-valley-indoor-tennis"),
    displayName: "Lee Valley Indoor Tennis",
    venue: { system: "better", venueSlug: "lee-valley-hockey-and-tennis-centre", activitySlug: "tennis-court-indoor" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.55325, lng: -0.01615 }, // Better's venue point
    area: "Waltham Forest",
    courtCount: 4,
  },
  {
    id: CourtId.of("rosemary-gardens-tennis"),
    displayName: "Rosemary Gardens Tennis",
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "rosemary-gardens-tennis" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.53864, lng: -0.08846 }, // centre of the 2 OSM pitches; the first estimate was 150 m away
    area: "Islington",
    courtCount: 2,
  },
  {
    id: CourtId.of("gunnersbury-park-tennis"),
    displayName: "Gunnersbury Park Tennis",
    venue: { system: "better", venueSlug: "gunnersbury-park-sports-hub", activitySlug: "tennis-court-outdoor" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.49967, lng: -0.29296 }, // centre of the 8 OSM pitches; Better's venue point was 250 m away
    area: "Hounslow",
    courtCount: 8,
  },
  {
    id: CourtId.of("lee-valley-outdoor-tennis"),
    displayName: "Lee Valley Outdoor Tennis",
    venue: { system: "better", venueSlug: "lee-valley-hockey-and-tennis-centre", activitySlug: "tennis-court-outdoor" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.55325, lng: -0.01615 }, // same venue as the indoor courts
    area: "Waltham Forest",
    courtCount: 6,
  },
  {
    id: CourtId.of("whitton-tennis"),
    displayName: "Whitton Tennis",
    venue: { system: "better", venueSlug: "whitton-sports-and-fitness-centre", activitySlug: "tennis-court-outdoor" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.44674, lng: -0.35016 }, // the one OSM pitch (access=customers); medium confidence, Better's point was 270 m away
    area: "Richmond upon Thames",
    courtCount: 3,
  },
  {
    id: CourtId.of("haggerston-tennis"),
    displayName: "Haggerston Tennis",
    venue: { system: "better", venueSlug: "hackney-parks", activitySlug: "tennis-court-outdoor" },
    daysAhead: 5,
    extraDayFrom: "22:00", // a 6th day from the 22:00 run (S19)
    location: { lat: 51.53165, lng: -0.06857 }, // postcode E2 8NH; Better's own point (51.5524, -0.0228) looks wrong
    area: "Hackney",
    courtCount: 3,
  },
  // Withheld 2026-12-31: Cloudflare challenges requests from AWS IPs (403, `cf-mitigated: challenge`); uncomment once Clubspark allows CourtPing's requests.
  // S12 D10: the IDs are the legacy IDs (legacy/lambda/types/court-ids.ts), so nothing new is coined.
  // {
  //   id: CourtId.of("brockwell-park-tennis"),
  //   displayName: "Brockwell Park Tennis",
  //   venue: {
  //     system: "clubspark",
  //     venueIdentifier: "brockwellpark",
  //     advancedBookingDays: 7,
  //     releaseMinute: 1200, // 20:00
  //     bookingPageUrl: `${LTA_PLAY_COURTS}brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/`,
  //   },
  //   daysAhead: 7,
  //   location: { lat: 51.45094, lng: -0.10859 }, // centre of the 6 OSM pitches; the postcode point SE24 9BJ was 550 m away
  //   area: "Lambeth",
  //   courtCount: 6,
  // },
  // {
  //   id: CourtId.of("clapham-common-tennis"),
  //   displayName: "Clapham Common Tennis",
  //   venue: {
  //     system: "clubspark",
  //     venueIdentifier: "ClaphamCommon",
  //     advancedBookingDays: 7,
  //     releaseMinute: 1200, // 20:00
  //     bookingPageUrl: `${LTA_PLAY_COURTS}clapham-common_2fb20762-62d1-4fc7-961c-f4404d4d1ae8/`,
  //   },
  //   daysAhead: 7,
  //   location: { lat: 51.45452, lng: -0.15275 },
  //   area: "Wandsworth",
  //   courtCount: 8,
  // },
  // {
  //   id: CourtId.of("finsbury-park-tennis"),
  //   displayName: "Finsbury Park Tennis",
  //   venue: {
  //     system: "clubspark",
  //     venueIdentifier: "FinsburyPark",
  //     advancedBookingDays: 7,
  //     releaseMinute: 0, // 00:00
  //     bookingPageUrl: `${LTA_PLAY_COURTS}finsbury-park_422ffc17-2283-483d-8ec3-65f7fda31a05/`,
  //   },
  //   daysAhead: 7,
  //   location: { lat: 51.56796, lng: -0.10454 }, // centre of OSM's 8 numbered courts; the old value was the N4 outward-code point, 270 m away
  //   area: "Haringey",
  //   courtCount: 10,
  // },
  // WRONG VENUE, fix before uncommenting (S17 task 2.3): `VictoriaParkTennis` and GUID ad10232d-... are Victoria Park,
  // Glasgow (Glasgow Life; its LTA Play page is victoria-park-tennis-courtsglasgow-city_ad10232d-...). The London park
  // is `VictoriaParkLONDON`, GUID 329bba54-4dbc-402e-a87e-0ecfeeabb0b5, LTA slug `victoria-park`, E9 5DU, Tower Hamlets.
  // Its window, release minute and courtCount (3 in LTA's data, 4 on its ClubSpark page and in OSM) need a `GetSettings` call.
  // {
  //   id: CourtId.of("victoria-park-tennis"),
  //   displayName: "Victoria Park Tennis",
  //   venue: {
  //     system: "clubspark",
  //     venueIdentifier: "VictoriaParkTennis",
  //     advancedBookingDays: 7,
  //     releaseMinute: 0, // 00:00
  //     bookingPageUrl: `${LTA_PLAY_COURTS}victoria-park-tennis-courts_ad10232d-557e-49d8-a9fe-33cfa275be15/`,
  //   },
  //   daysAhead: 7,
  //   location: { lat: 51.54036, lng: -0.03392 }, // centre of the 4 OSM pitches; the old value was the E9 5DU postcode point, 330 m away
  //   area: "Tower Hamlets",
  //   courtCount: 3,
  // },
  // {
  //   id: CourtId.of("wimbledon-park-tennis"),
  //   displayName: "Wimbledon Park Tennis",
  //   venue: {
  //     system: "clubspark",
  //     venueIdentifier: "WimbledonPark",
  //     advancedBookingDays: 8,
  //     releaseMinute: 1320, // 22:00
  //     bookingPageUrl: `${LTA_PLAY_COURTS}wimbledon-park_b1a2dc34-d3b5-4b01-930e-bbd9c40b2464/`,
  //   },
  //   daysAhead: 8,
  //   location: { lat: 51.43619, lng: -0.20290 }, // centre of the 19 OSM pitches at the courts; the old value was the SW19 7HR postcode point, 130 m away
  //   area: "Merton",
  //   courtCount: 20,
  // },
];
