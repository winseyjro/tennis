import type { DynamoDBRecord, StreamRecord } from "aws-lambda";

import { ValidationError } from "../../../domain/shared/errors";
import { SlotChange } from "../../../domain/slots/SlotChange";
import { toDomain } from "../court-availability/courtAvailabilityMapper";
import { decodeImage, describeKey } from "./streamImage";

const KEY_NAMES: readonly string[] = ["courtDate", "startTime"];

/**
 * The slot change a CourtAvailability stream record describes (SOFTWARE_ARCHITECTURE.md §6.3). Images are decoded
 * with the repository's item schema and mapper, so the stream and AP-01 read one stored shape (D13).
 *
 * - INSERT → `before` undefined, `after` from NewImage.
 * - MODIFY → `before` from OldImage, `after` from NewImage.
 * - REMOVE → null, without reading any image (TTL deletions must never fail the batch, D13).
 *
 * Throws ValidationError naming the item key and the image for a missing or invalid image.
 */
export function decodeSlotChange(record: DynamoDBRecord): SlotChange | null {
  const { eventName } = record;
  // Checked before anything else, so a REMOVE can't fail even if its record is odd in other ways.
  if (eventName === "REMOVE") return null;

  const stream: StreamRecord | undefined = record.dynamodb;
  if (stream === undefined) {
    throw new ValidationError(`Stream record ${String(record.eventID)} (${String(eventName)}) has no dynamodb section`);
  }
  const key: string = describeKey(stream.Keys, KEY_NAMES);

  switch (eventName) {
    case "INSERT":
      return new SlotChange(undefined, decodeImage(stream.NewImage, "NewImage", key, toDomain));
    case "MODIFY":
      // A MODIFY without OldImage only happens with a stream view type other than NEW_AND_OLD_IMAGES. Treating it as
      // "no before" would report every modified open slot as an opening, so it fails loudly instead.
      return new SlotChange(
        decodeImage(stream.OldImage, "OldImage", key, toDomain),
        decodeImage(stream.NewImage, "NewImage", key, toDomain),
      );
    default:
      throw new ValidationError(`Stream record ${key} has unsupported eventName ${JSON.stringify(eventName)}`);
  }
}
