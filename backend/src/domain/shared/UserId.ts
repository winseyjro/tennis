import { ValidationError } from "./errors";

// Lowercase only, so each user has exactly one spelling: the ID is a key in every user table and in cursors, and
// "ABC…" and "abc…" would otherwise be two users. `$` without the m flag matches only at the end of the string, so a
// trailing newline is rejected too.
const LOWERCASE_UUID: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A user's identity: their Cognito `sub` (DATA_MODEL.md §3.1). */
export class UserId {
  private constructor(readonly value: string) { }

  /**
   * A lowercase UUID, 8-4-4-4-12 hex digits. Throws ValidationError otherwise (D11), so a malformed queue message
   * or cursor fails where it enters the system instead of reaching a repository.
   */
  static of(value: string): UserId {
    if (!LOWERCASE_UUID.test(value)) {
      // The value goes in as is rather than through JSON.stringify, so the message holds the exact string received
      // (a trailing newline or space stays visible as itself, not as an escape).
      throw new ValidationError(`Invalid user ID "${value}": expected a lowercase UUID (8-4-4-4-12 hex digits)`);
    }
    return new UserId(value);
  }

  equals(other: UserId): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
