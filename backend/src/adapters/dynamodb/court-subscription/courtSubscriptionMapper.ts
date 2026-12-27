import { CourtDayHour } from "../../../domain/preferences/CourtDayHour";
import { UserId } from "../../../domain/shared/UserId";
import { parseItem } from "../itemErrors";
import { CourtSubscriptionItem } from "./CourtSubscriptionItem";
import { primaryKey } from "./courtSubscriptionKeys";

// The item key attributes, named in every error so a bad item can be found in the table.
const KEY_NAMES: readonly string[] = ["courtDayHour", "userId"];

/** The stored item for one row (AP-13). The item is its key: there are no other attributes. */
export function toItem(key: CourtDayHour, userId: UserId): CourtSubscriptionItem {
  return primaryKey(key, userId);
}

/**
 * The row a stored item describes. Parses with CourtSubscriptionItem first (rule 3) and throws a ValidationError
 * naming the item key and every failing field; the schema already ran both domain parsers, so the second parse
 * here can't fail.
 */
export function toDomain(item: unknown): { key: CourtDayHour; userId: UserId } {
  const parsed: CourtSubscriptionItem = parseItem(CourtSubscriptionItem, item, "CourtSubscription", KEY_NAMES);
  return { key: CourtDayHour.parse(parsed.courtDayHour), userId: UserId.of(parsed.userId) };
}
