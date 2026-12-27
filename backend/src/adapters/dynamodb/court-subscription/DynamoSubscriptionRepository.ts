import type { SubscriptionRepository } from "../../../application/ports/SubscriptionRepository";
import type { CourtDayHour } from "../../../domain/preferences/CourtDayHour";
import { ValidationError } from "../../../domain/shared/errors";
import type { UserId } from "../../../domain/shared/UserId";
import type { DynamoTable } from "../DynamoTable";
import { primaryKey, SUBSCRIPTIONS_BY_USER } from "./courtSubscriptionKeys";
import { toDomain, toItem } from "./courtSubscriptionMapper";

/**
 * The SubscriptionRepository port on the CourtSubscription table (DATA_MODEL.md §3.2, §4). One method per access
 * pattern (rule 1); attribute names live in the item schema and mapper, the key format in courtSubscriptionKeys.
 */
export class DynamoSubscriptionRepository implements SubscriptionRepository {
  constructor(private readonly table: DynamoTable) { }

  /**
   * AP-04: every user subscribed to one court-day-hour. Whole items with no projection (D6): an item is two small
   * attributes and reads are charged by item size, so a projection saves nothing and would stop the schema from
   * checking every read (rule 3). Every page is read, because a popular key can outgrow one.
   */
  async userIdsFor(key: CourtDayHour): Promise<readonly UserId[]> {
    const items: Record<string, unknown>[] = await this.table.queryAll({
      KeyConditionExpression: "courtDayHour = :key",
      ExpressionAttributeValues: { ":key": key.toString() },
    });
    return items.map((item: Record<string, unknown>) => toDomain(item).userId);
  }

  /** AP-12: every key one user has a row for, through the SubscriptionsByUser index (KEYS_ONLY holds both keys). */
  async keysFor(userId: UserId): Promise<readonly CourtDayHour[]> {
    const items: Record<string, unknown>[] = await this.table.queryAll({
      IndexName: SUBSCRIPTIONS_BY_USER,
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": userId.value },
    });
    return items.map((item: Record<string, unknown>) => toDomain(item).key);
  }

  /**
   * AP-13: one put per added row and one delete per removed row, chunked and retried by batchWrite (D3). The overlap
   * check comes before any request, so a rejected call writes nothing, and it uses the fake's message so both reject
   * alike. Repeats are dropped (D7) because BatchWriteItem rejects two requests for one key in a batch, while the
   * fake accepts them. Puts and deletes are idempotent, so a retried sync converges.
   */
  async apply(userId: UserId, add: readonly CourtDayHour[], remove: readonly CourtDayHour[]): Promise<void> {
    const removed: Set<string> = new Set<string>(remove.map((key: CourtDayHour) => key.toString()));
    const both: string[] = [
      ...new Set<string>(add.map((key: CourtDayHour) => key.toString()).filter((k: string) => removed.has(k))),
    ];
    if (both.length > 0) {
      throw new ValidationError(
        `Subscription keys both added and removed for user ${userId.toString()}`,
        both.map((k: string) => `${k} is in both add and remove`),
      );
    }
    const puts: Record<string, unknown>[] = distinct(add).map((key: CourtDayHour) => ({ ...toItem(key, userId) }));
    const deletes: Record<string, unknown>[] = distinct(remove).map((key: CourtDayHour) => ({
      ...primaryKey(key, userId),
    }));
    await this.table.batchWrite(puts, deletes);
  }
}

/** `keys` without repeats by value, each kept at its first position. */
function distinct(keys: readonly CourtDayHour[]): CourtDayHour[] {
  const seen: Set<string> = new Set<string>();
  return keys.filter((key: CourtDayHour) => {
    const value: string = key.toString();
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}
