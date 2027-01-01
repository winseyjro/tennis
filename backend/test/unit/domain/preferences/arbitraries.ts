// Shared fast-check generators for the Preferences property tests (task 4.5; 4.6 and 4.7 import this file read-only).
// Generators specific to one property stay in that property's file, so a change here can't reshape another
// property's input space without showing up in this file's diff.
//
// Every generated value carries the plain literals it was built from (court ID strings, window props, active), so an
// oracle can compute its expectation from those literals with plain loops instead of reading the Preferences back.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { type PreferencePolicy, Preferences } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { COURT_ID_POOL, DAY_MS, londonDateStringArb, MAX_YEAR, startTimeArb, uuidArb } from "../arbitraries";

/** A window as plain numbers, the shape an oracle reads. */
export interface WindowLiteral {
  readonly day: number;
  readonly hourStart: number;
  readonly hourEnd: number;
}

/** A valid Preferences together with the literals it was built from. */
export interface GeneratedPreferences {
  readonly preferences: Preferences;
  /** Court IDs in the order given to the factory (create keeps it, R5.1). */
  readonly courts: readonly string[];
  /** Windows in the order given to the factory, which is shuffled, so create's and restore's sort is exercised. */
  readonly windows: readonly WindowLiteral[];
  readonly active: boolean;
  readonly email: string;
  readonly name: string | undefined;
  /** Which factory built it: create checks the catalogue and caps, restore doesn't (D6). */
  readonly via: "create" | "restore";
}

/**
 * A court that restore accepts but create rejects (not in PREFERENCES_CATALOGUE), standing in for a court removed
 * from the catalogue after the user saved it (D6). It is also a valid slot court, so wants() is tested against it.
 */
export const OFF_CATALOGUE_COURT_ID = "closed-court";

/** The shared court pool, all in the catalogue, so create accepts any subset of it. */
export const PREFERENCES_COURT_IDS: readonly string[] = COURT_ID_POOL;

function court(id: string): Court {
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

/** A test catalogue of the whole pool, independent of COURTS, so the tests keep working when S05 adds courts. */
export const PREFERENCES_CATALOGUE: CourtCatalogue = new CourtCatalogue(PREFERENCES_COURT_IDS.map(court));

/** The most courts a generated Preferences lists. Below the pool size, so some pool courts are always left out. */
export const MAX_GENERATED_COURTS = 3;

/**
 * Caps that every generated input fits under (at most 3 courts × 7 days × 24 hours = 504 rows), so create never
 * rejects a generated input for its size. Validation tests that exercise the caps build their own policy.
 */
export const GENEROUS_POLICY: PreferencePolicy = {
  catalogue: PREFERENCES_CATALOGUE,
  maxCourts: MAX_GENERATED_COURTS,
  maxSubscriptionRows: MAX_GENERATED_COURTS * 7 * 24,
};

/**
 * One day's windows: cut the day at 2–6 distinct hours from 0 to 24 and keep a random non-empty subset of the
 * segments between consecutive cuts. Segments never share an hour, so the windows never overlap (R5.7, D9), but two
 * kept neighbours touch (10–12 and 12–14), which create must accept. The whole day {d, 0, 24} is weighted in
 * because uniform cuts rarely produce it.
 */
function dayWindowsArb(day: number): fc.Arbitrary<WindowLiteral[]> {
  const cut: fc.Arbitrary<WindowLiteral[]> = fc
    .uniqueArray(fc.integer({ min: 0, max: 24 }), { minLength: 2, maxLength: 6 })
    .chain((cuts: number[]): fc.Arbitrary<WindowLiteral[]> => {
      const sorted: number[] = [...cuts].sort((a: number, b: number) => a - b);
      const segments: WindowLiteral[] = sorted
        .slice(1)
        .map((hourEnd: number, i: number): WindowLiteral => ({ day, hourStart: sorted[i] ?? 0, hourEnd }));
      return fc.subarray(segments, { minLength: 1 });
    });
  return fc.oneof(
    { arbitrary: cut, weight: 4 },
    { arbitrary: fc.constant<WindowLiteral[]>([{ day, hourStart: 0, hourEnd: 24 }]), weight: 1 },
  );
}

/** 1–7 distinct days, each with one or more non-overlapping windows, in shuffled order. Always at least one window. */
export const windowsArb: fc.Arbitrary<WindowLiteral[]> = fc
  .uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 })
  .chain((days: number[]) => fc.tuple(...days.map(dayWindowsArb)))
  .map((perDay: WindowLiteral[][]): WindowLiteral[] => perDay.flat())
  .chain((windows: WindowLiteral[]) => fc.shuffledSubarray(windows, { minLength: windows.length }));

