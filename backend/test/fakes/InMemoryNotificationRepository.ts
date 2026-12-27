import type { NotificationRepository } from "../../src/application/ports/NotificationRepository";
import type { Page, PageRequest } from "../../src/application/ports/Page";
import type { Notification } from "../../src/domain/notifications/Notification";
import { ValidationError } from "../../src/domain/shared/errors";
import type { UserId } from "../../src/domain/shared/UserId";

export interface InMemoryNotificationRepositoryOptions {
  /** Shared with other fakes, so a test can check the order of calls across them (for example send before record). */
  readonly journal?: string[];
  /** Notifications stored before the test starts. Not recorded in the journal. */
  readonly initial?: readonly Notification[];
}

/**
 * The cursor's decoded form: NotificationHistory's primary key (partition key userId, sort key sentAt as an ISO
 * string), which is exactly the LastEvaluatedKey DynamoDB returns for AP-11. S04's adapter can therefore use the same
 * encoding, base64url of this JSON, by passing the key through as ExclusiveStartKey after checking `userId` against
 * the caller (SOFTWARE_ARCHITECTURE.md §6.2 rule 6). Callers treat the string as opaque, so either side may change it
 * without touching a use case.
 */
interface CursorKey {
  readonly userId: string;
  readonly sentAt: string;
}

const MIN_LIMIT: number = 1;
const MAX_LIMIT: number = 100;

function encodeCursor(key: CursorKey): string {
  // Built field by field so the JSON (and so the string) is the same however the key object was made.
  return Buffer.from(JSON.stringify({ userId: key.userId, sentAt: key.sentAt }), "utf8").toString("base64url");
}

/** The cursor's key, or a ValidationError message saying why it isn't one this repository issued for `userId`. */
function decodeCursor(cursor: string, userId: UserId): CursorKey | string {
  const bytes: Buffer = Buffer.from(cursor, "base64url");
  // Node's decoder skips characters outside the alphabet instead of failing, so a cursor counts as base64url only if
  // it re-encodes to itself.
  if (cursor.length === 0 || bytes.toString("base64url") !== cursor) {
    return "cursor is not base64url";
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(bytes.toString("utf8"));
  } catch {
    return "cursor is not JSON";
  }
  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
    return "cursor is not a JSON object";
  }
  const fields: Record<string, unknown> = decoded as Record<string, unknown>;
  const keys: string[] = Object.keys(fields).sort();
  if (keys.length !== 2 || keys[0] !== "sentAt" || keys[1] !== "userId") {
    return "cursor must hold exactly userId and sentAt";
  }
  const { userId: owner, sentAt } = fields;
  if (typeof owner !== "string" || typeof sentAt !== "string") {
    return "cursor userId and sentAt must be strings";
  }
  // Only the exact ISO form this repository writes, so one position never has two spellings.
  const at: Date = new Date(sentAt);
  if (Number.isNaN(at.getTime()) || at.toISOString() !== sentAt) {
    return "cursor sentAt is not an ISO 8601 instant";
  }
  if (owner !== userId.value) {
    // Rule 6: a cursor from another user's page must not open that user's history.
    return "cursor was not issued for this user";
  }
  return { userId: owner, sentAt };
}

/**
 * A NotificationRepository held in memory, keyed like NotificationHistory: one list per user, unique by sentAt. It
 * must pass the same contract suite as S04's DynamoDB repository (D21), so use-case tests that rely on it mean the
 * same thing in AWS.
 */
export class InMemoryNotificationRepository implements NotificationRepository {
  private readonly journal: string[];
  /** Per user, newest first, at most one notification per sentAt millisecond. */
  private readonly byUser: Map<string, Notification[]> = new Map<string, Notification[]>();

  constructor(options: InMemoryNotificationRepositoryOptions = {}) {
    this.journal = options.journal ?? [];
    for (const notification of options.initial ?? []) {
      if (!this.store(notification)) {
        // Seeding two notifications with one key is a test bug, not something a repository could hold.
        throw new Error(
          `initial repeats ${notification.userId.value} at ${notification.sentAt.toISOString()}`,
        );
      }
    }
  }

  // Not `async`, and the journal entry is pushed before returning, so it is recorded at call time; errors are
  // returned as rejected promises, never thrown, because the port is asynchronous.
  latestFor(userId: UserId): Promise<Notification | null> {
    this.journal.push(`latestFor ${userId.value}`);
    return Promise.resolve(this.history(userId)[0] ?? null);
  }

  record(notification: Notification): Promise<boolean> {
    this.journal.push(`record ${notification.userId.value} ${notification.sentAt.toISOString()}`);
    return Promise.resolve(this.store(notification));
  }

  listFor(userId: UserId, page: PageRequest): Promise<Page<Notification>> {
    this.journal.push(`listFor ${userId.value}`);
    const { limit, cursor } = page;
    if (!Number.isInteger(limit) || limit < MIN_LIMIT || limit > MAX_LIMIT) {
      return Promise.reject(
        new ValidationError("Invalid page request", [
          `limit must be an integer from ${MIN_LIMIT} to ${MAX_LIMIT}, got ${String(limit)}`,
        ]),
      );
    }
    let after: number | undefined;
    if (cursor !== undefined) {
      const key: CursorKey | string = decodeCursor(cursor, userId);
      if (typeof key === "string") {
        return Promise.reject(new ValidationError("Invalid page request", [key]));
      }
      after = new Date(key.sentAt).getTime();
    }
    // Like ExclusiveStartKey with ScanIndexForward false: everything strictly older than the cursor's position. The
    // position needn't still be stored (a TTL may have removed it), so it isn't looked up.
    const rest: Notification[] = this.history(userId).filter(
      (n: Notification) => after === undefined || n.sentAt.getTime() < after,
    );
    const items: Notification[] = rest.slice(0, limit);
    const last: Notification | undefined = items[items.length - 1];
    // The fake knows whether anything follows, so it never issues a cursor to an empty page; the contract also
    // allows the DynamoDB behaviour of a cursor after every full page.
    const nextCursor: string | null =
      rest.length > limit && last !== undefined
        ? encodeCursor({ userId: userId.value, sentAt: last.sentAt.toISOString() })
        : null;
    return Promise.resolve({ items, nextCursor });
  }

  private history(userId: UserId): readonly Notification[] {
    return this.byUser.get(userId.value) ?? [];
  }

  /** Adds the notification unless the user already has one at that sentAt (attribute_not_exists, AP-08). */
  private store(notification: Notification): boolean {
    const history: Notification[] = this.byUser.get(notification.userId.value) ?? [];
    const at: number = notification.sentAt.getTime();
    if (history.some((n: Notification) => n.sentAt.getTime() === at)) {
      return false;
    }
    history.push(notification);
    history.sort((a: Notification, b: Notification) => b.sentAt.getTime() - a.sentAt.getTime());
    this.byUser.set(notification.userId.value, history);
    return true;
  }
}
