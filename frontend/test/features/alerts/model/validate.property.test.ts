// The editor disables Save while validate reports a problem, and the PUT goes to Preferences.create on the server.
// If the two disagree, either the user can't save something the API would take or the save fails with a 400 the
// editor didn't predict (S10 R15.5, R15.6, design Property 3). Court_Hours drives the meter, so it must also equal
// the number of CourtSubscription rows the domain would write.
//
// The domain is imported from backend/src/domain in this test only (R5.9 applies to frontend/src). It gets the real
// catalogue and the limits GET /courts returns (10 courts, 50 rows); the client gets the same courts as a
// Courts_Response would list them.
//
// Generated states are mostly catalogue courts, sometimes with IDs the catalogue doesn't hold (well-formed or not,
// and sometimes more than maxCourts in total), in either mode, with the other mode's part filled in too, so validate
// and courtHours must read the same mode toBody does. perDay ranges are normalised, as the Editor_State always
// holds them (design "Alerts editor model"); they're built from hour sets here rather than by normalise, so this
// property doesn't depend on Property 1's function.
//
// With three catalogue courts and maxCourts 10, more than 10 courts always includes unknown ones, so the court cap
// never decides the verdict on its own here; validate.test.ts checks tooManyCourts with maxCourts 2.
import type { CourtView } from "@tennis/api-contracts";
import * as fc from "fast-check";
import type { Court } from "../../../../../backend/src/domain/courts/Court";
import { CourtCatalogue } from "../../../../../backend/src/domain/courts/CourtCatalogue";
import { COURTS as CATALOGUE_COURTS } from "../../../../../backend/src/domain/courts/courts";
import {
  type PreferencePolicy,
  Preferences,
  type PreferencesInput,
} from "../../../../../backend/src/domain/preferences/Preferences";
import { UserId } from "../../../../../backend/src/domain/shared/UserId";
import { courtHours } from "../../../../src/features/alerts/model/courtHours";
import type { Day, EditorState, HourRange } from "../../../../src/features/alerts/model/editorState";
import { toBody } from "../../../../src/features/alerts/model/toBody";
import { validate } from "../../../../src/features/alerts/model/validate";
import { LIMITS } from "./states";
const DAYS: readonly Day[] = [0, 1, 2, 3, 4, 5, 6];
const USER_ID: UserId = UserId.of("0b6f5a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b");
const CATALOGUE_IDS: readonly string[] = CATALOGUE_COURTS.map((court: Court) => court.id.value);
/** The catalogue as GET /courts lists it; the template's value doesn't matter to validate. */
const COURT_VIEWS: readonly CourtView[] = CATALOGUE_COURTS.map((court: Court) => ({
  id: court.id.value,
  name: court.displayName,
  providerName: court.venue.system === "better" ? "Better" : "ClubSpark",
  bookingUrlTemplate: `https://bookings.example.org/${court.id.value}/{date}`,
  lat: court.location.lat,
  lng: court.location.lng,
  area: court.area,
  courtCount: court.courtCount,
}));
const POLICY: PreferencePolicy = {
  catalogue: new CourtCatalogue(CATALOGUE_COURTS),
  maxCourts: LIMITS.maxCourts,
  maxSubscriptionRows: LIMITS.maxSubscriptionRows,
};
/** The same rules without the row cap, so the domain's key count can be read for states above the cap too. */
const UNCAPPED_POLICY: PreferencePolicy = { ...POLICY, maxSubscriptionRows: Number.MAX_SAFE_INTEGER };
/** IDs the catalogue doesn't hold: some well-formed (unknown court), some not (invalid court ID), all ≤ 64 chars. */
const unknownCourtIdArb: fc.Arbitrary<string> = fc
  .oneof(fc.stringMatching(/^[a-z0-9-]{1,64}$/), fc.string({ maxLength: 64 }))
  .filter((id: string) => !CATALOGUE_IDS.includes(id));
const courtsArb: fc.Arbitrary<ReadonlySet<string>> = fc
  .tuple(
    fc.subarray([...CATALOGUE_IDS]),
    fc.oneof(
      { arbitrary: fc.constant<string[]>([]), weight: 4 },
      { arbitrary: fc.uniqueArray(unknownCourtIdArb, { minLength: 1, maxLength: 12 }), weight: 1 },
    ),
  )
  .map(([known, unknown]: [string[], string[]]) => new Set([...known, ...unknown]));
