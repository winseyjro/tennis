// Feature: 02-walking-skeleton, Property 3: Stream decoding agrees with the mapper and detects openings exactly
// **Validates: Requirements 9.2, 9.3, 9.4, 9.6, 9.7**
//
// decodeSlotChange.test.ts pins the hand-written fixtures. This test covers any slot pair: records are built the way
// DynamoDB Streams would deliver an AP-02 write (marshall over toItem), so decoding must give back the exact slots,
// and the opening expectation is computed from the two isOpen flags directly, not through SlotChange.opensSlot.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import type { AttributeValue, DynamoDBRecord } from "aws-lambda";

import { primaryKey } from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityKeys";
import { toItem } from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityMapper";
import { decodeSlotChange } from "../../../../../src/adapters/dynamodb/streams/decodeSlotChange";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import type { SlotChange } from "../../../../../src/domain/slots/SlotChange";
import { SlotId } from "../../../../../src/domain/slots/SlotId";
import { toImage } from "./streamFixtures";

const RUNS = 100; // D20

interface SlotState {
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
  readonly bookingUrl: string;
}

/** A write as AP-02 makes it: the slot and the instant that becomes updatedAt. */
interface Write {
  readonly slot: CourtSlot;
  readonly at: Date;
}

interface Change {
  readonly before: Write | undefined;
  readonly after: Write;
}

const COURT_ID_CHARS: readonly string[] = [..."abcdefghijklmnopqrstuvwxyz0123456789-"];

const courtIdArb: fc.Arbitrary<CourtId> = fc
  .string({ unit: fc.constantFrom(...COURT_ID_CHARS), minLength: 1, maxLength: 64 })
  .map((value: string): CourtId => CourtId.of(value));

const dateArb: fc.Arbitrary<LondonDate> = fc
  .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2100-12-31T00:00:00Z"), noInvalidDate: true })
  .map((instant: Date): LondonDate => LondonDate.parse(instant.toISOString().slice(0, 10)));

const startTimeArb: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
  .map(([hour, minute]: [number, number]): string => `${pad(hour)}:${pad(minute)}`);

const slotIdArb: fc.Arbitrary<SlotId> = fc
  .tuple(courtIdArb, dateArb, startTimeArb)
  .map(([courtId, date, startTime]: [CourtId, LondonDate, string]): SlotId => SlotId.of(courtId, date, startTime));

// The full cost range matters here: pounds are stored as costPence / 100, and the decoder must round them back to
// the same integer for every value, not only for the fixtures' 1285.
const stateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.boolean(),
  spaces: fc.integer({ min: 0, max: 50 }),
  costPence: fc.integer({ min: 0, max: 100_000 }),
  bookingUrl: fc
    .string({ unit: fc.constantFrom(...COURT_ID_CHARS), maxLength: 20 })
    .map((path: string): string => `https://bookings.example.org/${path}`),
});

const instantArb: fc.Arbitrary<Date> = fc.date({
  min: new Date("2000-01-01T00:00:00Z"),
  max: new Date("2100-12-31T23:59:59Z"),
  noInvalidDate: true,
});

const writeArb = (id: SlotId): fc.Arbitrary<Write> =>
  fc.record({ state: stateArb, at: instantArb }).map(
    ({ state, at }: { state: SlotState; at: Date }): Write => ({ slot: CourtSlot.create({ id, ...state }), at }),
  );

// `before` and `after` share one SlotId, as the old and new image of one item always do.
const changeArb: fc.Arbitrary<Change> = slotIdArb.chain(
  (id: SlotId): fc.Arbitrary<Change> =>
    fc.record({ before: fc.option(writeArb(id), { nil: undefined }), after: writeArb(id) }),
);

// A REMOVE may carry a valid image, an image the schema rejects, or none. The decoder must ignore all of them, so TTL
// deletions (and a filter mistake that lets them through) never fail the batch (D13).
type RemoveImage = { readonly kind: "none" } | { readonly kind: "valid" | "invalid"; readonly write: Write };

const removeImageArb = (id: SlotId): fc.Arbitrary<RemoveImage> =>
  fc.oneof(
    fc.constant<RemoveImage>({ kind: "none" }),
    writeArb(id).map((write: Write): RemoveImage => ({ kind: "valid", write })),
    writeArb(id).map((write: Write): RemoveImage => ({ kind: "invalid", write })),
  );

