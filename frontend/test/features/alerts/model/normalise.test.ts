import type { HourRange } from "../../../../src/features/alerts/model/editorState";
import { normalise } from "../../../../src/features/alerts/model/normalise";
describe("R15.3 normalise sorts and merges overlapping and touching ranges", () => {
  it("merges touching ranges (10–12 + 12–14 → 10–14)", () => {
    expect(
      normalise([
        { start: 10, end: 12 },
        { start: 12, end: 14 },
      ]),
    ).toEqual([{ start: 10, end: 14 }]);
  });
  it("merges overlapping ranges", () => {
    expect(
      normalise([
        { start: 10, end: 13 },
        { start: 12, end: 15 },
      ]),
    ).toEqual([{ start: 10, end: 15 }]);
  });
  it("drops a range inside another", () => {
    expect(
      normalise([
        { start: 10, end: 12 },
        { start: 8, end: 20 },
      ]),
    ).toEqual([{ start: 8, end: 20 }]);
  });
  it("merges a chain given out of order", () => {
    expect(
      normalise([
        { start: 14, end: 16 },
        { start: 10, end: 12 },
        { start: 12, end: 14 },
      ]),
    ).toEqual([{ start: 10, end: 16 }]);
  });
  it("sorts separate ranges by start and keeps them apart", () => {
    const expected: readonly HourRange[] = [
      { start: 0, end: 1 },
      { start: 8, end: 10 },
      { start: 23, end: 24 },
    ];
    expect(
      normalise([
        { start: 23, end: 24 },
        { start: 8, end: 10 },
        { start: 0, end: 1 },
      ]),
    ).toEqual(expected);
  });
  it("returns no ranges for none", () => {
    expect(normalise([])).toEqual([]);
  });
  it("leaves its input unchanged", () => {
    const input: HourRange[] = [
      { start: 12, end: 14 },
      { start: 10, end: 12 },
    ];
    normalise(input);
    expect(input).toEqual([
      { start: 12, end: 14 },
      { start: 10, end: 12 },
    ]);
  });
});