/** 0 ≤ start < end ≤ 24 (R15.1). */
const rangeArb: fc.Arbitrary<HourRange> = fc
  .uniqueArray(fc.integer({ min: 0, max: 24 }), { minLength: 2, maxLength: 2 })
  .map(([a, b]: number[]) => ({ start: Math.min(a!, b!), end: Math.max(a!, b!) }));
/** The maximal runs of consecutive hours: sorted, none overlapping or touching. */
function runs(hours: ReadonlySet<number>): HourRange[] {
  const result: HourRange[] = [];
  for (let hour: number = 0; hour < 24; hour += 1) {
    if (!hours.has(hour)) {
      continue;
    }
    const last: HourRange | undefined = result[result.length - 1];
    if (last !== undefined && last.end === hour) {
      result[result.length - 1] = { start: last.start, end: hour + 1 };
    } else {
      result.push({ start: hour, end: hour + 1 });
    }
  }
  return result;
}
/** One day's normalised ranges: often empty, otherwise the union of up to three ranges. */
const dayRangesArb: fc.Arbitrary<HourRange[]> = fc.oneof(
  { arbitrary: fc.constant<HourRange[]>([]), weight: 3 },
  {
    arbitrary: fc.array(rangeArb, { minLength: 1, maxLength: 3 }).map((ranges: HourRange[]) => {
      const hours: Set<number> = new Set<number>();
      for (const range of ranges) {
        for (let hour: number = range.start; hour < range.end; hour += 1) {
          hours.add(hour);
        }
      }
      return runs(hours);
    }),
    weight: 2,
  },
);
const perDayArb: fc.Arbitrary<EditorState["perDay"]> = fc
  .tuple(...DAYS.map(() => dayRangesArb))
  .map(([d0, d1, d2, d3, d4, d5, d6]: HourRange[][]) => ({ 0: d0!, 1: d1!, 2: d2!, 3: d3!, 4: d4!, 5: d5!, 6: d6! }));
const stateArb: fc.Arbitrary<EditorState> = fc.record({
  courts: courtsArb,
  mode: fc.constantFrom<EditorState["mode"]>("same", "perDay"),
  same: fc.record({
    days: fc.subarray([...DAYS]).map((days: Day[]) => new Set(days) as ReadonlySet<Day>),
    range: rangeArb,
  }),
  perDay: perDayArb,
  active: fc.boolean(),
});
/** What the PUT handler gives Preferences.create: the body plus identity fields from the token. */
function input(state: EditorState, active: boolean): PreferencesInput {
  const body = toBody(state);
  return { userId: USER_ID, email: "player@example.com", courts: body.courts, windows: body.dayTimeWindows, active };
}
/** The domain's verdict: the Preferences, or undefined when create throws its ValidationError. */
function create(preferencesInput: PreferencesInput, policy: PreferencePolicy): Preferences | undefined {
  try {
    return Preferences.create(preferencesInput, policy);
  } catch {
    return undefined;
  }
}
describe("R15.6 validate agrees with Preferences.create", () => {
  // Feature: 10-frontend-app, Property 3: The client's verdict agrees with the domain
  // **Validates: Requirements 15.5, 15.6**
  it("Property 3: validate reports no problem exactly when create accepts toBody(state), and courtHours is the domain's key count", async () => {
    await fc.assert(
      fc.property(stateArb, (state: EditorState) => {
        const accepted: boolean = create(input(state, state.active), POLICY) !== undefined;
        expect(validate(state, COURT_VIEWS, LIMITS).length === 0).toBe(accepted);
        // subscriptionKeys() is empty while paused (S03 D7), but the meter counts a paused state's choices too, so the
        // key count is read from the same choices with active true.
        const uncapped: Preferences | undefined = create(input(state, true), UNCAPPED_POLICY);
        if (uncapped !== undefined) {
          expect(courtHours(state)).toBe(uncapped.subscriptionKeys().length);
        }
      }),
      { numRuns: 100 },
    );
  });
});
