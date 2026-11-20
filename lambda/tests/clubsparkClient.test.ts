import {
  getSessionsForDate,
  filterAvailableSessions,
  filterByTimeRange,
  filterByTimeRangeMinutes,
  formatSessionTime,
  formatSessionCost,
  buildBookingUrl,
  getSurfaceTypeName,
  getCategoryName,
} from "../src/clubsparkClient";
import {
  isClubSparkSessionAvailable,
  minutesToTime,
  timeToMinutes,
} from "../types/clubspark-api";
import type {
  ClubSparkVenueSessionsResponse,
  ClubSparkSession,
  ClubSparkResource,
} from "../types/clubspark-api";

// ---------------------------------------------------------------------------
// Helpers — minimal session/resource factories
// ---------------------------------------------------------------------------

function makeSession(overrides: Partial<ClubSparkSession> = {}): ClubSparkSession {
  return {
    ID: "session-123",
    Category: 0, // Available
    SubCategory: 0,
    Name: "Default",
    Colour: "#4CAF50",
    StartTime: 720, // 12:00pm
    EndTime: 780, // 13:00pm
    Interval: 60,
    IsCompletedEarly: false,
    MaxSinglesSlots: 4,
    MaxDoublesSlots: 2,
    Capacity: 1,
    Recurrence: false,
    CostFrom: 0,
    CourtCost: 850, // £8.50
    LightingCost: 0,
    MemberPrice: 0,
    GuestPrice: 0,
    ...overrides,
  };
}

function makeResource(overrides: Partial<ClubSparkResource> = {}): ClubSparkResource {
  return {
    ID: "resource-123",
    ResourceGroupID: "group-1",
    Name: "Court 1",
    Number: 0,
    Location: 0,
    Lighting: 1, // Floodlit
    Surface: 2, // Hard
    Size: 0,
    Category: 1, // Outdoor
    Days: [],
    ...overrides,
  };
}

