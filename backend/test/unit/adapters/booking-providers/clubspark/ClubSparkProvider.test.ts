import { ClubSparkApiClient } from "../../../../../src/adapters/booking-providers/clubspark/ClubSparkApiClient";
import {
  ClubSparkProvider,
  bookingUrl,
} from "../../../../../src/adapters/booking-providers/clubspark/ClubSparkProvider";
import type { ClubSparkVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import { FixedClock } from "../../../../fakes/FixedClock";
import { forbidLiveFetch, type FakeFetch } from "../better/betterFixtures";
import {
  BROCKWELL,
  BROCKWELL_VENUE,
  forbidLiveHttps,
  loadClubSparkFixture,
  requestedRanges,
  servingFixture,
  servingRange,
  wireDate,
} from "./clubsparkFixtures";

// Every test here fails if globalThis.fetch or https.request is called, so no test reaches ClubSpark (R13.1).
forbidLiveFetch();
forbidLiveHttps();

// December and January are GMT, so every instant below is also London wall-clock time.
const LTA_PLAY_COURTS: string = "https://www.lta.org.uk/play/book-a-tennis-court/courts/";

// As its withheld COURTS entry has it.
const WIMBLEDON: Court = {
  id: CourtId.of("wimbledon-park-tennis"),
  displayName: "Wimbledon Park Tennis",
  venue: {
    system: "clubspark",
    venueIdentifier: "WimbledonPark",
    advancedBookingDays: 8,
    releaseMinute: 1320,
    bookingPageUrl: `${LTA_PLAY_COURTS}wimbledon-park_b1a2dc34-d3b5-4b01-930e-bbd9c40b2464/`,
  },
  daysAhead: 8,
  location: { lat: 51.5, lng: -0.1 },
  area: "Islington",
  courtCount: 1,
};

/**
 * Battersea isn't in the catalogue (D10), but its recordings exercise the parser and the algorithm. Its Guest role
 * sees 2 days (I9, I16), which would put 2027-01-04 outside the window on 2026-12-29, so the week fixture is read
 * through a 7-day literal; the out-of-window case uses the real Guest values.
 */
const BATTERSEA_VENUE_7_DAYS: ClubSparkVenue = {
  system: "clubspark",
  venueIdentifier: "BatterseaParkTennisCourts",
  advancedBookingDays: 7,
  releaseMinute: 0,
  bookingPageUrl: `${LTA_PLAY_COURTS}battersea-park_b2eed0a9-2cf4-4d9d-95b8-46248117c9ba/`,
};
const BATTERSEA_7_DAYS: Court = {
  id: CourtId.of("battersea-park-tennis"),
  displayName: "Battersea Park Tennis",
  venue: BATTERSEA_VENUE_7_DAYS,
  daysAhead: 7,
  location: { lat: 51.5, lng: -0.1 },
  area: "Islington",
  courtCount: 1,
};
const BATTERSEA_GUEST: Court = {
  ...BATTERSEA_7_DAYS,
  venue: { ...BATTERSEA_VENUE_7_DAYS, advancedBookingDays: 2 },
  daysAhead: 2,
};
const NO_LIMIT: Court = {
  ...BATTERSEA_7_DAYS,
  venue: { ...BATTERSEA_VENUE_7_DAYS, advancedBookingDays: 0 },
  daysAhead: 7,
};

const RECORDED_DATE: LondonDate = LondonDate.parse("2026-12-30");

function providerFor(fake: FakeFetch, now: string): ClubSparkProvider {
  const clock: FixedClock = new FixedClock(new Date(now));
  return new ClubSparkProvider(new ClubSparkApiClient({ fetchImpl: fake.fetchImpl, clock }), clock);
}

/** The parts of a slot a test compares; CourtSlot has methods, so plain objects read better in failures. */
function view(slot: CourtSlot): Record<string, unknown> {
  return {
    id: slot.id.toString(),
    isOpen: slot.isOpen,
    spaces: slot.spaces,
    costPence: slot.costPence,
    bookingUrl: slot.bookingUrl,
  };
}

/** `[startTime, spaces, costPence]` per slot: the values most cases compare. */
function summary(slots: readonly CourtSlot[]): [string, number, number][] {
  return slots.map((slot: CourtSlot): [string, number, number] => [slot.id.startTime, slot.spaces, slot.costPence]);
}

// Hand-written bodies for one date, holding only the fields the adapter reads. servingRange pads them to the range
// the provider asks for.
interface SessionFields {
  readonly StartTime: number;
  readonly EndTime: number;
  readonly Interval?: number;
  readonly Capacity?: number;
  readonly Category?: number;
  /** undefined drops the default price, for R8.3. */
  readonly Cost?: number | undefined;
  readonly Restrictions?: unknown;
}

/** A free session by default: Capacity 1, Category 0, Interval 60, £12.00. */
function session(fields: SessionFields): Record<string, unknown> {
  return { Interval: 60, Capacity: 1, Category: 0, Cost: 12, ...fields };
}

function resource(
  id: string,
  sessions: readonly Record<string, unknown>[],
  category: number = 1,
  date: LondonDate = RECORDED_DATE,
): Record<string, unknown> {
  return { ID: id, Name: `Court ${id}`, Category: category, Days: [{ Date: wireDate(date), Sessions: sessions }] };
}

function body(resources: readonly Record<string, unknown>[], minimumInterval: number = 60): Record<string, unknown> {
  return { TimeZone: "Europe/London", MinimumInterval: minimumInterval, Resources: resources };
}

// The hand-written cases ask for 2026-12-30 (Day_Offset 1) at Brockwell, at 09:00 the day before, so neither the
// release time nor today's passed starts apply.
const DAY_BEFORE: string = "2026-12-29T09:00:00Z";

async function brockwellSlots(response: unknown): Promise<readonly CourtSlot[]> {
  return providerFor(servingRange(response), DAY_BEFORE).fetchAvailability(BROCKWELL, RECORDED_DATE);
}

describe("R13.2 ClubSparkProvider counts free courts on the Wimbledon Park 2026-12-30 fixture", () => {
  it("gives 20 spaces at 08:00, one per free court, not the sessions' Capacity of 4", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-wimbledonpark-2026-12-30"));

    const slots: readonly CourtSlot[] = await providerFor(fake, DAY_BEFORE).fetchAvailability(
      WIMBLEDON,
      RECORDED_DATE,
    );

    expect(summary(slots)).toEqual([
      ["08:00", 20, 1125],
      ["09:00", 19, 1125],
      ["10:00", 19, 1125],
      ["11:00", 19, 1125],
      ["12:00", 19, 1125],
      ["13:00", 20, 1125],
      ["14:00", 18, 1125],
      ["15:00", 20, 1125],
      ["16:00", 10, 1125],
      ["17:00", 10, 1460],
      ["18:00", 10, 1460],
      ["19:00", 10, 1460],
      ["20:00", 10, 1460],
    ]);
  });
});

