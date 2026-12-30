// Court_Hours is the number of CourtSubscription rows a save would write, which the backend caps at
// maxSubscriptionRows (S10 R15.5, R15.6). It counts a paused state's choices too, because the API checks the cap
// whether or not alerts are on.
import type { DayRanges, EditorState, HourRange } from "./editorState";
import { currentTimes } from "./times";

/** Courts × distinct (day, hour) pairs in the current mode. */
export function courtHours(state: EditorState): number {
  return state.courts.size * dayHours(currentTimes(state));
}

/** Each day's ranges are normalised, so their lengths add up to the distinct hours with no double counting. */
function dayHours(times: readonly DayRanges[]): number {
  return times.reduce(
    (total: number, entry: DayRanges) =>
      total + entry.ranges.reduce((sum: number, range: HourRange) => sum + range.end - range.start, 0),
    0,
  );
}
