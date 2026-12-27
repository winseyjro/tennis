import { z } from "zod";

import { CourtDayHour } from "../../../domain/preferences/CourtDayHour";
import { UserId } from "../../../domain/shared/UserId";

/**
 * One stored CourtSubscription item (DATA_MODEL.md §3.2): a (key, user) row and nothing else. This file is the only
 * place its attribute names live (SOFTWARE_ARCHITECTURE.md §6.1).
 */
export interface CourtSubscriptionItem {
  /** Partition key, `<courtId>#<day 0-6>#<hour 0-23>` as CourtDayHour.toString writes it. */
  courtDayHour: string;
  /** Sort key, and the SubscriptionsByUser partition key: the user's lowercase UUID. */
  userId: string;
}

/** True when `parse` accepts the value. Reuses the domain's rules so the stored and domain formats can't drift. */
function accepts(parse: (value: string) => unknown): (value: string) => boolean {
  return (value: string): boolean => {
    try {
      parse(value);
      return true;
    } catch {
      return false;
    }
  };
}

/**
 * Parsed on every read, from the table and from the KEYS_ONLY index alike (rule 3). Strict, so an item with any
 * attribute toItem doesn't write fails loudly. Only CourtDayHour.toString's spelling passes, because "#0#09" would
 * be a second row for the same key as "#0#9".
 */
export const CourtSubscriptionItem: z.ZodType<CourtSubscriptionItem> = z
  .object({
    courtDayHour: z
      .string()
      .refine(accepts(CourtDayHour.parse), "must be <courtId>#<day 0-6>#<hour 0-23> without leading zeros"),
    userId: z.string().refine(accepts(UserId.of), "must be a lowercase UUID"),
  })
  .strict();
