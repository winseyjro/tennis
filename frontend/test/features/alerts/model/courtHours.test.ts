import { courtHours } from "../../../../src/features/alerts/model/courtHours";
import { COURT_IDS, perDayOf, perDayState, sameState, WEEKDAYS } from "./states";
const EVENINGS = { start: 18, end: 22 };
describe("R15.5 courtHours is courts × distinct (day, hour) pairs", () => {
  it("gives 60 for 3 courts × weekday evenings (5 days × 4 hours)", () => {
    expect(courtHours(sameState(COURT_IDS, WEEKDAYS, EVENINGS))).toBe(60);
  });
  it("gives 40 for 2 courts × weekday evenings", () => {
    expect(courtHours(sameState(COURT_IDS.slice(0, 2), WEEKDAYS, EVENINGS))).toBe(40);
  });
  it("counts every range of every day in perDay mode", () => {
    const state = perDayState(["highbury-tennis", "tufnell-park-tennis"], {
      0: [{ start: 8, end: 12 }],
      3: [
        { start: 7, end: 9 },
        { start: 18, end: 21 },
      ],
    });
    // (4 + 2 + 3) hours × 2 courts.
    expect(courtHours(state)).toBe(18);
  });
  it("counts an hour two ranges share once", () => {
    const state = perDayState(["highbury-tennis", "tufnell-park-tennis"], {
      1: [
        { start: 10, end: 12 },
        { start: 11, end: 13 },
      ],
    });
    expect(courtHours(state)).toBe(6);
  });
  it("counts only the current mode's times", () => {
    const same = sameState(["highbury-tennis"], [6], { start: 8, end: 12 }, { perDay: perDayOf({ 1: [EVENINGS] }) });
    expect(courtHours(same)).toBe(4);
    const perDay = perDayState(
      ["highbury-tennis"],
      { 1: [EVENINGS] },
      { same: { days: new Set(WEEKDAYS), range: EVENINGS } },
    );
    expect(courtHours(perDay)).toBe(4);
  });
  it("gives 0 with no courts or no days", () => {
    expect(courtHours(sameState([], WEEKDAYS, EVENINGS))).toBe(0);
    expect(courtHours(sameState(COURT_IDS, [], EVENINGS))).toBe(0);
    expect(courtHours(perDayState(COURT_IDS, {}))).toBe(0);
  });
  it("counts the same while paused, because the API checks the cap either way", () => {
    expect(courtHours(sameState(COURT_IDS, WEEKDAYS, EVENINGS, { active: false }))).toBe(60);
  });
});
