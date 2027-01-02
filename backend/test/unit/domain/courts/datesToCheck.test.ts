// S19 Part B: which London dates a check asks Better for. The 22:00 switch is from the dev worker's `court checked`
// logs (the 22:00 run is the first that wrote the new date), not a verified release minute (tasks.md task 1).
import * as fc from "fast-check";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import { datesToCheck } from "../../../../src/domain/courts/datesToCheck";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { londonTimeOfDay } from "../../../../src/domain/shared/LondonTime";

function court(overrides: Partial<Court> = {}): Court {
  return {
    id: CourtId.of("highbury-tennis"),
    displayName: "Test court",
    venue: { system: "better", venueSlug: "test-venue", activitySlug: "highbury-tennis" },
    daysAhead: 5,
    extraDayFrom: "22:00",
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
    ...overrides,
  };
}

function strings(values: readonly LondonDate[]): string[] {
  return values.map((date: LondonDate) => date.toString());
}

/** Consecutive London dates from `first`, `count` of them. */
function run(first: string, count: number): string[] {
  return strings(LondonDate.parse(first).next(count));
}

describe("S19 R7.2 datesToCheck adds the extra date from extraDayFrom London time", () => {
  // Each row is an instant and the London date it falls on. 2027-01-02 is GMT, 2027-07-15 is BST.
  // The clock changes are 2027-03-28 01:00 UTC (to BST) and 2027-10-31 01:00 UTC (to GMT).
  it.each([
    ["GMT day, 21:59 London", "2027-01-02T21:59:00Z", "2027-01-02", 6],
    ["GMT day, 22:00 London", "2027-01-02T22:00:00Z", "2027-01-02", 7],
    ["BST day, 21:59 London", "2027-07-15T20:59:00Z", "2027-07-15", 6],
    ["BST day, 22:00 London", "2027-07-15T21:00:00Z", "2027-07-15", 7],
    ["BST day, 22:00 UTC is 23:00 London", "2027-07-15T22:00:00Z", "2027-07-15", 7],
    ["spring clock-change day, 21:59 London", "2027-03-28T20:59:00Z", "2027-03-28", 6],
    ["spring clock-change day, 22:00 London", "2027-03-28T21:00:00Z", "2027-03-28", 7],
    ["autumn clock-change day, 21:59 London", "2027-10-31T21:59:00Z", "2027-10-31", 6],
    ["autumn clock-change day, 22:00 London", "2027-10-31T22:00:00Z", "2027-10-31", 7],
    ["GMT day, 23:59 London", "2027-01-02T23:59:00Z", "2027-01-02", 7],
    ["GMT day, 00:00 London is the next date, 6 dates", "2027-01-03T00:00:00Z", "2027-01-03", 6],
    ["BST day, 00:00 London is the next date, 6 dates", "2027-07-14T23:00:00Z", "2027-07-15", 6],
  ])("%s", (_name: string, instant: string, today: string, count: number) => {
    expect(strings(datesToCheck(court(), new Date(instant)))).toEqual(run(today, count));
  });

  it("returns today to today + daysAhead at any hour for a court with no extraDayFrom", () => {
    const plain: Court = court({ extraDayFrom: undefined });
    expect(strings(datesToCheck(plain, new Date("2027-01-02T23:59:00Z")))).toEqual(run("2027-01-02", 6));
    expect(strings(datesToCheck(plain, new Date("2027-01-02T12:00:00Z")))).toEqual(run("2027-01-02", 6));
  });

  it("follows daysAhead for a court with a different window and no extraDayFrom (a ClubSpark-shaped court)", () => {
    const clubSpark: Court = court({
      daysAhead: 8,
      extraDayFrom: undefined,
      venue: {
        system: "clubspark",
        venueIdentifier: "brockwellpark",
        advancedBookingDays: 8,
        releaseMinute: 0,
        bookingPageUrl: "https://www.lta.org.uk/play/book-a-tennis-court/courts/brockwellpark",
      },
    });
    expect(strings(datesToCheck(clubSpark, new Date("2027-01-02T12:00:00Z")))).toEqual(run("2027-01-02", 9));
  });
});

