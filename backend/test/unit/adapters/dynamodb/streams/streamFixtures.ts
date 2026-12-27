// Loads the hand-written stream events in backend/test/fixtures/events/ and builds stream records from domain slots,
// so the decoder tests (and later the stream-handler tests) use the same images the repository would write.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { marshall } from "@aws-sdk/util-dynamodb";
import type { AttributeValue, DynamoDBRecord, DynamoDBStreamEvent } from "aws-lambda";

/** The write time behind the fixtures' OldImage `updatedAt`; their NewImage uses EXAMPLE_WRITE_TIME. */
export const EARLIER_WRITE_TIME: Date = new Date("2026-12-24T10:00:02.000Z");

export type StreamFixture =
  | "stream-insert-open"
  | "stream-modify-closed-to-open"
  | "stream-modify-open-spaces-changed"
  | "stream-remove-ttl"
  | "stream-insert-no-new-image"
  | "stream-insert-invalid-image"
  | "preferences-insert"
  | "preferences-modify"
  | "preferences-remove";

const EVENTS_DIR: string = join(__dirname, "../../../../fixtures/events");

export function loadStreamEvent(name: StreamFixture): DynamoDBStreamEvent {
  return JSON.parse(readFileSync(join(EVENTS_DIR, `${name}.json`), "utf8")) as DynamoDBStreamEvent;
}

/** The fixture's only record. Each fixture holds one, so a test names exactly the case it is about. */
export function loadStreamRecord(name: StreamFixture): DynamoDBRecord {
  const records: DynamoDBRecord[] = loadStreamEvent(name).Records;
  const [record] = records;
  if (record === undefined || records.length !== 1) {
    throw new Error(`Fixture ${name} must hold exactly one record, found ${records.length}`);
  }
  return record;
}

/** A stored item in DynamoDB JSON, as a stream image carries it. `object`, because CourtAvailabilityItem is an
 *  interface and so has no index signature. */
export function toImage(item: object): Record<string, AttributeValue> {
  // util-dynamodb and @types/aws-lambda type the same wire format separately (a tagged union vs an interface of
  // optional members), so the result is re-typed; the values are what DynamoDB Streams would deliver.
  return marshall({ ...item }) as unknown as Record<string, AttributeValue>;
}

export interface RecordImages {
  readonly newItem?: object;
  readonly oldItem?: object;
}

/** A NEW_AND_OLD_IMAGES record for the slot at 10:00 on 2026-12-27, with only the images a case needs. */
export function streamRecord(eventName: "INSERT" | "MODIFY" | "REMOVE", images: RecordImages): DynamoDBRecord {
  return {
    eventID: "built-in-test",
    eventName,
    eventVersion: "1.1",
    eventSource: "aws:dynamodb",
    awsRegion: "eu-west-2",
    dynamodb: {
      Keys: toImage({ courtDate: "highbury-tennis#2026-12-27", startTime: "10:00" }),
      ...(images.newItem === undefined ? {} : { NewImage: toImage(images.newItem) }),
      ...(images.oldItem === undefined ? {} : { OldImage: toImage(images.oldItem) }),
      SequenceNumber: "1",
      SizeBytes: 1,
      StreamViewType: "NEW_AND_OLD_IMAGES",
    },
    eventSourceARN: "arn:aws:dynamodb:eu-west-2:123456789012:table/CourtAvailability/stream/2026-12-01T00:00:00.000",
  };
}
