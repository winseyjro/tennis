// Preferences.create rejects two windows on one day that share an hour, so the editor merges ranges as they're
// edited (S10 R15.3). Touching ranges are merged too: 10–12 and 12–14 watch the same hours as 10–14, and one range
// is easier to read and edit than two.
import type { HourRange } from "./editorState";

/** Sorted by start, none overlapping or touching, covering the same hours. Doesn't change its input. */
export function normalise(ranges: readonly HourRange[]): HourRange[] {
  const sorted: HourRange[] = [...ranges].sort((a: HourRange, b: HourRange) => a.start - b.start);
  const merged: HourRange[] = [];
  for (const range of sorted) {
    const last: HourRange | undefined = merged[merged.length - 1];
    if (last !== undefined && range.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
}