describe("R13.3 ClubSparkProvider on the Battersea week fixture", () => {
  // The fixture's range is 2026-12-29 to 2027-01-04; the 7-day literal asks for one more day, which servingRange
  // pads as closed.
  const WEEK_START: string = "2026-12-29T06:00:00Z";

  it("gives no slots on 2027-01-01, when every court is closed", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-battersea-2026-12-29-to-2027-01-04"));

    const slots: readonly CourtSlot[] = await providerFor(fake, WEEK_START).fetchAvailability(
      BATTERSEA_7_DAYS,
      LondonDate.parse("2027-01-01"),
    );

    expect(slots).toEqual([]);
  });

  it("gives £11.60 slots until 16:00 and £15.00 slots from 17:00 on 2027-01-04", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-battersea-2026-12-29-to-2027-01-04"));

    const slots: readonly CourtSlot[] = await providerFor(fake, WEEK_START).fetchAvailability(
      BATTERSEA_7_DAYS,
      LondonDate.parse("2027-01-04"),
    );

    expect(summary(slots)).toEqual([
      ["07:00", 15, 1160],
      ["08:00", 15, 1160],
      ["09:00", 15, 1160],
      ["10:00", 15, 1160],
      ["11:00", 15, 1160],
      ["12:00", 15, 1160],
      ["13:00", 16, 1160],
      ["14:00", 16, 1160],
      ["15:00", 15, 1160],
      ["16:00", 14, 1160],
      ["17:00", 15, 1500],
      ["18:00", 9, 1500],
      ["19:00", 8, 1500],
      ["20:00", 9, 1500],
      ["21:00", 10, 1500],
    ]);
  });
});

