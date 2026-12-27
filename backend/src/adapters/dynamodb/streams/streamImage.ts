import type { AttributeValue as SdkAttributeValue } from "@aws-sdk/client-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import type { AttributeValue } from "aws-lambda";

import { ValidationError } from "../../../domain/shared/errors";

/**
 * What every stream decoder needs to read a record's keys and images (design D16). Each decoder passes its own
 * table's key names and mapper, so this module holds no table's attribute names.
 */

export type Image = Record<string, AttributeValue>;
export type ImageName = "NewImage" | "OldImage";

/** Why a record's dynamodb.Keys couldn't be read. */
export type UnreadableKeys = "no Keys" | "unreadable Keys";

/** DynamoDB JSON → a plain object. unmarshall's own errors (for example a malformed attribute value or a number too
 *  large for a double) become ValidationErrors, so a bad record is reported on its own instead of failing the batch. */
export function toPlainObject(image: Image): Record<string, unknown> {
  try {
    // @types/aws-lambda and the SDK type the same wire format separately (an interface of optional members vs a
    // tagged union), so the image is re-typed; the values are what DynamoDB Streams delivers.
    return unmarshall(image as unknown as Record<string, SdkAttributeValue>);
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);
    throw new ValidationError(`cannot unmarshall image: ${message}`, [message]);
  }
}

/** The record's key from dynamodb.Keys as a plain object, or why it can't be read. */
export function readKeys(keys: Image | undefined): Record<string, unknown> | UnreadableKeys {
  if (keys === undefined) return "no Keys";
  try {
    return toPlainObject(keys);
  } catch {
    return "unreadable Keys";
  }
}

/** The record's key as `name=<JSON>` per key attribute, from dynamodb.Keys, which every view type carries, so a
 *  record without images can still be found in the table. */
export function describeKey(keys: Image | undefined, keyNames: readonly string[]): string {
  const key: Record<string, unknown> | UnreadableKeys = readKeys(keys);
  if (typeof key === "string") return `(${key})`;
  return keyNames.map((name: string) => `${name}=${JSON.stringify(key[name])}`).join(" ");
}

/**
 * `image` read with the table's mapper. Throws ValidationError naming the record's key and the image when the image
 * is missing, can't be unmarshalled or fails the mapper; the mapper's details are kept.
 */
export function decodeImage<T>(
  image: Image | undefined,
  name: ImageName,
  key: string,
  toDomain: (item: unknown) => T,
): T {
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
