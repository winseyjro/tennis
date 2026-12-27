import type { Clock } from "../../src/application/ports/Clock";

/** A clock stopped at one instant, so London-date and write-time assertions are exact. */
export class FixedClock implements Clock {
  constructor(private readonly instant: Date) {}

  now(): Date {
    // A copy, so a caller that mutates the Date can't move the clock for later calls.
    return new Date(this.instant.getTime());
  }
}