/** Emails that pass the R5.8 shape rule. Content doesn't affect matching, so a short list is enough. */
export const emailArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("alex@example.com", "a@b", "sam.o'neil+tennis@example.co.uk"),
  fc.integer({ min: 0, max: 9999 }).map((n: number): string => `user${n}@example.com`),
);

/** Names that pass R5.9, or none. Includes padding and HTML-special characters, which a name may contain. */
export const nameArb: fc.Arbitrary<string | undefined> = fc.option(
  fc.constantFrom("Alex", "  Sam  ", "Zoë", "<b>&\"'"),
  { nil: undefined },
);

interface Literals {
  readonly userId: string;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly string[];
  readonly windows: readonly WindowLiteral[];
  readonly active: boolean;
}

function literalsArb(courtPool: readonly string[], active: fc.Arbitrary<boolean>): fc.Arbitrary<Literals> {
  return fc.record({
    userId: uuidArb,
    email: emailArb,
    name: nameArb,
    // shuffledSubarray gives distinct courts in random order, so create's "input order" rule is exercised.
    courts: fc.shuffledSubarray([...courtPool], { minLength: 1, maxLength: MAX_GENERATED_COURTS }),
    windows: windowsArb,
    active,
  });
}

export interface PreferencesArbOptions {
  /** Fix active or inactive; omitted, both come up. */
  readonly active?: boolean;
  /** Which factory to build through; omitted, both come up. */
  readonly via?: "create" | "restore";
}

/**
 * Valid Preferences, built through Preferences.create with GENEROUS_POLICY or through Preferences.restore. The
 * restore branch may list OFF_CATALOGUE_COURT_ID, which only restore accepts (D6). Both factories throw on invalid
 * input, so a generator bug shows up as a thrown ValidationError rather than as a silently different value.
 */
export function preferencesArb(options: PreferencesArbOptions = {}): fc.Arbitrary<GeneratedPreferences> {
  const active: fc.Arbitrary<boolean> = options.active === undefined ? fc.boolean() : fc.constant(options.active);

  const created: fc.Arbitrary<GeneratedPreferences> = literalsArb(PREFERENCES_COURT_IDS, active).map(
    (l: Literals): GeneratedPreferences => ({
      preferences: Preferences.create(
        {
          userId: UserId.of(l.userId),
          email: l.email,
          name: l.name,
          courts: l.courts,
          windows: l.windows,
          active: l.active,
        },
        GENEROUS_POLICY,
      ),
      ...l,
      via: "create",
    }),
  );

  const restored: fc.Arbitrary<GeneratedPreferences> = literalsArb(
    [...PREFERENCES_COURT_IDS, OFF_CATALOGUE_COURT_ID],
    active,
  ).map(
    (l: Literals): GeneratedPreferences => ({
      preferences: Preferences.restore({
        userId: UserId.of(l.userId),
        email: l.email,
        name: l.name,
        courts: l.courts.map((id: string): CourtId => CourtId.of(id)),
        windows: l.windows.map((w: WindowLiteral): DayTimeWindow => DayTimeWindow.of(w)),
        active: l.active,
      }),
      ...l,
      via: "restore",
    }),
  );

  if (options.via === "create") {
    return created;
  }
  if (options.via === "restore") {
    return restored;
  }
  return fc.oneof(created, restored);
}