function makeVenueResponse(
  overrides: Partial<ClubSparkVenueSessionsResponse> = {}
): ClubSparkVenueSessionsResponse {
  return {
    TimeZone: "Europe/London",
    EarliestStartTime: 420, // 7am
    LatestEndTime: 1320, // 10pm
    MinimumInterval: 60,
    HideResourceProperties: false,
    ResourceGroups: [],
    Resources: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Time conversion helpers
// ---------------------------------------------------------------------------

describe("minutesToTime", () => {
  it("converts 0 to 00:00", () => {
    expect(minutesToTime(0)).toBe("00:00");
  });

  it("converts 720 to 12:00 (noon)", () => {
    expect(minutesToTime(720)).toBe("12:00");
  });

  it("converts 1380 to 23:00", () => {
    expect(minutesToTime(1380)).toBe("23:00");
  });

  it("pads single digit hours and minutes", () => {
    expect(minutesToTime(65)).toBe("01:05"); // 1:05am
  });
});

describe("timeToMinutes", () => {
  it("converts 00:00 to 0", () => {
    expect(timeToMinutes("00:00")).toBe(0);
  });

  it("converts 12:00 to 720", () => {
    expect(timeToMinutes("12:00")).toBe(720);
  });

  it("converts 23:00 to 1380", () => {
    expect(timeToMinutes("23:00")).toBe(1380);
  });
});

// ---------------------------------------------------------------------------
// isClubSparkSessionAvailable
// ---------------------------------------------------------------------------

describe("isClubSparkSessionAvailable", () => {
  it("returns true when Category is 0 and Capacity >= 1", () => {
    const session = makeSession({ Category: 0, Capacity: 1 });
    expect(isClubSparkSessionAvailable(session)).toBe(true);
  });

  it("returns false when Category is 1000 (booked)", () => {
    const session = makeSession({ Category: 1000, Capacity: 1 });
    expect(isClubSparkSessionAvailable(session)).toBe(false);
  });

  it("returns false when Capacity is 0", () => {
    const session = makeSession({ Category: 0, Capacity: 0 });
    expect(isClubSparkSessionAvailable(session)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getSessionsForDate
// ---------------------------------------------------------------------------

describe("getSessionsForDate", () => {
  it("extracts sessions for a specific date", () => {
    const venue = makeVenueResponse({
      Resources: [
        makeResource({
          Name: "Court 1",
          Days: [
            {
              Date: "2026-11-12T00:00:00",
              Sessions: [makeSession({ ID: "session-1" })],
            },
          ],
        }),
      ],
    });

    const results = getSessionsForDate(venue, "2026-11-12");
    expect(results).toHaveLength(1);
    expect(results[0].courtName).toBe("Court 1");
    expect(results[0].session.ID).toBe("session-1");
  });

  it("returns empty array when date has no sessions", () => {
    const venue = makeVenueResponse({
      Resources: [
        makeResource({
          Days: [
            {
              Date: "2026-11-13T00:00:00",
              Sessions: [makeSession()],
            },
          ],
        }),
      ],
    });

    const results = getSessionsForDate(venue, "2026-11-12");
    expect(results).toHaveLength(0);
  });

  it("combines sessions from multiple courts", () => {
    const venue = makeVenueResponse({
      Resources: [
        makeResource({
          Name: "Court 1",
          Days: [
            {
              Date: "2026-11-12T00:00:00",
              Sessions: [makeSession({ ID: "s1" })],
            },
          ],
        }),
        makeResource({
          Name: "Court 2",
          Days: [
            {
              Date: "2026-11-12T00:00:00",
              Sessions: [makeSession({ ID: "s2" })],
            },
          ],
        }),
      ],
    });

    const results = getSessionsForDate(venue, "2026-11-12");
    expect(results).toHaveLength(2);
    expect(results[0].courtName).toBe("Court 1");
    expect(results[1].courtName).toBe("Court 2");
  });
});

// ---------------------------------------------------------------------------
// filterAvailableSessions
// ---------------------------------------------------------------------------

describe("filterAvailableSessions", () => {
  it("filters to only available sessions", () => {
    const sessions = [
      { courtName: "Court 1", session: makeSession({ Category: 0, Capacity: 1 }) },
      { courtName: "Court 2", session: makeSession({ Category: 1000, Capacity: 1 }) },
      { courtName: "Court 3", session: makeSession({ Category: 0, Capacity: 0 }) },
    ];

    const available = filterAvailableSessions(sessions);
    expect(available).toHaveLength(1);
    expect(available[0].courtName).toBe("Court 1");
  });
});

// ---------------------------------------------------------------------------
// filterByTimeRange
// ---------------------------------------------------------------------------

describe("filterByTimeRange", () => {
  const sessions = [
    { courtName: "Court 1", session: makeSession({ StartTime: 360 }) }, // 6am
    { courtName: "Court 2", session: makeSession({ StartTime: 420 }) }, // 7am
    { courtName: "Court 3", session: makeSession({ StartTime: 720 }) }, // 12pm
    { courtName: "Court 4", session: makeSession({ StartTime: 1320 }) }, // 10pm
    { courtName: "Court 5", session: makeSession({ StartTime: 1380 }) }, // 11pm
  ];

  it("includes sessions exactly on the boundary hours", () => {
    const result = filterByTimeRange(sessions, 7, 22);
    expect(result).toHaveLength(3);
    expect(result.map((s) => s.session.StartTime)).toContain(420); // 7am
    expect(result.map((s) => s.session.StartTime)).toContain(1320); // 10pm
  });

  it("excludes sessions outside the window", () => {
    const result = filterByTimeRange(sessions, 7, 22);
    expect(result.map((s) => s.session.StartTime)).not.toContain(360); // 6am
    expect(result.map((s) => s.session.StartTime)).not.toContain(1380); // 11pm
  });

  it("returns all sessions when window covers full day", () => {
    expect(filterByTimeRange(sessions, 0, 23)).toHaveLength(sessions.length);
  });

  it("returns empty array when no sessions fall in window", () => {
    expect(filterByTimeRange(sessions, 14, 15)).toHaveLength(0);
  });
});

describe("filterByTimeRangeMinutes", () => {
  const sessions = [
    { courtName: "Court 1", session: makeSession({ StartTime: 720 }) }, // 12:00pm
    { courtName: "Court 2", session: makeSession({ StartTime: 780 }) }, // 13:00pm
    { courtName: "Court 3", session: makeSession({ StartTime: 840 }) }, // 14:00pm
  ];

  it("filters by minutes from midnight", () => {
    const result = filterByTimeRangeMinutes(sessions, 720, 780);
    expect(result).toHaveLength(2);
    expect(result.map((s) => s.session.StartTime)).toEqual([720, 780]);
  });
});

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

describe("formatSessionTime", () => {
  it("formats session time range correctly", () => {
    const session = makeSession({ StartTime: 720, EndTime: 780 });
    expect(formatSessionTime(session)).toBe("12:00 - 13:00");
  });

  it("pads single digits", () => {
    const session = makeSession({ StartTime: 420, EndTime: 480 }); // 7am-8am
    expect(formatSessionTime(session)).toBe("07:00 - 08:00");
  });
});

describe("formatSessionCost", () => {
  it("formats cost in pounds", () => {
    const session = makeSession({ CourtCost: 850, LightingCost: 150 }); // £8.50 + £1.50
    expect(formatSessionCost(session)).toBe("£10.00");
  });

  it("returns Free when cost is 0", () => {
    const session = makeSession({ CourtCost: 0, LightingCost: 0 });
    expect(formatSessionCost(session)).toBe("Free");
  });

  it("handles court cost only", () => {
    const session = makeSession({ CourtCost: 1200, LightingCost: 0 }); // £12.00
    expect(formatSessionCost(session)).toBe("£12.00");
  });
});

describe("buildBookingUrl", () => {
  it("builds the correct ClubSpark booking URL", () => {
    const url = buildBookingUrl("BatterseaParkTennisCourts", "2026-11-16");
    expect(url).toBe(
      "https://clubspark.lta.org.uk/BatterseaParkTennisCourts/Booking/BookByDate#?date=2026-11-16"
    );
  });
});

describe("getSurfaceTypeName", () => {
  it("returns correct surface name for hard court", () => {
    const resource = makeResource({ Surface: 2 });
    expect(getSurfaceTypeName(resource)).toBe("Hard");
  });

  it("returns correct surface name for grass", () => {
    const resource = makeResource({ Surface: 0 });
    expect(getSurfaceTypeName(resource)).toBe("Grass");
  });

  it("returns Unknown for invalid surface code", () => {
    const resource = makeResource({ Surface: 999 as any });
    expect(getSurfaceTypeName(resource)).toBe("Unknown");
  });
});

describe("getCategoryName", () => {
  it("returns Indoor for category 0", () => {
    const resource = makeResource({ Category: 0 });
    expect(getCategoryName(resource)).toBe("Indoor");
  });

  it("returns Outdoor for category 1", () => {
    const resource = makeResource({ Category: 1 });
    expect(getCategoryName(resource)).toBe("Outdoor");
  });
});