describe("R10.1, R13.4 ClubSparkProvider returns nothing for a date past the booking window", () => {
  it("returns [] for the out-of-window fixture, though it lists free sessions (I7)", async () => {
    // 2027-01-12 is Day_Offset 14 on 2026-12-29, past Battersea's 2-day Guest window.
    const fake: FakeFetch = servingFixture(loadClubSparkFixture("sessions-battersea-2027-01-12-out-of-window"));

    const slots: readonly CourtSlot[] = await providerFor(fake, "2026-12-29T09:00:00Z").fetchAvailability(
      BATTERSEA_GUEST,
      LondonDate.parse("2027-01-12"),
    );

    expect(slots).toEqual([]);
  });
});

describe("R10.1 ClubSparkProvider returns nothing for a past date", () => {
  it("returns [] for yesterday, though the response lists free sessions", async () => {
    const fake: FakeFetch = servingFixture(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    const slots: readonly CourtSlot[] = await providerFor(fake, "2026-12-31T09:00:00Z").fetchAvailability(
      BROCKWELL,
      RECORDED_DATE,
    );

    expect(slots).toEqual([]);
  });
});

describe("R10.1, R10.2 ClubSparkProvider opens the newest day at the venue's release time", () => {
  // At Wimbledon Park, 2026-12-30 is Day_Offset 8 on 2026-12-22, its newest day, released at 22:00 (1320).
  const NEWEST: LondonDate = RECORDED_DATE;

  it("returns [] at 21:59:59", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-wimbledonpark-2026-12-30"));

    const slots: readonly CourtSlot[] = await providerFor(fake, "2026-12-22T21:59:59Z").fetchAvailability(
      WIMBLEDON,
      NEWEST,
    );

    expect(slots).toEqual([]);
  });

  it("returns the day's slots at 22:00", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-wimbledonpark-2026-12-30"));

    const slots: readonly CourtSlot[] = await providerFor(fake, "2026-12-22T22:00:00Z").fetchAvailability(
      WIMBLEDON,
      NEWEST,
    );

    expect(slots).toHaveLength(13);
    expect(summary(slots)[0]).toEqual(["08:00", 20, 1125]);
  });
});

describe("R10.3 ClubSparkProvider applies no upper limit when advancedBookingDays is 0", () => {
  it("returns slots for a date 14 days ahead", async () => {
    const fake: FakeFetch = servingFixture(loadClubSparkFixture("sessions-battersea-2027-01-12-out-of-window"));

    const slots: readonly CourtSlot[] = await providerFor(fake, "2026-12-29T09:00:00Z").fetchAvailability(
      NO_LIMIT,
      LondonDate.parse("2027-01-12"),
    );

    expect(summary(slots)).toEqual([
      ["07:00", 13, 1160],
      ["08:00", 13, 1160],
      ["09:00", 13, 1160],
      ["10:00", 10, 1160],
      ["11:00", 10, 1160],
      ["12:00", 10, 1160],
      ["13:00", 8, 1160],
      ["14:00", 8, 1160],
      ["15:00", 8, 1160],
      ["16:00", 8, 1160],
      ["17:00", 8, 1500],
      ["18:00", 11, 1500],
      ["19:00", 11, 1500],
      ["20:00", 11, 1500],
      ["21:00", 13, 1500],
    ]);
  });
});

describe("R9.2 ClubSparkProvider drops today's starts that have passed", () => {
  it("at 12:00 keeps the 12:00 start and nothing earlier", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    const slots: readonly CourtSlot[] = await providerFor(fake, "2026-12-30T12:00:00Z").fetchAvailability(
      BROCKWELL,
      RECORDED_DATE,
    );

    expect(summary(slots)).toEqual([
      ["12:00", 6, 800],
      ["13:00", 6, 800],
      ["14:00", 6, 800],
      ["15:00", 6, 800],
    ]);
  });
});

