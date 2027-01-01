// fast-check generators for the ClubSparkProvider properties (design Properties 1–4). A scenario is a court with a
// generated booking window, a clock, a requested date, and one generated day of GetVenueSessions for that date.
import * as fc from "fast-check";

import type { ClubSparkVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { wireDate } from "./clubsparkFixtures";

const DAY_MS: number = 86_400_000;
// Every generated Today is from 2026-12-01 to 2027-01-29, all GMT, so a UTC instant's wall-clock minute is the London
// minute and the oracle needs no zone lookup.
const FIRST_TODAY: LondonDate = LondonDate.parse("2026-12-01");
const FIRST_TODAY_UTC_MS: number = Date.UTC(2026, 11, 1);
const TODAYS: number = 60;

/** How a session's `Restrictions` is sent. Absent, null and empty count as no restrictions (glossary Free_Session). */
export type RestrictionsKind = "absent" | "null" | "empty" | "some";

export interface GeneratedSession {
  readonly StartTime: number;
  readonly EndTime: number;
  readonly Interval: number;
  readonly Capacity: number;
  readonly Category: number;
  /** Pounds with at most 2 decimals. Always present when Capacity > 0, so R8.3's error isn't raised here. */
  readonly Cost?: number;
  readonly restrictions: RestrictionsKind;
}

export interface GeneratedResource {
  readonly ID: string;
  readonly Name: string;
  /** 1 is Tennis; 13 (Padel) stands for every other category (I9). */
  readonly Category: number;
  readonly sessions: readonly GeneratedSession[];
}

export interface GeneratedResponse {
  readonly MinimumInterval: number;
  readonly resources: readonly GeneratedResource[];
}

export interface ProviderScenario {
  readonly instant: Date;
  readonly today: LondonDate;
  /** The London minute of `instant`, 0–1439. */
  readonly nowMinute: number;
  /** Day_Offset of `date`. */
  readonly offset: number;
  readonly date: LondonDate;
  readonly venue: ClubSparkVenue;
  readonly court: Court;
  readonly response: GeneratedResponse;
}

interface SessionSpec {
  readonly interval: number;
  readonly units: number;
  readonly capacity: number;
  readonly category: number;
  readonly pence: number;
  readonly costOnUnfree: boolean;
  readonly restrictions: RestrictionsKind;
}

const sessionSpec: fc.Arbitrary<SessionSpec> = fc.record({
  interval: fc.constantFrom(15, 30, 60),
  units: fc.integer({ min: 1, max: 4 }),
  // Capacity isn't a court count (I6), so 4 is as free as 1.
  capacity: fc.constantFrom(0, 0, 1, 4),
  // Category is independent of Capacity: R8.2 says a session is free whatever its Category.
  category: fc.constantFrom(0, 0, 1000, 5000, 8000),
  pence: fc.integer({ min: 0, max: 3000 }),
  costOnUnfree: fc.boolean(),
  restrictions: fc.constantFrom<RestrictionsKind>("absent", "absent", "null", "empty", "some"),
});

/** Sessions tiling one day from `open`, each a whole number of its Interval, stopping before midnight + 1. */
function tile(open: number, specs: readonly SessionSpec[]): readonly GeneratedSession[] {
  const sessions: GeneratedSession[] = [];
  let start: number = open;
  for (const spec of specs) {
    const end: number = start + spec.interval * spec.units;
    if (end > 1440) break;
    const priced: boolean = spec.capacity > 0 || spec.costOnUnfree;
    sessions.push({
      StartTime: start,
      EndTime: end,
      Interval: spec.interval,
      Capacity: spec.capacity,
      Category: spec.category,
      ...(priced ? { Cost: spec.pence / 100 } : {}),
      restrictions: spec.restrictions,
    });
    start = end;
  }
  return sessions;
}

const daySessions: fc.Arbitrary<readonly GeneratedSession[]> = fc
  .record({
    open: fc.integer({ min: 0, max: 64 }).map((quarter: number) => quarter * 15),
    specs: fc.array(sessionSpec, { maxLength: 14 }),
  })
  .map(({ open, specs }: { open: number; specs: SessionSpec[] }) => tile(open, specs));

export const generatedResponse: fc.Arbitrary<GeneratedResponse> = fc.record({
  MinimumInterval: fc.constantFrom(15, 30, 60, 90, 120),
  resources: fc
    .array(fc.record({ category: fc.constantFrom(1, 1, 1, 13), sessions: daySessions }), { maxLength: 6 })
    .map((specs: { category: number; sessions: readonly GeneratedSession[] }[]) =>
      specs.map(
        (spec: { category: number; sessions: readonly GeneratedSession[] }, index: number): GeneratedResource => ({
          ID: `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
          Name: `Court ${index + 1}`,
          Category: spec.category,
          sessions: spec.sessions,
        }),
      ),
    ),
});

interface ScenarioParts {
  readonly dayIndex: number;
  readonly nowMinute: number;
  readonly second: number;
  readonly advancedBookingDays: number;
  readonly releaseMinute: number;
  readonly daysAhead: number;
  readonly offset: number;
  readonly response: GeneratedResponse;
}

function scenario(parts: ScenarioParts): ProviderScenario {
  const today: LondonDate = FIRST_TODAY.plusDays(parts.dayIndex);
  const venue: ClubSparkVenue = {
    system: "clubspark",
    venueIdentifier: "GeneratedVenue",
    advancedBookingDays: parts.advancedBookingDays,
    releaseMinute: parts.releaseMinute,
    bookingPageUrl:
      "https://www.lta.org.uk/play/book-a-tennis-court/courts/generated_00000000-0000-0000-0000-000000000000/",
  };
  return {
    instant: new Date(
      FIRST_TODAY_UTC_MS + parts.dayIndex * DAY_MS + parts.nowMinute * 60_000 + parts.second * 1000,
    ),
    today,
    nowMinute: parts.nowMinute,
    offset: parts.offset,
    date: today.plusDays(parts.offset),
    venue,
    court: { id: CourtId.of("generated-clubspark"), displayName: "Generated ClubSpark", venue, daysAhead: parts.daysAhead, location: { lat: 51.5, lng: -0.1 }, area: "Islington", courtCount: 1 },
    response: parts.response,
  };
}

const commonParts = {
  dayIndex: fc.integer({ min: 0, max: TODAYS - 1 }),
  nowMinute: fc.integer({ min: 0, max: 1439 }),
  second: fc.integer({ min: 0, max: 59 }),
  daysAhead: fc.integer({ min: 0, max: 14 }),
  response: generatedResponse,
};

/** Any window, clock and date, including past dates, dates past the window and the newest day before release. */
export const anyScenario: fc.Arbitrary<ProviderScenario> = fc
  .record({
    ...commonParts,
    advancedBookingDays: fc.integer({ min: 0, max: 14 }),
    releaseMinute: fc.integer({ min: 0, max: 1439 }),
    offset: fc.integer({ min: -3, max: 16 }),
  })
  .map(scenario);

/**
 * A date that is Window_Open, built rather than filtered: the offset is within the window, and on the newest day the
 * release minute is at most the current minute. So Properties 1, 3 and 4 see slots in most runs.
 */
export const openScenario: fc.Arbitrary<ProviderScenario> = fc
  .record({
    ...commonParts,
    advancedBookingDays: fc.integer({ min: 0, max: 14 }),
    rawRelease: fc.integer({ min: 0, max: 1439 }),
    rawOffset: fc.integer({ min: 0, max: 16 }),
  })
  .map(
    (parts: {
      dayIndex: number;
      nowMinute: number;
      second: number;
      daysAhead: number;
      response: GeneratedResponse;
      advancedBookingDays: number;
      rawRelease: number;
      rawOffset: number;
    }): ProviderScenario => {
      const limit: number = parts.advancedBookingDays;
      const offset: number = limit === 0 ? parts.rawOffset : parts.rawOffset % (limit + 1);
      const newest: boolean = limit > 0 && offset === limit;
      return scenario({
        ...parts,
        offset,
        releaseMinute: newest ? parts.rawRelease % (parts.nowMinute + 1) : parts.rawRelease,
      });
    },
  );

function wireRestrictions(kind: RestrictionsKind): Record<string, unknown> {
  switch (kind) {
    case "absent":
      return {};
    case "null":
      return { Restrictions: null };
    case "empty":
      return { Restrictions: [] };
    case "some":
      return { Restrictions: [{ RoleID: "members-only" }] };
  }
}

/** The generated day as a GetVenueSessions body for `date` alone; servingRange pads it to any requested range. */
export function toWireBody(response: GeneratedResponse, date: LondonDate): unknown {
  return {
    TimeZone: "Europe/London",
    EarliestStartTime: 420,
    LatestEndTime: 1320,
    MinimumInterval: response.MinimumInterval,
    Resources: response.resources.map((resource: GeneratedResource) => ({
      ID: resource.ID,
      Name: resource.Name,
      Category: resource.Category,
      Days: [
        {
          Date: wireDate(date),
          Sessions: resource.sessions.map((s: GeneratedSession) => ({
            StartTime: s.StartTime,
            EndTime: s.EndTime,
            Interval: s.Interval,
            Capacity: s.Capacity,
            Category: s.Category,
            ...(s.Cost === undefined ? {} : { Cost: s.Cost }),
            ...wireRestrictions(s.restrictions),
          })),
        },
      ],
    })),
  };
}
