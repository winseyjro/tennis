// The edits the alerts editor's controls make to an Editor_State (S10 R16.2 to R16.4). They sit beside model/, not in
// it: they describe what a press on a control does, and only model/ is held to the pure-model coverage rule. Every
// edit keeps `end > start` and keeps each perDay day normalised, so the state stays one the model can count, check
// and save.
import type { Day, EditorState, HourRange } from "./model/editorState";
import { normalise } from "./model/normalise";

/** The result of an edit to one day's ranges, with the day's ranges when the edit merged some (R16.4). */
export interface DayEdit {
  readonly state: EditorState;
  readonly merged?: { readonly day: Day; readonly ranges: readonly HourRange[] };
}

export function setMode(state: EditorState, mode: EditorState["mode"]): EditorState {
  return { ...state, mode };
}

export function setCourts(state: EditorState, courts: ReadonlySet<string>): EditorState {
  return { ...state, courts };
}

export function setSameDays(state: EditorState, days: readonly Day[]): EditorState {
  return { ...state, same: { ...state.same, days: new Set(days) } };
}

/** A From at or past its To moves the To to the next hour, so a range never ends at or before it starts (R16.3). */
export function withStart(range: HourRange, start: number): HourRange {
  return { start, end: Math.max(range.end, start + 1) };
}

/** The To select disables every hour at or before From, so an earlier To can only come from a stale press. */
export function withEnd(range: HourRange, end: number): HourRange {
  return end > range.start ? { start: range.start, end } : range;
}

export function setSameRange(state: EditorState, range: HourRange): EditorState {
  return { ...state, same: { ...state.same, range } };
}

/** Replaces the `index`th range of `day` and merges any ranges that now overlap or touch. */
export function setDayRange(state: EditorState, day: Day, index: number, range: HourRange): DayEdit {
  const edited: HourRange[] = state.perDay[day].map((current: HourRange, i: number) => (i === index ? range : current));
  return withDayRanges(state, day, edited);
}

export function removeDayRange(state: EditorState, day: Day, index: number): EditorState {
  const kept: HourRange[] = state.perDay[day].filter((_range: HourRange, i: number) => i !== index);
  return withDayRanges(state, day, kept).state;
}

/**
 * The range "Add time" adds to a day: the same-times range on an empty day, otherwise the first free hour after the
 * day's last range (then from midnight) that touches none of them, so the new range isn't merged away at once.
 * Null when every hour is taken or touches a range.
 */
export function nextRange(state: EditorState, day: Day): HourRange | null {
  const ranges: readonly HourRange[] = state.perDay[day];
  const last: HourRange | undefined = ranges[ranges.length - 1];
  if (last === undefined) return state.same.range;
  const starts: number[] = [];
  for (let hour: number = last.end + 1; hour <= 23; hour += 1) starts.push(hour);
  for (let hour: number = 0; hour < last.end; hour += 1) starts.push(hour);
  const free: number | undefined = starts.find((start: number) =>
    ranges.every((range: HourRange) => start + 1 < range.start || start > range.end),
  );
  return free === undefined ? null : { start: free, end: free + 1 };
}

export function addDayRange(state: EditorState, day: Day): EditorState {
  const range: HourRange | null = nextRange(state, day);
  return range === null ? state : withDayRanges(state, day, [...state.perDay[day], range]).state;
}

function withDayRanges(state: EditorState, day: Day, ranges: readonly HourRange[]): DayEdit {
  const normalised: HourRange[] = normalise(ranges);
  const next: EditorState = { ...state, perDay: { ...state.perDay, [day]: normalised } };
  return normalised.length < ranges.length ? { state: next, merged: { day, ranges: normalised } } : { state: next };
}