describe("R9.1 ClubSparkProvider splits free sessions into bookable starts", () => {
  it("gives two starts for a 120-minute free session with Interval 60", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([resource("court-1", [session({ StartTime: 600, EndTime: 720 })])]),
    );

    expect(summary(slots)).toEqual([
      ["10:00", 1, 1200],
      ["11:00", 1, 1200],
    ]);
  });

  it("gives no start for a 30-minute free gap when MinimumInterval is 60", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([resource("court-1", [session({ StartTime: 900, EndTime: 930, Interval: 30 })])], 60),
    );

    expect(slots).toEqual([]);
  });

  it("steps by Interval but needs MinimumInterval: 15:00 to 16:30 with Interval 30 gives 15:00 and 15:30", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([resource("court-1", [session({ StartTime: 900, EndTime: 990, Interval: 30 })])], 60),
    );

    expect(summary(slots).map(([startTime]: [string, number, number]) => startTime)).toEqual(["15:00", "15:30"]);
  });
});

describe("R8.1 ClubSparkProvider considers only tennis resources", () => {
  it("ignores a free padel court (Category 13)", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([
        resource("court-1", [session({ StartTime: 600, EndTime: 660 })]),
        resource("padel-1", [session({ StartTime: 600, EndTime: 720, Cost: 5 })], 13),
      ]),
    );

    expect(summary(slots)).toEqual([["10:00", 1, 1200]]);
  });
});

describe("R8.2 ClubSparkProvider counts only Free_Sessions", () => {
  it("ignores a session with Restrictions and a Category 0 session with Capacity 0", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([
        resource("court-1", [
          session({ StartTime: 600, EndTime: 660, Restrictions: [{ RoleID: "members" }] }),
          session({ StartTime: 660, EndTime: 720, Capacity: 0, Category: 0 }),
          session({ StartTime: 720, EndTime: 780 }),
        ]),
      ]),
    );

    expect(summary(slots)).toEqual([["12:00", 1, 1200]]);
  });

  it("counts a session whose Restrictions are null or empty, and one free whatever its Category", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([
        resource("court-1", [
          session({ StartTime: 600, EndTime: 660, Restrictions: null }),
          session({ StartTime: 660, EndTime: 720, Restrictions: [] }),
          session({ StartTime: 720, EndTime: 780, Category: 5000, Capacity: 2 }),
        ]),
      ]),
    );

    expect(summary(slots)).toEqual([
      ["10:00", 1, 1200],
      ["11:00", 1, 1200],
      ["12:00", 1, 1200],
    ]);
  });
});

describe("R8.3 ClubSparkProvider rejects a free session without a price", () => {
  it("throws ValidationError naming the venue, the date and the resource", async () => {
    const response: unknown = body([
      resource("court-1", [session({ StartTime: 600, EndTime: 660 })]),
      resource("court-2", [session({ StartTime: 600, EndTime: 660, Cost: undefined })]),
    ]);

    const result: Promise<readonly CourtSlot[]> = brockwellSlots(response);

    await expect(result).rejects.toThrow(ValidationError);
    await expect(result).rejects.toThrow(/brockwellpark/);
    await expect(result).rejects.toThrow(/2026-12-30/);
    await expect(result).rejects.toThrow(/court-2/);
  });
});

describe("R11.1, R11.2 ClubSparkProvider counts courts and takes the lowest price at a start", () => {
  it("gives 3 spaces at £9.75 when three courts are free at 10:00 for £12.50, £9.75 and £15.00", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([
        resource("court-1", [session({ StartTime: 600, EndTime: 660, Cost: 12.5 })]),
        resource("court-2", [session({ StartTime: 600, EndTime: 660, Cost: 9.75 })]),
        resource("court-3", [session({ StartTime: 600, EndTime: 660, Cost: 15 })]),
      ]),
    );

    expect(summary(slots)).toEqual([["10:00", 3, 975]]);
  });
});

