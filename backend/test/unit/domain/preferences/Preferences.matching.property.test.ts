// Feature: 03-domain-model, Property 3: Matching and subscription keys agree
// **Validates: Requirements 4.4, 7.2, 7.3, 7.4, 7.5, 7.6**
//
// The stream handler finds users by CourtDayHour.fromSlot (AP-04) and the notifier filters slots with wants(), so the
// two must agree for every slot or a user is queued and then sent nothing, or never queued at all (D4, D7). The first
// check compares the two domain paths directly (R7.5). Because both could share one bug, the second check compares
// wants() with an oracle that reads only the literals the preferences were built from and the raw slot strings, with
// the weekday from Date.UTC and the hour from the HH of HH:mm (R7.3, R7.4, R7.6, and R4.4 through fromSlot).
//
// Generated preferences come through both create and restore, active and inactive (R7.2), with several
// non-overlapping windows per day; slots are steered at the preferences' courts, window days and window edges, so
// matches and near misses both come up often (see ./arbitraries).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import type { Preferences } from "../../../../src/domain/preferences/Preferences";
import {
  type GeneratedPreferences,
  hourOfStartTime,
  preferencesAndSlotArb,
  type SlotLiteral,
  weekdayOfIsoDate,
  type WindowLiteral,
} from "./arbitraries";

const RUNS = 100;

/** R7.5: wants() and the key list agree, by key value. */
function keysContainSlot(preferences: Preferences, slot: SlotLiteral): boolean {
  const key: CourtDayHour = CourtDayHour.fromSlot(slot.slotId);
  return preferences.subscriptionKeys().some((candidate: CourtDayHour): boolean => candidate.equals(key));
}

/** R7.3: active, the court is listed, and some window has the slot's weekday and start hour, from literals only. */
function oracleWants(generated: GeneratedPreferences, slot: SlotLiteral): boolean {
  const weekday: number = weekdayOfIsoDate(slot.date);
  const hour: number = hourOfStartTime(slot.startTime);
  return (
    generated.active &&
    generated.courts.includes(slot.courtId) &&
    generated.windows.some(
      (w: WindowLiteral): boolean => w.day === weekday && w.hourStart <= hour && hour < w.hourEnd,
    )
  );
}

describe("Feature: 03-domain-model, Property 3: Matching and subscription keys agree", () => {
  it("R7.5 / R7.2 wants(slot) ⇔ subscriptionKeys() contains CourtDayHour.fromSlot(slot), also after pause()", async () => {
    await fc.assert(
      fc.property(preferencesAndSlotArb(), ({ generated, slot }): void => {
        const { preferences } = generated;
        expect(preferences.wants(slot.slotId)).toBe(keysContainSlot(preferences, slot));
        // pause() is the other way to reach inactive preferences; it must agree too, as no keys and no wants.
        const paused: Preferences = preferences.pause();
        expect(paused.wants(slot.slotId)).toBe(false);
        expect(paused.subscriptionKeys()).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("R7.3 / R7.4 / R7.6 / R4.4 wants(slot) ⇔ active, court listed and a window holds the slot's weekday and HH", async () => {
    await fc.assert(
      fc.property(preferencesAndSlotArb(), ({ generated, slot }): void => {
        const expected: boolean = oracleWants(generated, slot);
        expect(generated.preferences.wants(slot.slotId)).toBe(expected);
        expect(keysContainSlot(generated.preferences, slot)).toBe(expected);
      }),
      { numRuns: RUNS },
    );
  });
});
