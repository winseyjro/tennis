// The editor opens on whatever is stored, including sets saved by the CLI or an older client, so any valid
// PreferencesResponse must have a faithful Editor_State (S10 R15.2, Property 2). Same mode can only show one range on
// every listed day; anything else opens in perDay mode, which can show any set.
import type { PreferencesResponse } from "@tennis/api-contracts";
import { DAYS, type Day, type EditorState, type HourRange } from "./editorState";
import { normalise } from "./normalise";

/** Same mode's range when the response opens in perDay mode: weekday evenings, the most common choice. */
const DEFAULT_RANGE: HourRange = { start: 18, end: 22 };

type Window = PreferencesResponse["dayTimeWindows"][number];

export function fromResponse(response: PreferencesResponse): EditorState {
  const byDay: Record<Day, HourRange[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  for (const window of response.dayTimeWindows) {
    // The response schema allows only integers 0 to 6 here.
    byDay[window.day as Day].push({ start: window.hourStart, end: window.hourEnd });
  }
  const listed: Day[] = DAYS.filter((day: Day) => byDay[day].length > 0);
  // The schema requires at least one window, so the first one always exists.
  const first: Window = response.dayTimeWindows[0] as Window;
  const range: HourRange = { start: first.hourStart, end: first.hourEnd };
  const isSame: boolean = listed.every((day: Day) => {
    const ranges: readonly HourRange[] = byDay[day];
    return ranges.length === 1 && equalRanges(ranges[0] as HourRange, range);
  });
  const perDay: Record<Day, HourRange[]> = { ...byDay };
  for (const day of DAYS) {
    perDay[day] = normalise(byDay[day]);
  }
  // Both modes start from the stored days, so switching modes begins from the user's own choices: in same mode the
  // perDay rows hold the same range on each day, and in perDay mode the day toggles are the days with times.
  return {
    courts: new Set(response.courts),
    mode: isSame ? "same" : "perDay",
    same: { days: new Set(listed), range: isSame ? range : DEFAULT_RANGE },
    perDay,
    active: response.active,
  };
}

function equalRanges(a: HourRange, b: HourRange): boolean {
  return a.start === b.start && a.end === b.end;
}
