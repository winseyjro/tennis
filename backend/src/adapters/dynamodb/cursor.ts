/**
 * Opaque page cursors: base64url of the JSON of a primary key (SOFTWARE_ARCHITECTURE.md §6.2 rule 2, design D4). This
 * module only encodes and decodes. Each table's keys module checks the decoded fields and the owner (rule 6), so the
 * codec knows nothing about any table.
 */

/** base64url of the JSON object of `fields`, written in the given order so one key always gives one string. */
export function encodeCursor(fields: readonly (readonly [string, string])[]): string {
  return Buffer.from(JSON.stringify(Object.fromEntries(fields)), "utf8").toString("base64url");
}

/**
 * The decoded JSON object, or the reason the string isn't a cursor. The reasons are the in-memory fake's, so the
 * contract suite sees the same rejection from both.
 */
export function decodeCursor(cursor: string): Record<string, unknown> | string {
  const bytes: Buffer = Buffer.from(cursor, "base64url");
  // Node's decoder skips characters outside the alphabet instead of failing, so a string counts as base64url only if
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
  return decoded as Record<string, unknown>;
}