describe("Property 3 / R9.2–R9.7 stream decoding agrees with the mapper and detects openings exactly", () => {
  it("INSERT and MODIFY records built from toItem decode to the same slots, opening exactly when after opens", async () => {
    await fc.assert(
      fc.property(changeArb, ({ before, after }: Change): void => {
        const record: DynamoDBRecord = buildRecord(before === undefined ? "INSERT" : "MODIFY", after.slot.id, {
          newImage: imageOf(after),
          oldImage: before === undefined ? undefined : imageOf(before),
        });

        const change: SlotChange | null = decodeSlotChange(record);

        expect(change).not.toBeNull();
        expectSameSlot(change?.after, after.slot);
        if (before === undefined) {
          expect(change?.before).toBeUndefined();
        } else {
          expectSameSlot(change?.before, before.slot);
        }
        // The oracle: R9.7 written out over the generated flags.
        const opens: boolean = after.slot.isOpen && (before === undefined || !before.slot.isOpen);
        expect(change?.opensSlot()).toBe(opens);
      }),
      { numRuns: RUNS },
    );
  });

  it("REMOVE records decode to null whatever images they carry", async () => {
    const removeArb = slotIdArb.chain((id: SlotId) =>
      fc.record({ id: fc.constant(id), oldImage: removeImageArb(id), newImage: removeImageArb(id) }),
    );
    await fc.assert(
      fc.property(
        removeArb,
        ({ id, oldImage, newImage }: { id: SlotId; oldImage: RemoveImage; newImage: RemoveImage }): void => {
          const record: DynamoDBRecord = buildRecord("REMOVE", id, {
            oldImage: removeImage(oldImage),
            newImage: removeImage(newImage),
          });
          expect(decodeSlotChange(record)).toBeNull();
        },
      ),
      { numRuns: RUNS },
    );
  });
});

/** The NEW_AND_OLD_IMAGES image DynamoDB Streams delivers for an AP-02 write. */
function imageOf(write: Write): Record<string, AttributeValue> {
  return toImage(toItem(write.slot, write.at));
}

function removeImage(image: RemoveImage): Record<string, AttributeValue> | undefined {
  switch (image.kind) {
    case "none":
      return undefined;
    case "valid":
      return imageOf(image.write);
    case "invalid":
      // A legacy attribute and a negative count, both of which CourtAvailabilityItem rejects.
      return toImage({ ...toItem(image.write.slot, image.write.at), endTime: "11:00", spaces: -1 });
  }
}

/** A record for one item. streamFixtures.streamRecord fixes the Keys to one slot, so the record is built here with
 *  Keys from the generated SlotId, as the real stream would carry them. */
function buildRecord(
  eventName: "INSERT" | "MODIFY" | "REMOVE",
  id: SlotId,
  images: { readonly newImage?: Record<string, AttributeValue>; readonly oldImage?: Record<string, AttributeValue> },
): DynamoDBRecord {
  return {
    eventID: "property-test",
    eventName,
    eventVersion: "1.1",
    eventSource: "aws:dynamodb",
    awsRegion: "eu-west-2",
    dynamodb: {
      Keys: toImage(primaryKey(id)),
      ...(images.newImage === undefined ? {} : { NewImage: images.newImage }),
      ...(images.oldImage === undefined ? {} : { OldImage: images.oldImage }),
      SequenceNumber: "1",
      SizeBytes: 1,
      StreamViewType: "NEW_AND_OLD_IMAGES",
    },
    eventSourceARN: "arn:aws:dynamodb:eu-west-2:123456789012:table/CourtAvailability/stream/2026-12-01T00:00:00.000",
  };
}

/** Field by field, so a failure names the field that differs, and SlotId is compared by its string form. */
function expectSameSlot(actual: CourtSlot | undefined, expected: CourtSlot): void {
  expect(actual).toBeInstanceOf(CourtSlot);
  expect({
    id: actual?.id.toString(),
    isOpen: actual?.isOpen,
    spaces: actual?.spaces,
    costPence: actual?.costPence,
    bookingUrl: actual?.bookingUrl,
  }).toEqual({
    id: expected.id.toString(),
    isOpen: expected.isOpen,
    spaces: expected.spaces,
    costPence: expected.costPence,
    bookingUrl: expected.bookingUrl,
  });
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
