import type { AttributeValue as SdkAttributeValue } from "@aws-sdk/client-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import type { AttributeValue, DynamoDBRecord, StreamRecord } from "aws-lambda";

import { ValidationError } from "../../../domain/shared/errors";
import type { CourtSlot } from "../../../domain/slots/CourtSlot";
import { SlotChange } from "../../../domain/slots/SlotChange";
import { toDomain } from "../court-availability/courtAvailabilityMapper";

type Image = Record<string, AttributeValue>;
type ImageName = "NewImage" | "OldImage";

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
  const key: string = describeKey(stream.Keys);

  switch (eventName) {
    case "INSERT":
      return new SlotChange(undefined, decodeImage(stream.NewImage, "NewImage", key));
    case "MODIFY":
      // A MODIFY without OldImage only happens with a stream view type other than NEW_AND_OLD_IMAGES. Treating it as
      // "no before" would report every modified open slot as an opening, so it fails loudly instead.
      return new SlotChange(decodeImage(stream.OldImage, "OldImage", key), decodeImage(stream.NewImage, "NewImage", key));
    default:
      throw new ValidationError(`Stream record ${key} has unsupported eventName ${JSON.stringify(eventName)}`);
  }
}

function decodeImage(image: Image | undefined, name: ImageName, key: string): CourtSlot {
  if (image === undefined) {
    throw new ValidationError(`Stream record ${key} has no ${name}`);
  }
  try {
    return toDomain(toPlainObject(image));
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      throw new ValidationError(`Stream record ${key} has an invalid ${name}: ${error.message}`, error.details);
    }
    throw error;
  }
}

/** DynamoDB JSON → a plain object. unmarshall's own errors (for example a malformed attribute value or a number too
 *  large for a double) become ValidationErrors, so a bad record is reported on its own instead of failing the batch. */
function toPlainObject(image: Image): Record<string, unknown> {
  try {
    // @types/aws-lambda and the SDK type the same wire format separately (an interface of optional members vs a
    // tagged union), so the image is re-typed; the values are what DynamoDB Streams delivers.
    return unmarshall(image as unknown as Record<string, SdkAttributeValue>);
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);
    throw new ValidationError(`cannot unmarshall image: ${message}`, [message]);
  }
}

/** The record's key from dynamodb.Keys, which every view type carries, so a record without images can still be found
 *  in the table. */
function describeKey(keys: Image | undefined): string {
  if (keys === undefined) return "(no Keys)";
  let key: Record<string, unknown>;
  try {
    key = toPlainObject(keys);
  } catch {
    return "(unreadable Keys)";
  }
  return `courtDate=${JSON.stringify(key["courtDate"])} startTime=${JSON.stringify(key["startTime"])}`;
}