describe("R11.3, R11.4 ClubSparkProvider slot values", () => {
  it("links every slot to the court's LTA Play page and marks it open", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    const slots: readonly CourtSlot[] = await providerFor(fake, DAY_BEFORE).fetchAvailability(BROCKWELL, RECORDED_DATE);

    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(slot.bookingUrl).toBe(BROCKWELL_VENUE.bookingPageUrl);
      expect(slot.isOpen).toBe(true);
    }
    expect(view(slots[0] as CourtSlot)).toEqual({
      id: "brockwell-park-tennis#2026-12-30#07:00",
      isOpen: true,
      spaces: 6,
      costPence: 800,
      bookingUrl: `${LTA_PLAY_COURTS}brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/`,
    });
  });

  it("bookingUrl is the venue's bookingPageUrl, whatever the date", () => {
    expect(bookingUrl(BROCKWELL_VENUE, RECORDED_DATE)).toBe(BROCKWELL_VENUE.bookingPageUrl);
    expect(bookingUrl(BROCKWELL_VENUE, LondonDate.parse("2027-01-02"))).toBe(BROCKWELL_VENUE.bookingPageUrl);
  });
});

describe("R9.3 ClubSparkProvider gives each start once, in ascending HH:mm order", () => {
  it("merges starts across courts and sessions listed out of order", async () => {
    const slots: readonly CourtSlot[] = await brockwellSlots(
      body([
        resource("court-1", [
          session({ StartTime: 1380, EndTime: 1440 }),
          session({ StartTime: 600, EndTime: 720 }),
        ]),
        resource("court-2", [session({ StartTime: 570, EndTime: 690, Interval: 30 })]),
      ]),
    );

    expect(slots.map((slot: CourtSlot) => slot.id.toString())).toEqual([
      "brockwell-park-tennis#2026-12-30#09:30",
      "brockwell-park-tennis#2026-12-30#10:00",
      "brockwell-park-tennis#2026-12-30#10:30",
      "brockwell-park-tennis#2026-12-30#11:00",
      "brockwell-park-tennis#2026-12-30#23:00",
    ]);
    expect(summary(slots).map(([, spaces]: [string, number, number]) => spaces)).toEqual([1, 2, 1, 1, 1]);
  });
});

describe("R11.5 ClubSparkProvider rejects a court that isn't on ClubSpark", () => {
  const BETTER_COURT: Court = {
    id: CourtId.of("highbury-tennis"),
    displayName: "Highbury Fields Tennis",
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "highbury-tennis" },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };

  it("throws ValidationError without calling ClubSpark", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    await expect(providerFor(fake, DAY_BEFORE).fetchAvailability(BETTER_COURT, RECORDED_DATE)).rejects.toThrow(
      ValidationError,
    );
    expect(fake.requests).toHaveLength(0);
  });
});

describe("R7.1 ClubSparkProvider asks for the court's whole window", () => {
  it("requests Today to Today + daysAhead for a date inside it", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    await providerFor(fake, DAY_BEFORE).fetchAvailability(BROCKWELL, RECORDED_DATE);

    expect(requestedRanges(fake)).toEqual([["2026-12-29", "2027-01-05"]]);
  });

  it("shares that one request across every date of a check (D6)", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-wimbledonpark-2026-12-30"));
    const provider: ClubSparkProvider = providerFor(fake, DAY_BEFORE);
    const today: LondonDate = LondonDate.parse("2026-12-29");

    await Promise.all(
      today.next(WIMBLEDON.daysAhead + 1).map((date: LondonDate) => provider.fetchAvailability(WIMBLEDON, date)),
    );

    expect(requestedRanges(fake)).toEqual([["2026-12-29", "2027-01-06"]]);
  });
});

describe("R7.5 ClubSparkProvider asks for one date outside its window", () => {
  it("requests only a past date", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    await providerFor(fake, "2026-12-31T09:00:00Z").fetchAvailability(BROCKWELL, RECORDED_DATE);

    expect(requestedRanges(fake)).toEqual([["2026-12-30", "2026-12-30"]]);
  });

  it("requests only a date past Today + daysAhead", async () => {
    const fake: FakeFetch = servingRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    await providerFor(fake, "2026-12-20T09:00:00Z").fetchAvailability(BROCKWELL, RECORDED_DATE);

    expect(requestedRanges(fake)).toEqual([["2026-12-30", "2026-12-30"]]);
  });
});
