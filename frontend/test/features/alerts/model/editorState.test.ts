import { DISPLAY_DAYS, type Day } from "../../../../src/features/alerts/model/editorState";
import { fromResponse } from "../../../../src/features/alerts/model/fromResponse";
import { toBody } from "../../../../src/features/alerts/model/toBody";
import { preferencesResponse, sameState } from "./states";
describe("R15.1 days are numbered 0 (Sunday) to 6, shown Monday first", () => {
  it("lists the display order Monday to Sunday with the API's numbers", () => {
    const expected: readonly Day[] = [1, 2, 3, 4, 5, 6, 0];
    expect(DISPLAY_DAYS).toEqual(expected);
  });
  it("reads a Sunday window as day 0, with no shift for the display order", () => {
    const state = fromResponse(preferencesResponse([{ day: 0, hourStart: 9, hourEnd: 11 }]));
    expect(state.mode).toBe("same");
    expect(state.same.days).toEqual(new Set<Day>([0]));
  });
  it("writes Sunday as day 0, first in the body, even when the editor lists it last", () => {
    const body = toBody(sameState(["highbury-tennis"], [6, 0], { start: 8, end: 12 }));
    expect(body.dayTimeWindows.map((window) => window.day)).toEqual([0, 6]);
  });
});