describe("S19 R7.1 the catalogue's Better courts use daysAhead 5 and extraDayFrom 22:00", () => {
  it("gives every Better court daysAhead 5 and extraDayFrom '22:00'", () => {
    const better: readonly Court[] = COURTS.filter((c: Court) => c.venue.system === "better");
    expect(better.length).toBeGreaterThan(0);
    for (const c of better) {
      expect({ id: c.id.value, daysAhead: c.daysAhead, extraDayFrom: c.extraDayFrom }).toEqual({
        id: c.id.value,
        daysAhead: 5,
        extraDayFrom: "22:00",
      });
    }
  });

  it("leaves every ClubSpark court's window fields as they were (no extraDayFrom)", () => {
    for (const c of COURTS.filter((x: Court) => x.venue.system === "clubspark")) {
      expect(c.extraDayFrom).toBeUndefined();
    }
  });
});

describe("S19 R7.2, R7.8 Property 4: datesToCheck is a run of consecutive London dates from today, and no date is lost at midnight", () => {
  const DAY_MS: number = 24 * 60 * 60 * 1000;
  const EXTRA_FROM: readonly string[] = ["00:00", "12:30", "22:00", "23:59"];

  const courtArb: fc.Arbitrary<Court> = fc.record({
    daysAhead: fc.integer({ min: 0, max: 10 }),
    extraDayFrom: fc.option(fc.constantFrom(...EXTRA_FROM), { nil: undefined }),
  }).map((fields) => court(fields));

  // Instants across 2027, including both clock changes, at minute resolution.
  const instantArb: fc.Arbitrary<Date> = fc
    .integer({ min: Date.UTC(2027, 0, 1) / 60_000, max: Date.UTC(2027, 11, 31) / 60_000 })
    .map((minutes: number) => new Date(minutes * 60_000));

  /** The first instant, after `t`, whose London date is the next one. */
  function nextLondonMidnight(t: Date): Date {
    const next: LondonDate = LondonDate.today(t).plusDays(1);
    const [year, month, day] = next.toString().split("-").map(Number) as [number, number, number];
    const utcMidnight: number = Date.UTC(year, month - 1, day);
    // London midnight is 00:00 UTC in GMT and 23:00 UTC the evening before in BST.
    const found: number | undefined = [utcMidnight - DAY_MS / 24, utcMidnight].find(
      (candidate: number) =>
        LondonDate.today(new Date(candidate)).toString() === next.toString() &&
        LondonDate.today(new Date(candidate - 60_000)).toString() !== next.toString(),
    );
    if (found === undefined) {
      throw new Error(`no London midnight found for ${next.toString()}`);
    }
    return new Date(found);
  }

  it("starts at today, has consecutive dates, and is daysAhead + 1 or + 2 long", async () => {
    await fc.assert(
      fc.property(courtArb, instantArb, (c: Court, t: Date) => {
        const dates: string[] = strings(datesToCheck(c, t));
        const today: string = LondonDate.today(t).toString();
        const expectExtra: boolean = c.extraDayFrom !== undefined && londonTimeOfDay(t) >= c.extraDayFrom;
        expect(dates).toEqual(run(today, c.daysAhead + 1 + (expectExtra ? 1 : 0)));
      }),
      { numRuns: 100 },
    );
  });

  it("at the next London midnight still requests every date it requested from tomorrow on", async () => {
    await fc.assert(
      fc.property(courtArb, instantArb, (c: Court, t: Date) => {
        const today: string = LondonDate.today(t).toString();
        const before: string[] = strings(datesToCheck(c, t)).filter((date: string) => date !== today);
        const after: Set<string> = new Set(strings(datesToCheck(c, nextLondonMidnight(t))));
        for (const date of before) {
          expect(after.has(date)).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });
});
