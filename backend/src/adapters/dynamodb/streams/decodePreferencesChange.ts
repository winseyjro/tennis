import type { DynamoDBRecord, StreamRecord } from "aws-lambda";

import type { Preferences } from "../../../domain/preferences/Preferences";
import { ValidationError } from "../../../domain/shared/errors";
import { UserId } from "../../../domain/shared/UserId";
import { toDomain } from "../user-preferences/userPreferencesMapper";
import { decodeImage, describeKey, readKeys, type UnreadableKeys } from "./streamImage";

const KEY_NAMES: readonly string[] = ["userId"];

/** A UserPreferences stream record as the arguments of SyncSubscriptions.execute. */
export interface PreferencesChange {
  /** From dynamodb.Keys, which every event type carries. */
  readonly userId: UserId;
  /** The preferences now stored, or null when the item was deleted. */
  readonly current: Preferences | null;
  /**
   * S19: the OldImage of a MODIFY, so the sync can tell whether a save changed the user's choices. Null for INSERT and
   * REMOVE, and for a MODIFY whose OldImage is missing or unreadable, so a problem there can't fail the sync.
   */
  readonly previous: Preferences | null;
}

/**
 * The change a UserPreferences stream record describes (SOFTWARE_ARCHITECTURE.md §6.3, design D9). NewImage is
 * decoded with the repository's item schema and mapper, so the sync and AP-05 read one stored shape.
 *
 * - INSERT, MODIFY → `current` from NewImage.
 * - MODIFY also decodes OldImage into `previous`, or null when it can't be read (S19).
 * - REMOVE → `current` null, without reading any image. Unlike a slot REMOVE, this one matters: deleting the
 *   account must clear the user's subscription rows (DATA_MODEL.md §8 Q4), so it is decoded rather than dropped.
 *
 * Throws ValidationError naming the record's key (or its eventID when there is no readable key) for a missing or
 * invalid key, a missing or invalid NewImage, a NewImage for another user, or an unsupported eventName.
 */
export function decodePreferencesChange(record: DynamoDBRecord): PreferencesChange {
  const { eventName } = record;
  const stream: StreamRecord | undefined = record.dynamodb;
  const eventLabel: string = `${String(record.eventID)} (${String(eventName)})`;
  if (stream === undefined) {
    throw new ValidationError(`Stream record ${eventLabel} has no dynamodb section`);
  }

  // The user comes from Keys rather than an image, because a REMOVE must be decoded without reading its images.
  const keys: Record<string, unknown> | UnreadableKeys = readKeys(stream.Keys);
  if (typeof keys === "string") {
    throw new ValidationError(`Stream record ${eventLabel} has ${keys}`);
  }
  const key: string = describeKey(stream.Keys, KEY_NAMES);
  const userId: UserId = userIdFrom(keys["userId"], key);

  switch (eventName) {
    case "INSERT":
    case "MODIFY": {
      const current: Preferences = decodeImage(stream.NewImage, "NewImage", key, toDomain);
      // Only a hand-edited item could cause this, but syncing it would write rows under the wrong user.
      if (!current.userId.equals(userId)) {
        throw new ValidationError(`Stream record ${key} has a NewImage for another user: userId=${JSON.stringify(current.userId.value)}`);
      }
      return { userId, current, previous: eventName === "MODIFY" ? previousFrom(stream.OldImage, key) : null };
    }
    case "REMOVE":
      return { userId, current: null, previous: null };
    default:
      throw new ValidationError(`Stream record ${key} has unsupported eventName ${JSON.stringify(eventName)}`);
  }
}

function previousFrom(image: StreamRecord["OldImage"], key: string): Preferences | null {
  try {
    return decodeImage(image, "OldImage", key, toDomain);
  } catch (error: unknown) {
    // Only a missing or unreadable OldImage means "nothing to compare with"; anything else is a real fault.
    if (error instanceof ValidationError) {
      return null;
    }
    throw error;
  }
}

function userIdFrom(raw: unknown, key: string): UserId {
  if (typeof raw !== "string") {
    throw new ValidationError(`Stream record ${key} has no string userId key`);
  }
  try {
    return UserId.of(raw);
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      throw new ValidationError(`Stream record ${key} has an invalid userId key: ${error.message}`, error.details);
    }
    throw error;
  }
}
