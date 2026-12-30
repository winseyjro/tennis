// One-tap starting points for the times (S10 R15.8). A preset replaces the times only: the courts and the
// active flag are the user's own choices and stay as they are.
import type { Day, EditorState, HourRange } from "./editorState";

export type PresetId = "weekdayEvenings" | "weekendMornings" | "lunchtimes";

export interface Preset {
  readonly id: PresetId;
  readonly label: string;
  readonly days: readonly Day[];
  readonly range: HourRange;
}

const WEEKDAYS: readonly Day[] = [1, 2, 3, 4, 5];

export const PRESETS: readonly Preset[] = [
  { id: "weekdayEvenings", label: "Weekday evenings", days: WEEKDAYS, range: { start: 18, end: 22 } },
  { id: "weekendMornings", label: "Weekend mornings", days: [6, 0], range: { start: 8, end: 12 } },
  { id: "lunchtimes", label: "Lunchtimes", days: WEEKDAYS, range: { start: 12, end: 14 } },
];

/** Same mode with the preset's days and range; perDay ranges are left for a later switch back. */
export function applyPreset(state: EditorState, id: PresetId): EditorState {
  // PresetId lists exactly the PRESETS ids, so the lookup always finds one.
  const preset: Preset = PRESETS.find((candidate: Preset) => candidate.id === id) as Preset;
  return { ...state, mode: "same", same: { days: new Set(preset.days), range: preset.range } };
}
