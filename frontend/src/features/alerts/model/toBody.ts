// The PUT /me/preferences body for the current mode's times (S10 R15.7). Windows are sorted by day, then start,
// the order Preferences keeps them in, so an unchanged save sends what the server already holds.
import type { PreferencesBody } from "@tennis/api-contracts";
import type { DayRanges, EditorState, HourRange } from "./editorState";
import { currentTimes } from "./times";

export function toBody(state: EditorState): PreferencesBody {
  return {
    courts: [...state.courts],
    dayTimeWindows: currentTimes(state).flatMap((entry: DayRanges) =>
      entry.ranges.map((range: HourRange) => ({ day: entry.day, hourStart: range.start, hourEnd: range.end })),
    ),
    active: state.active,
  };
}
