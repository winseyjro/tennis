import type { PreferencesResponse } from "@tennis/api-contracts";
import type { Day, EditorState } from "../../../../src/features/alerts/model/editorState";
import { fromResponse } from "../../../../src/features/alerts/model/fromResponse";
import { perDayOf, preferencesResponse } from "./states";
function weekdayEvenings(): PreferencesResponse["dayTimeWindows"] {
  return [1, 2, 3, 4, 5].map((day: number) => ({ day, hourStart: 18, hourEnd: 22 }));
}
describe("R15.2 fromResponse picks same mode only when every listed day has one identical range", () => {
  it("reads one identical range on each listed day as same mode with those days", () => {
    const state: EditorState = fromResponse(preferencesResponse(weekdayEvenings()));
    expect(state.mode).toBe("same");
    expect(state.same.days).toEqual(new Set<Day>([1, 2, 3, 4, 5]));
    expect(state.same.range).toEqual({ start: 18, end: 22 });
  });
  it("reads a single window as same mode", () => {
    const state: EditorState = fromResponse(preferencesResponse([{ day: 3, hourStart: 0, hourEnd: 24 }]));
    expect(state.mode).toBe("same");
    expect(state.same.days).toEqual(new Set<Day>([3]));
    expect(state.same.range).toEqual({ start: 0, end: 24 });
  });
  it("reads days with different ranges as perDay mode, keeping each day's range", () => {
    const state: EditorState = fromResponse(
      preferencesResponse([
        { day: 1, hourStart: 18, hourEnd: 22 },
        { day: 2, hourStart: 19, hourEnd: 22 },
      ]),
    );
    expect(state.mode).toBe("perDay");
    expect(state.perDay).toEqual(perDayOf({ 1: [{ start: 18, end: 22 }], 2: [{ start: 19, end: 22 }] }));
  });
  it("reads a day with two ranges as perDay mode, even when every day's ranges are the same", () => {
    const windows: PreferencesResponse["dayTimeWindows"] = [1, 2].flatMap((day: number) => [
      { day, hourStart: 18, hourEnd: 20 },
      { day, hourStart: 7, hourEnd: 9 },
    ]);
    const state: EditorState = fromResponse(preferencesResponse(windows));
    expect(state.mode).toBe("perDay");
    // Sorted by start within each day, as the perDay ranges are always normalised.
    const ranges = [
      { start: 7, end: 9 },
      { start: 18, end: 20 },
    ];
    expect(state.perDay).toEqual(perDayOf({ 1: ranges, 2: ranges }));
  });
  it("normalises touching windows a stored set may hold (10–12 + 12–14 → 10–14)", () => {
    const state: EditorState = fromResponse(
      preferencesResponse([
        { day: 1, hourStart: 12, hourEnd: 14 },
        { day: 1, hourStart: 10, hourEnd: 12 },
        { day: 3, hourStart: 18, hourEnd: 20 },
      ]),
    );
    expect(state.mode).toBe("perDay");
    expect(state.perDay).toEqual(perDayOf({ 1: [{ start: 10, end: 14 }], 3: [{ start: 18, end: 20 }] }));
  });
  it("keeps the response's courts and active flag", () => {
    const state: EditorState = fromResponse(
      preferencesResponse(weekdayEvenings(), { courts: ["tennis-court-outdoor", "highbury-tennis"], active: false }),
    );
    expect(state.courts).toEqual(new Set(["tennis-court-outdoor", "highbury-tennis"]));
    expect(state.active).toBe(false);
  });
});
