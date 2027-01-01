// Builders for the alerts editor model tests (S10 task 9.1). Each fills in the part of the Editor_State a case
// doesn't care about, so a test states only what it checks.
import type { CourtsResponse, CourtView, PreferencesResponse } from "@tennis/api-contracts";
import type { Day, EditorState, HourRange } from "../../../../src/features/alerts/model/editorState";
export type PerDay = EditorState["perDay"];
/** Every day present and empty, as the Editor_State always holds all seven keys. */
export function perDayOf(ranges: Partial<Record<Day, readonly HourRange[]>> = {}): PerDay {
  return {
    0: ranges[0] ?? [],
    1: ranges[1] ?? [],
    2: ranges[2] ?? [],
    3: ranges[3] ?? [],
    4: ranges[4] ?? [],
    5: ranges[5] ?? [],
    6: ranges[6] ?? [],
  };
}
export const WEEKDAYS: readonly Day[] = [1, 2, 3, 4, 5];
export function sameState(
  courts: readonly string[],
  days: readonly Day[],
  range: HourRange,
  overrides: Partial<EditorState> = {},
): EditorState {
  return {
    courts: new Set(courts),
    mode: "same",
    same: { days: new Set(days), range },
    perDay: perDayOf(),
    active: true,
    ...overrides,
  };
}
export function perDayState(
  courts: readonly string[],
  ranges: Partial<Record<Day, readonly HourRange[]>>,
  overrides: Partial<EditorState> = {},
): EditorState {
  return {
    courts: new Set(courts),
    mode: "perDay",
    same: { days: new Set<Day>(), range: { start: 18, end: 22 } },
    perDay: perDayOf(ranges),
    active: true,
    ...overrides,
  };
}
function court(id: string, name: string): CourtView {
  return {
    id,
    name,
    providerName: "Better",
    bookingUrlTemplate: `https://bookings.better.org.uk/location/islington-tennis-centre/${id}/{date}/by-time`,
    lat: 51.55,
    lng: -0.1,
    area: "Islington",
    courtCount: 2,
  };
}
// Not in alphabetical order, so nothing can pass by sorting.
export const COURTS: readonly CourtView[] = [
  court("tufnell-park-tennis", "Tufnell Park"),
  court("highbury-tennis", "Highbury Fields"),
  court("tennis-court-outdoor", "Islington Tennis Centre (outdoor)"),
];
export const COURT_IDS: readonly string[] = COURTS.map((court: CourtView) => court.id);
export const LIMITS: CourtsResponse["limits"] = { maxCourts: 10, maxSubscriptionRows: 50 };
export function preferencesResponse(
  windows: PreferencesResponse["dayTimeWindows"],
  overrides: Partial<PreferencesResponse> = {},
): PreferencesResponse {
  return {
    email: "player@example.com",
    courts: ["highbury-tennis", "tufnell-park-tennis"],
    dayTimeWindows: windows,
    active: true,
    ...overrides,
  };
}
