import type { NotificationRepository } from "../../../application/ports/NotificationRepository";
import type { Page, PageRequest } from "../../../application/ports/Page";
import type { Notification } from "../../../domain/notifications/Notification";
import { ValidationError } from "../../../domain/shared/errors";
import type { UserId } from "../../../domain/shared/UserId";
import type { DynamoTable, QueryPage } from "../DynamoTable";
import { cursorFor, type NotificationHistoryKey, pageEndKey, startKeyFor } from "./notificationHistoryKeys";
import { toDomain, toItem } from "./notificationHistoryMapper";

// AP-11's page size bounds, the same as the in-memory fake's.
const MIN_LIMIT: number = 1;
const MAX_LIMIT: number = 100;

/**
 * The NotificationRepository port on the NotificationHistory table (DATA_MODEL.md §3.4, §4). One method per access
 * pattern (rule 1); attribute names live in the item schema and mapper, the key and cursor format in
 * notificationHistoryKeys. Both reads use queryPage, because queryAll would follow LastEvaluatedKey through the
 * whole history.
 */
export class DynamoNotificationRepository implements NotificationRepository {
  constructor(private readonly table: DynamoTable) { }

  /** AP-07: one Query, newest first, Limit 1, so the read costs one item however long the history is. */
  async latestFor(userId: UserId): Promise<Notification | null> {
    const page: QueryPage = await this.table.queryPage(newestFirst(userId), { limit: 1 });
    const item: Record<string, unknown> | undefined = page.items[0];
    return item === undefined ? null : toDomain(item);
  }

  /** AP-08: a guarded PutItem; a notification already stored at this sentAt is a false result, not an error. */
  async record(notification: Notification): Promise<boolean> {
    return this.table.put({ ...toItem(notification) }, { ConditionExpression: "attribute_not_exists(sentAt)" });
  }

  /**
   * AP-11: one page, newest first. The limit is checked before the cursor and both before any request, in the fake's
   * order, so the same bad request gets the same reason from either. DynamoDB returns a LastEvaluatedKey after every
   * full page, even when nothing follows, so a cursor can lead to an empty page; the contract allows that.
   */
  async listFor(userId: UserId, page: PageRequest): Promise<Page<Notification>> {
    const { limit, cursor } = page;
    if (!Number.isInteger(limit) || limit < MIN_LIMIT || limit > MAX_LIMIT) {
      throw new ValidationError("Invalid page request", [
        `limit must be an integer from ${MIN_LIMIT} to ${MAX_LIMIT}, got ${String(limit)}`,
      ]);
    }
    const startKey: NotificationHistoryKey | undefined =
      cursor === undefined ? undefined : startKeyFor(cursor, userId);
    const result: QueryPage = await this.table.queryPage(newestFirst(userId), {
      limit,
      ...(startKey !== undefined && { startKey: { ...startKey } }),
    });
    const items: Notification[] = result.items.map((item: Record<string, unknown>) => toDomain(item));
    const nextCursor: string | null =
      result.lastEvaluatedKey === undefined ? null : cursorFor(pageEndKey(result.lastEvaluatedKey));
    return { items, nextCursor };
  }
}

/** The key condition on one user's partition, newest sentAt first (AP-07, AP-11). */
function newestFirst(userId: UserId): {
  KeyConditionExpression: string;
  ExpressionAttributeValues: Record<string, unknown>;
  ScanIndexForward: boolean;
} {
  return {
    KeyConditionExpression: "userId = :userId",
    ExpressionAttributeValues: { ":userId": userId.value },
    ScanIndexForward: false,
  };
}
