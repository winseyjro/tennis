import type { Clock } from "../../application/ports/Clock";

/** The production Clock. A new Date per call, so a caller that mutates the result can't change later readings. */
export const systemClock: Clock = {
  now: (): Date => new Date(),
};
