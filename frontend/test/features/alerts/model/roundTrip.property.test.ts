// Opening the editor and saving without a change must give the backend back what it stored, or a user who only
// glances at /alerts silently loses an hour or a court (S10 R15.4, design Property 2). Stored preferences may come
// from the CLI or an older client, so they needn't look like anything the editor writes: windows in any order,
// touching windows on one day (10–12 and 12–14), several windows a day, and Sunday (day 0) as well as the
// Monday-first days.
//
// The generator builds responses that pass the PreferencesResponse schema, and each one is checked against
// Preferences.restore (the backend's rule for what can be stored) so the input space is exactly "what the domain
// could have saved". The oracle compares sets: courts, the (day, hour) pairs the windows cover, and active. Window
// boundaries are free to change, since merging touching windows keeps the same hours.
import { PreferencesResponse } from "@tennis/api-contracts";
import * as fc from "fast-check";
import { CourtId } from "../../../../../backend/src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../../backend/src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../../backend/src/domain/preferences/Preferences";
import { UserId } from "../../../../../backend/src/domain/shared/UserId";
import { fromResponse } from "../../../../src/features/alerts/model/fromResponse";
import { toBody } from "../../../../src/features/alerts/model/toBody";
import { preferencesResponse } from "./states";
type Window = PreferencesResponse["dayTimeWindows"][number];
const DAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];
const USER_ID: UserId = UserId.of("0b6f5a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b");
/** Any court ID the domain's format allows, not only catalogue ones: restore doesn't check the catalogue (S03 D6). */
const courtIdArb: fc.Arbitrary<string> = fc.stringMatching(/^[a-z0-9-]{1,64}$/);
const courtsArb: fc.Arbitrary<string[]> = fc.uniqueArray(courtIdArb, { minLength: 1, maxLength: 10 });
/**
 * One day's windows: cut the day at up to 6 distinct hours and keep a random subset of the segments between
 * consecutive cuts. Segments share no hour, so restore accepts them, but kept neighbours touch.
 */
function dayWindowsArb(day: number): fc.Arbitrary<Window[]> {
  const cut: fc.Arbitrary<Window[]> = fc
    .uniqueArray(fc.integer({ min: 0, max: 24 }), { maxLength: 6 })
    .map((cuts: number[]) => [...cuts].sort((a: number, b: number) => a - b))
    .chain((cuts: number[]) =>
      fc.array(fc.boolean(), { minLength: Math.max(cuts.length - 1, 0), maxLength: Math.max(cuts.length - 1, 0) }).map(
        (keep: boolean[]) =>
          keep.flatMap((kept: boolean, i: number): Window[] =>
            kept ? [{ day, hourStart: cuts[i]!, hourEnd: cuts[i + 1]! }] : [],
          ),
      ),
    );
  // The whole day is weighted in because uniform cuts rarely produce it.
  const wholeDay: fc.Arbitrary<Window[]> = fc.constant<Window[]>([{ day, hourStart: 0, hourEnd: 24 }]);
  return fc.oneof({ arbitrary: cut, weight: 5 }, { arbitrary: wholeDay, weight: 1 });
}
/** Independent windows on every day: mostly perDay-shaped responses. */
const perDayWindowsArb: fc.Arbitrary<Window[]> = fc
  .tuple(...DAYS.map(dayWindowsArb))
  .map((days: Window[][]) => days.flat());
/** One identical range on some days, the shape that fromResponse reads as same mode (R15.2). */
const sameWindowsArb: fc.Arbitrary<Window[]> = fc
  .tuple(
    fc.subarray([...DAYS], { minLength: 1 }),
    fc.uniqueArray(fc.integer({ min: 0, max: 24 }), { minLength: 2, maxLength: 2 }),
  )
  .map(([days, [a, b]]: [number[], number[]]) =>
    days.map((day: number) => ({ day, hourStart: Math.min(a!, b!), hourEnd: Math.max(a!, b!) })),
  );
/** At least one window, in a shuffled order, as a stored item or a CLI save may list them. */
const windowsArb: fc.Arbitrary<Window[]> = fc
  .oneof(perDayWindowsArb, sameWindowsArb)
  .filter((windows: Window[]) => windows.length > 0)
  .chain((windows: Window[]) =>
    fc.shuffledSubarray(windows, { minLength: windows.length, maxLength: windows.length }),
  );
const responseArb: fc.Arbitrary<PreferencesResponse> = fc
  .record({
    courts: courtsArb,
    windows: windowsArb,
    active: fc.boolean(),
    name: fc.option(fc.constantFrom("Alex", "Sam Jones"), { nil: undefined }),
  })
  .map(({ courts, windows, active, name }) =>
    preferencesResponse(windows, { courts, active, ...(name === undefined ? {} : { name }) }),
  );
/** The response as the domain would have stored it. Throws, failing the property, if the generator strays. */
function restore(response: PreferencesResponse): Preferences {
  return Preferences.restore({
    userId: USER_ID,
    email: response.email,
    name: response.name,
    courts: response.courts.map((id: string) => CourtId.of(id)),
    windows: response.dayTimeWindows.map((window: Window) => DayTimeWindow.of(window)),
    active: response.active,
  });
}
/** The distinct (day, hour) pairs the windows cover, as sorted "day#hour" strings. */
function dayHours(windows: readonly Window[]): string[] {
  const pairs: Set<string> = new Set<string>();
  for (const window of windows) {
    for (let hour: number = window.hourStart; hour < window.hourEnd; hour += 1) {
      pairs.add(`${window.day}#${hour}`);
    }
  }
  return [...pairs].sort();
}
describe("R15.4 toBody(fromResponse(r)) round-trips stored preferences", () => {
  // Feature: 10-frontend-app, Property 2: The editor round-trips any valid stored preferences
  // **Validates: Requirements 15.4**
  it("Property 2: keeps the same courts, the same (day, hour) pairs and the same active flag", async () => {
    await fc.assert(
      fc.property(responseArb, (response: PreferencesResponse) => {
        expect(PreferencesResponse.safeParse(response).success).toBe(true);
        restore(response);
        const body = toBody(fromResponse(response));
        expect([...new Set(body.courts)].sort()).toEqual([...response.courts].sort());
        expect(dayHours(body.dayTimeWindows)).toEqual(dayHours(response.dayTimeWindows));
        expect(body.active).toBe(response.active);
      }),
      { numRuns: 100 },
    );
  });
});
