import { courtHours } from "../../../../src/features/alerts/model/courtHours";
import type { Day, EditorState } from "../../../../src/features/alerts/model/editorState";
import { applyPreset, PRESETS, type PresetId } from "../../../../src/features/alerts/model/presets";
import { perDayState, sameState } from "./states";
const START: EditorState = sameState(["tufnell-park-tennis", "highbury-tennis"], [3], { start: 6, end: 7 });
describe("R15.8 the presets set the times only", () => {
  it("offers the three presets in order", () => {
    expect(PRESETS.map((preset) => [preset.id, preset.label])).toEqual([
      ["weekdayEvenings", "Weekday evenings"],
      ["weekendMornings", "Weekend mornings"],
      ["lunchtimes", "Lunchtimes"],
    ]);
  });
  it.each<[PresetId, readonly Day[], number, number, number]>([
    ["weekdayEvenings", [1, 2, 3, 4, 5], 18, 22, 20],
    ["weekendMornings", [6, 0], 8, 12, 8],
    ["lunchtimes", [1, 2, 3, 4, 5], 12, 14, 10],
  ])("%s sets days %j from %i to %i (%i hours per court)", (id, days, start, end, hours) => {
    const state: EditorState = applyPreset(START, id);
    expect(state.mode).toBe("same");
    expect(state.same.days).toEqual(new Set(days));
    expect(state.same.range).toEqual({ start, end });
    expect(courtHours({ ...state, courts: new Set(["highbury-tennis"]) })).toBe(hours);
  });
  it("keeps the courts and active flag", () => {
    const paused: EditorState = { ...START, active: false };
    const state: EditorState = applyPreset(paused, "weekendMornings");
    expect(state.courts).toEqual(new Set(["tufnell-park-tennis", "highbury-tennis"]));
    expect(state.active).toBe(false);
  });
  it("replaces perDay times with the preset in same mode", () => {
    const allDayTuesday: EditorState = perDayState(["highbury-tennis"], { 2: [{ start: 0, end: 24 }] });
    const state: EditorState = applyPreset(allDayTuesday, "lunchtimes");
    expect(state.mode).toBe("same");
    expect(state.same.days).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(state.same.range).toEqual({ start: 12, end: 14 });
    expect(state.courts).toEqual(new Set(["highbury-tennis"]));
  });
});
