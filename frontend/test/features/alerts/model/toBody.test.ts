import { PreferencesBody } from "@tennis/api-contracts";
import { toBody } from "../../../../src/features/alerts/model/toBody";
import { perDayOf, perDayState, sameState, WEEKDAYS } from "./states";
describe("R15.7 toBody emits windows sorted by day, then start hour", () => {
  it("writes one window per same-mode day, in day order whatever order the days were picked", () => {
    const body: PreferencesBody = toBody(sameState(["highbury-tennis"], [6, 1, 0], { start: 8, end: 12 }));
    expect(body.dayTimeWindows).toEqual([
      { day: 0, hourStart: 8, hourEnd: 12 },
      { day: 1, hourStart: 8, hourEnd: 12 },
      { day: 6, hourStart: 8, hourEnd: 12 },
    ]);
  });
  it("writes perDay ranges by day, then start", () => {
    const state = perDayState(["highbury-tennis"], {
      3: [
        { start: 18, end: 20 },
        { start: 8, end: 10 },
      ],
      1: [{ start: 7, end: 8 }],
      0: [{ start: 9, end: 10 }],
    });
    expect(toBody(state).dayTimeWindows).toEqual([
      { day: 0, hourStart: 9, hourEnd: 10 },
      { day: 1, hourStart: 7, hourEnd: 8 },
      { day: 3, hourStart: 8, hourEnd: 10 },
      { day: 3, hourStart: 18, hourEnd: 20 },
    ]);
  });
  it("writes only the current mode's times", () => {
    const fridayNight = { 5: [{ start: 1, end: 2 }] };
    const same = sameState(["highbury-tennis"], [2], { start: 6, end: 7 }, { perDay: perDayOf(fridayNight) });
    expect(toBody(same).dayTimeWindows).toEqual([{ day: 2, hourStart: 6, hourEnd: 7 }]);
    const perDay = perDayState(["highbury-tennis"], fridayNight, {
      same: { days: new Set(WEEKDAYS), range: { start: 6, end: 7 } },
    });
    expect(toBody(perDay).dayTimeWindows).toEqual([{ day: 5, hourStart: 1, hourEnd: 2 }]);
  });
  it("carries the courts and active flag, in a body that passes PreferencesBody", () => {
    const body: PreferencesBody = toBody(
      sameState(["tufnell-park-tennis", "highbury-tennis"], WEEKDAYS, { start: 18, end: 22 }, { active: false }),
    );
    expect([...body.courts].sort()).toEqual(["highbury-tennis", "tufnell-park-tennis"]);
    expect(body.active).toBe(false);
    expect(PreferencesBody.parse(body)).toEqual(body);
  });
});
