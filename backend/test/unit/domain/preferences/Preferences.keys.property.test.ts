// Feature: 03-domain-model, Property 4: Subscription keys are the court × hour expansion, each once
// **Validates: Requirements 7.1, 7.2**
//
// SyncSubscriptions writes one CourtSubscription row per key (AP-13), so a missing key means a user is never queued
// for that hour, and a repeated key would make reconcile and the row cap disagree with the stored rows. The oracle
// expands the literals the preferences were built from (court ID strings × each window's hours) with plain loops into
// `court#day#hour` strings, spelled with String(n) so there are no leading zeros, de-duplicated with a Set and sorted
// in code-unit order. It never reads the Preferences back, so a bug shared by subscriptionKeys and the factories'
// window handling still shows up.
//
// Generated preferences come through both create and restore, active and inactive (R7.2), with several
// non-overlapping, sometimes touching windows per day (see ./arbitraries).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import type { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { type GeneratedPreferences, preferencesArb, type WindowLiteral } from "./arbitraries";

const RUNS = 100;

/** Code-unit order, the order subscriptionKeys promises (not localeCompare, which depends on the process locale). */
function byCodeUnit(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

/** The distinct (day, hour) pairs the windows cover, as "day#hour" strings. */
function oracleDayHours(windows: readonly WindowLiteral[]): Set<string> {
  const pairs = new Set<string>();
  for (const w of windows) {
    for (let hour = w.hourStart; hour < w.hourEnd; hour += 1) {
      pairs.add(`${String(w.day)}#${String(hour)}`);
    }
  }
  return pairs;
}

/** R7.1: every court × every distinct (day, hour), each once, sorted. R7.2: nothing when inactive. */
function oracleKeys(generated: GeneratedPreferences): string[] {
  if (!generated.active) {
    return [];
  }
  const keys = new Set<string>();
  for (const court of generated.courts) {
    for (const pair of oracleDayHours(generated.windows)) {
      keys.add(`${court}#${pair}`);
    }
  }
  return [...keys].sort(byCodeUnit);
}

describe("Feature: 03-domain-model, Property 4: Subscription keys are the court × hour expansion, each once", () => {
  it("R7.1 active: the keys are courts × distinct (day, hour), each once, sorted, with matching fields", async () => {
    await fc.assert(
      fc.property(preferencesArb({ active: true }), (generated: GeneratedPreferences): void => {
        const keys: readonly CourtDayHour[] = generated.preferences.subscriptionKeys();
        const texts: string[] = keys.map((key: CourtDayHour): string => key.toString());

        // Exact list equality covers the set, the order and the absence of repeats at once.
        expect(texts).toEqual(oracleKeys(generated));
        expect(new Set(texts).size).toBe(texts.length);
        expect(keys).toHaveLength(generated.courts.length * oracleDayHours(generated.windows).size);

        // toString could hide a field bug (for example a wrong day spelled right), so check the fields too.
        for (const key of keys) {
          const [court, day, hour] = key.toString().split("#");
          expect(key.courtId.value).toBe(court);
          expect(key.day).toBe(Number(day));
          expect(key.hour).toBe(Number(hour));
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("R7.2 inactive, and pause() of active: no keys", async () => {
    await fc.assert(
      fc.property(preferencesArb(), (generated: GeneratedPreferences): void => {
        if (!generated.active) {
          expect(generated.preferences.subscriptionKeys()).toEqual([]);
        }
        expect(generated.preferences.pause().subscriptionKeys()).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});
