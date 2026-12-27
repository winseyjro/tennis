import { ValidationError } from "../../../domain/shared/errors";
import type { UserId } from "../../../domain/shared/UserId";
import { decodeCursor, encodeCursor } from "../cursor";

/** NotificationHistory's primary key: partition key userId, sort key sentAt as an ISO string (DATA_MODEL.md §3.4). */
export interface NotificationHistoryKey {
  readonly userId: string;
  readonly sentAt: string;
}

/**
 * The AP-11 cursor for a page that ended at `key`: base64url of `{"userId":…,"sentAt":…}`, the format the in-memory
 * fake issues (DATA_MODEL.md AP-11, design D4).
 */
export function cursorFor(key: NotificationHistoryKey): string {
  return encodeCursor([
    ["userId", key.userId],
    ["sentAt", key.sentAt],
  ]);
}

/**
 * The ExclusiveStartKey for a cursor `caller` passed back. Throws ValidationError("Invalid page request", [reason])
 * for anything cursorFor didn't write for this caller, with the fake's checks in the fake's order: a cursor from
 * another user's page must not open that user's history (SOFTWARE_ARCHITECTURE.md §6.2 rule 6).
 */
export function startKeyFor(cursor: string, caller: UserId): NotificationHistoryKey {
  const decoded: Record<string, unknown> | string = decodeCursor(cursor);
  if (typeof decoded === "string") throw invalidPage(decoded);
  const keys: string[] = Object.keys(decoded).sort();
  if (keys.length !== 2 || keys[0] !== "sentAt" || keys[1] !== "userId") {
    throw invalidPage("cursor must hold exactly userId and sentAt");
  }
  const { userId, sentAt } = decoded;
  if (typeof userId !== "string" || typeof sentAt !== "string") {
    throw invalidPage("cursor userId and sentAt must be strings");
  }
  // Only the exact form the table stores, so one position never has two spellings.
  const at: Date = new Date(sentAt);
  if (Number.isNaN(at.getTime()) || at.toISOString() !== sentAt) {
    throw invalidPage("cursor sentAt is not an ISO 8601 instant");
  }
  if (userId !== caller.value) {
    throw invalidPage("cursor was not issued for this user");
  }
  return { userId, sentAt };
}

/**
 * A LastEvaluatedKey from an AP-11 query, checked before it becomes a cursor, so a cursor is only ever built from a
 * well-formed key. Throws ValidationError when either key attribute is missing or not a string.
 */
export function pageEndKey(lastEvaluatedKey: Record<string, unknown>): NotificationHistoryKey {
  const { userId, sentAt } = lastEvaluatedKey;
  if (typeof userId !== "string" || typeof sentAt !== "string") {
    throw new ValidationError("Invalid NotificationHistory LastEvaluatedKey", [
      `expected string userId and sentAt, got ${JSON.stringify(lastEvaluatedKey)}`,
    ]);
  }
  return { userId, sentAt };
}

function invalidPage(reason: string): ValidationError {
  return new ValidationError("Invalid page request", [reason]);
}
