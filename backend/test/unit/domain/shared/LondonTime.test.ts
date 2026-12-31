// londonTimeOfDay feeds the welcome email's started-slot filter (S14 D9), so its cases sit on the instants where UTC
// and London clock times differ: BST, midnight, and both 2026 clock changes (29 March 01:00 UTC to BST, 25 October
// 01:00 UTC back to GMT).
import { londonTimeOfDay } from "../../../../src/domain/shared/LondonTime";

describe("S14 R5.3 londonTimeOfDay gives HH:mm in Europe/London", () => {
  it("equals the UTC time in winter (GMT)", () => {
    expect(londonTimeOfDay(new Date("2026-12-27T10:05:00.000Z"))).toBe("10:05");
  });

  it("is one hour ahead of UTC in summer (BST)", () => {
    expect(londonTimeOfDay(new Date("2026-07-15T10:05:00.000Z"))).toBe("11:05");
  });

  it("gives 00:00 at London midnight in winter", () => {
    expect(londonTimeOfDay(new Date("2026-12-27T00:00:00.000Z"))).toBe("00:00");
  });

  it("gives 00:00 at London midnight in summer, when UTC is still the previous day", () => {
    expect(londonTimeOfDay(new Date("2026-07-14T23:00:00.000Z"))).toBe("00:00");
  });

  it("gives 23:59 in winter", () => {
    expect(londonTimeOfDay(new Date("2026-12-27T23:59:00.000Z"))).toBe("23:59");
  });

  it("gives 23:59 in summer, when UTC is already 22:59", () => {
    expect(londonTimeOfDay(new Date("2026-07-14T22:59:00.000Z"))).toBe("23:59");
  });

  describe("last Sunday of March 2026 (29th, clocks go forward at 01:00 UTC)", () => {
    it("is still GMT one minute before the change", () => {
      expect(londonTimeOfDay(new Date("2026-03-29T00:59:00.000Z"))).toBe("00:59");
    });

    it("jumps to 02:00 at the change, so London has no 01:xx that day", () => {
      expect(londonTimeOfDay(new Date("2026-03-29T01:00:00.000Z"))).toBe("02:00");
    });

    it("gives 02:30 for 01:30 UTC", () => {
      expect(londonTimeOfDay(new Date("2026-03-29T01:30:00.000Z"))).toBe("02:30");
    });
  });

  describe("last Sunday of October 2026 (25th, clocks go back at 01:00 UTC)", () => {
    it("gives 01:30 for the first 01:30 (BST, 00:30 UTC)", () => {
      expect(londonTimeOfDay(new Date("2026-10-25T00:30:00.000Z"))).toBe("01:30");
    });

    it("gives 01:30 again for the second 01:30 (GMT, 01:30 UTC)", () => {
      expect(londonTimeOfDay(new Date("2026-10-25T01:30:00.000Z"))).toBe("01:30");
    });

    it("gives 01:00 at the change, when BST 02:00 becomes GMT 01:00", () => {
      expect(londonTimeOfDay(new Date("2026-10-25T01:00:00.000Z"))).toBe("01:00");
    });
  });
});
