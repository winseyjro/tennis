import { systemClock } from "../../../../src/adapters/clock/systemClock";
import type { Clock } from "../../../../src/application/ports/Clock";

// The production Clock (composition passes it to CheckCourtAvailability, R6.2). Checked against the real clock by
// bracketing, not with fake timers, so the test shows it reads the system time rather than some fixed instant.
describe("R6.2 systemClock reads the current instant", () => {
  it("implements the Clock port", () => {
    const clock: Clock = systemClock;
    expect(typeof clock.now).toBe("function");
  });

  it("returns a valid Date between the instants read just before and just after the call", () => {
    const before: number = Date.now();
    const now: Date = systemClock.now();
    const after: number = Date.now();

    expect(now).toBeInstanceOf(Date);
    expect(Number.isNaN(now.getTime())).toBe(false);
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(after);
  });

  it("returns a new Date on each call, so a caller that mutates one can't change the next", () => {
    const first: Date = systemClock.now();
    first.setTime(0);

    const second: Date = systemClock.now();

    expect(second).not.toBe(first);
    expect(second.getTime()).toBeGreaterThan(0);
  });
});
