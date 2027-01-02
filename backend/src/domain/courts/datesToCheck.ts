import { LondonDate } from "../shared/LondonDate";
import { londonTimeOfDay } from "../shared/LondonTime";
import type { Court } from "./Court";

/**
 * The London dates a check asks the booking system for: today to today + court.daysAhead, plus one more date from
 * court.extraDayFrom (HH:mm London) onward.
 *
 * A date that is not requested is never written or closed (S19 D3). That is safe because the extra date is stored
 * only after it has been requested, and at midnight it becomes one of the always-requested dates.
 */
export function datesToCheck(court: Court, now: Date): readonly LondonDate[] {
  // Both sides are fixed-width HH:mm, so string comparison is time comparison.
  const extra: boolean = court.extraDayFrom !== undefined && londonTimeOfDay(now) >= court.extraDayFrom;
  return LondonDate.today(now).next(court.daysAhead + (extra ? 2 : 1));
}
