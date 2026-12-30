import type { CourtsResponse } from "@tennis/api-contracts";
import { validate, type Problem } from "../../../../src/features/alerts/model/validate";
import { COURT_IDS, COURTS, LIMITS, perDayState, sameState, WEEKDAYS } from "./states";
const EVENINGS = { start: 18, end: 22 };
const LUNCH = { start: 12, end: 14 };
describe("R15.5 validate(state, courts, limits) reports each problem", () => {
  it("reports nothing for 2 courts × weekday evenings (40 court-hours)", () => {
    expect(validate(sameState(COURT_IDS.slice(0, 2), WEEKDAYS, EVENINGS), COURTS, LIMITS)).toEqual([]);
  });
  it("reports nothing at exactly the court-hours cap (1 court × 5 days × 10 hours = 50)", () => {
    expect(validate(sameState(["highbury-tennis"], WEEKDAYS, { start: 8, end: 18 }), COURTS, LIMITS)).toEqual([]);
  });
  it("reports no court selected", () => {
    const expected: readonly Problem[] = [{ code: "noCourts" }];
    expect(validate(sameState([], WEEKDAYS, EVENINGS), COURTS, LIMITS)).toEqual(expected);
  });
  it("reports no time range when same mode has no day", () => {
    const expected: readonly Problem[] = [{ code: "noTimes" }];
    expect(validate(sameState(["highbury-tennis"], [], EVENINGS), COURTS, LIMITS)).toEqual(expected);
  });
  it("reports no time range when perDay mode has no range, whatever same mode holds", () => {
    const state = perDayState(["highbury-tennis"], {}, { same: { days: new Set(WEEKDAYS), range: EVENINGS } });
    const expected: readonly Problem[] = [{ code: "noTimes" }];
    expect(validate(state, COURTS, LIMITS)).toEqual(expected);
  });
  it("reports a selected court that GET /courts doesn't list", () => {
    const state = sameState(["highbury-tennis", "closed-court"], WEEKDAYS, LUNCH);
    const expected: readonly Problem[] = [{ code: "unknownCourt", courtId: "closed-court" }];
    expect(validate(state, COURTS, LIMITS)).toEqual(expected);
  });
  it("reports more than maxCourts courts", () => {
    const limits: CourtsResponse["limits"] = { maxCourts: 2, maxSubscriptionRows: 50 };
    // 3 courts × 10 hours = 30, under the row cap, so only the court count fails.
    const expected: readonly Problem[] = [{ code: "tooManyCourts", count: 3, max: 2 }];
    expect(validate(sameState(COURT_IDS, WEEKDAYS, LUNCH), COURTS, limits)).toEqual(expected);
  });
  it("reports court-hours above maxSubscriptionRows (3 courts × weekday evenings = 60)", () => {
    const expected: readonly Problem[] = [{ code: "tooManyCourtHours", courtHours: 60, max: 50 }];
    expect(validate(sameState(COURT_IDS, WEEKDAYS, EVENINGS), COURTS, LIMITS)).toEqual(expected);
  });
  it("reports every problem at once, courts first", () => {
    const expected: readonly Problem[] = [{ code: "noCourts" }, { code: "noTimes" }];
    expect(validate(perDayState([], {}), COURTS, LIMITS)).toEqual(expected);
  });
  it("validates a paused state too, because the API does", () => {
    const expected: readonly Problem[] = [{ code: "noCourts" }];
    expect(validate(sameState([], WEEKDAYS, EVENINGS, { active: false }), COURTS, LIMITS)).toEqual(expected);
  });
});
