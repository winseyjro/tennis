// The desktop summary's week preview (design "Key screens"): the hours the current mode watches, as a read-only
// table, so the effect of an edit is visible beside the meter and Save.
import type { ReactElement } from "react";
import { WeekHeatmap, type WatchedHour } from "../../../ui/WeekHeatmap";
import type { DayRanges, EditorState, HourRange } from "../model/editorState";
import { currentTimes } from "../model/times";

export interface WeekPreviewProps {
  readonly state: EditorState;
}

export function WeekPreview({ state }: WeekPreviewProps): ReactElement {
  const watched: WatchedHour[] = currentTimes(state).flatMap((entry: DayRanges) =>
    entry.ranges.flatMap((range: HourRange) =>
      Array.from({ length: range.end - range.start }, (_, offset: number) => ({ day: entry.day, hour: range.start + offset })),
    ),
  );
  if (watched.length === 0) return <p className="text-sm text-ink-muted">No times picked yet.</p>;
  // Only the hours some day watches, so the table stays short; a gap between ranges shows as a jump in the hours.
  const hours: number[] = [...new Set(watched.map((cell: WatchedHour) => cell.hour))].sort((a, b) => a - b);
  return <WeekHeatmap caption="Your week" hours={hours} watched={watched} />;
}
