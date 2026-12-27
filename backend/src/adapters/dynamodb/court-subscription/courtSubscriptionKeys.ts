import type { CourtDayHour } from "../../../domain/preferences/CourtDayHour";
import type { UserId } from "../../../domain/shared/UserId";

/**
 * The GSI that answers AP-12 (every key of one user): partition key `userId`, sort key `courtDayHour`, `KEYS_ONLY`
 * (DATA_MODEL.md §3.2). The table's own key can't serve it, because `userId` is only the sort key there.
 */
export const SUBSCRIPTIONS_BY_USER: string = "SubscriptionsByUser";

/** The item key of one row. The key's string form comes from CourtDayHour.toString, its only spelling. */
export function primaryKey(key: CourtDayHour, userId: UserId): { courtDayHour: string; userId: string } {
  return { courtDayHour: key.toString(), userId: userId.value };
}
