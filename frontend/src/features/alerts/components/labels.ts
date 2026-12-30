// How the editor writes days and hours, in the app's en-GB, 24-hour style (design "Content and tone").
import type { Day } from "../model/editorState";

export const DAY_NAMES: Readonly<Record<Day, string>> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

/** "18:00", or "Midnight" for the end of the day, as the TimeSelect shows it. */
export function hourLabel(hour: number): string {
  return hour === 24 ? "Midnight" : `${String(hour).padStart(2, "0")}:00`;
}

/** "18:00 to 22:00", for sentences a screen reader reads out. */
export function rangeLabel(range: { readonly start: number; readonly end: number }): string {
  return `${hourLabel(range.start)} to ${hourLabel(range.end)}`;
}