/** A slot as its three raw parts plus the parsed SlotId, so an oracle can read the parts directly. */
export interface SlotLiteral {
  readonly courtId: string;
  readonly date: string;
  readonly startTime: string;
  readonly slotId: SlotId;
}

/** The oracle's weekday: Date.UTC on the raw YYYY-MM-DD parts, 0 = Sunday. Doesn't use LondonDate. */
export function weekdayOfIsoDate(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year ?? Number.NaN, (month ?? Number.NaN) - 1, day ?? Number.NaN)).getUTCDay();
}

/** The oracle's hour: the first two characters of HH:mm. Doesn't use SlotId.startHour. */
export function hourOfStartTime(startTime: string): number {
  return Number(startTime.slice(0, 2));
}

function isoDatePlusDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function slotLiteral(courtId: string, date: string, startTime: string): SlotLiteral {
  return { courtId, date, startTime, slotId: SlotId.parse(`${courtId}#${date}#${startTime}`) };
}

/**
 * Slots for testing one Preferences against. A uniform slot almost never matches, so most are steered: the court is
 * one of the preferences' courts (or another pool court, or the off-catalogue one), the date is moved onto one of
 * the windows' weekdays (or one day off it), and the start hour is at or next to that window's edges, with minutes
 * 00, 30 or 59. That puts both sides of the court, day and `hourStart ≤ hour < hourEnd` checks in play.
 */
export function slotNearArb(generated: GeneratedPreferences): fc.Arbitrary<SlotLiteral> {
  const allCourts: readonly string[] = [...PREFERENCES_COURT_IDS, OFF_CATALOGUE_COURT_ID];
  const uniform: fc.Arbitrary<SlotLiteral> = fc
    .tuple(fc.constantFrom(...allCourts), londonDateStringArb, startTimeArb)
    .map(([courtId, date, startTime]: [string, string, string]): SlotLiteral => slotLiteral(courtId, date, startTime));

  const steered: fc.Arbitrary<SlotLiteral> = fc
    .record({
      courtId: fc.oneof(
        { arbitrary: fc.constantFrom(...generated.courts), weight: 3 },
        { arbitrary: fc.constantFrom(...allCourts), weight: 1 },
      ),
      window: fc.constantFrom(...generated.windows),
      date: londonDateStringArb,
      dayShift: fc.constantFrom(0, 0, 0, -1, 1),
      edge: fc.constantFrom(-1, 0, 1, 2),
      minute: fc.constantFrom(0, 30, 59),
    })
    .map(({ courtId, window, date, dayShift, edge, minute }): SlotLiteral => {
      // hourStart − 1, hourStart, hourEnd − 1 or hourEnd, clamped to a real start hour.
      const raw: number = [window.hourStart - 1, window.hourStart, window.hourEnd - 1, window.hourEnd][edge + 1] ?? 0;
      const hour: number = Math.min(23, Math.max(0, raw));
      // Forward to the window's weekday (0–6 days), then optionally one day off; back a week if that leaves 2100.
      const toWindowDay: number = (window.day - weekdayOfIsoDate(date) + 7) % 7;
      let shifted: string = isoDatePlusDays(date, toWindowDay + dayShift);
      if (shifted > `${MAX_YEAR}-12-31`) {
        shifted = isoDatePlusDays(shifted, -7);
      }
      return slotLiteral(courtId, shifted, `${pad2(hour)}:${pad2(minute)}`);
    });

  return fc.oneof({ arbitrary: uniform, weight: 1 }, { arbitrary: steered, weight: 3 });
}

/** Preferences paired with a slot steered at them. */
export function preferencesAndSlotArb(
  options: PreferencesArbOptions = {},
): fc.Arbitrary<{ readonly generated: GeneratedPreferences; readonly slot: SlotLiteral }> {
  return preferencesArb(options).chain((generated: GeneratedPreferences) =>
    slotNearArb(generated).map((slot: SlotLiteral) => ({ generated, slot })),
  );
}
