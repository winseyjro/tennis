// The alerts editor's state (S10 R15.1, design "Alerts editor model"). It keeps both modes' times, so switching
// between "Same times every day" and "Per day" doesn't throw away what the user entered in the other one; only the
// current mode's times are counted, validated and saved.

/** The API's numbering, 0 = Sunday, so nothing is shifted on the way to or from the backend. */
export type Day = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Whole hours with 0 ≤ start < end ≤ 24; end is exclusive, as in the backend's DayTimeWindow. */
export interface HourRange {
  readonly start: number;
  readonly end: number;
}

export interface EditorState {
  /** Court IDs from GET /courts, in the order they were chosen. */
  readonly courts: ReadonlySet<string>;
  readonly mode: "same" | "perDay";
  readonly same: { readonly days: ReadonlySet<Day>; readonly range: HourRange };
  /** Every day is present; each day's ranges are normalised. */
  readonly perDay: Readonly<Record<Day, readonly HourRange[]>>;
  readonly active: boolean;
}

/** API order, which is also the order the backend sorts windows in. */
export const DAYS: readonly Day[] = [0, 1, 2, 3, 4, 5, 6];

/** UK calendars start the week on Monday, so the editor lists Sunday last while still calling it day 0. */
export const DISPLAY_DAYS: readonly Day[] = [1, 2, 3, 4, 5, 6, 0];

/** One day's times as the current mode holds them. */
export interface DayRanges {
  readonly day: Day;
  readonly ranges: readonly HourRange[];
}
