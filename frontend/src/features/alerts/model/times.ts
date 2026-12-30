// The current mode's times, day by day. courtHours, validate and toBody all read them from here, so the meter, the
// Save button and the saved body can't disagree about which mode's times count.
import { DAYS, type DayRanges, type EditorState } from "./editorState";
import { normalise } from "./normalise";

/** Days 0 to 6 that have at least one range, each day's ranges normalised. */
export function currentTimes(state: EditorState): DayRanges[] {
  return DAYS.map(
    (day): DayRanges => ({
      day,
      ranges:
        state.mode === "same" ? (state.same.days.has(day) ? [state.same.range] : []) : normalise(state.perDay[day]),
    }),
  ).filter((entry: DayRanges) => entry.ranges.length > 0);
}
