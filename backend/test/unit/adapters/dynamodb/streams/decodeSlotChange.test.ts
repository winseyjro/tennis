import type { DynamoDBRecord } from "aws-lambda";

import { primaryKey } from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityKeys";
import { toItem } from "../../../../../src/adapters/dynamodb/court-availability/courtAvailabilityMapper";
import { decodeSlotChange } from "../../../../../src/adapters/dynamodb/streams/decodeSlotChange";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import type { SlotChange } from "../../../../../src/domain/slots/SlotChange";
import { buildSlot } from "../../../domain/slots/buildSlot";
import { EXAMPLE_ITEM, EXAMPLE_WRITE_TIME } from "../court-availability/exampleItem";
import {
  EARLIER_WRITE_TIME,
  loadStreamRecord,
  type StreamFixture,
  streamRecord,
  toImage,
} from "./streamFixtures";

// The slots behind the fixtures: all at highbury-tennis 2026-12-27 10:00, the buildSlot() defaults.
const OPEN: CourtSlot = buildSlot();
const CLOSED: CourtSlot = buildSlot({ isOpen: false, spaces: 0 });
const OPEN_FOUR_SPACES: CourtSlot = buildSlot({ spaces: 4 });

const KEY_PARTS: readonly string[] = ["highbury-tennis#2026-12-27", "10:00"];

/** The change a record decodes to; fails the test if the decoder returns null. */
function decoded(record: DynamoDBRecord): SlotChange {
  const change: SlotChange | null = decodeSlotChange(record);
  if (change === null) throw new Error("decodeSlotChange returned null");
  return change;
}

/** The ValidationError that decoding `record` throws; fails the test if it throws anything else or nothing. */
function rejection(record: DynamoDBRecord): ValidationError {
  try {
    decodeSlotChange(record);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error("decodeSlotChange accepted the record");
}

function expectNamesKey(error: ValidationError): void {
  for (const part of KEY_PARTS) expect(error.message).toContain(part);
}

// The fixtures are hand-written JSON, so these cases pin them to what toItem and marshall produce. If the stored shape
// changes, these fail instead of the decoder tests passing against a stale image.
describe("D19 stream fixtures hold the images the repository writes (NEW_AND_OLD_IMAGES)", () => {
  it.each<[StreamFixture, CourtSlot | undefined, CourtSlot | undefined]>([
    ["stream-insert-open", OPEN, undefined],
    ["stream-modify-closed-to-open", OPEN, CLOSED],
    ["stream-modify-open-spaces-changed", OPEN, OPEN_FOUR_SPACES],
    ["stream-remove-ttl", undefined, OPEN],
  ])("%s", (name: StreamFixture, after: CourtSlot | undefined, before: CourtSlot | undefined) => {
    const record: DynamoDBRecord = loadStreamRecord(name);
    expect(record.eventSource).toBe("aws:dynamodb");
    expect(record.dynamodb?.StreamViewType).toBe("NEW_AND_OLD_IMAGES");
    expect(record.dynamodb?.Keys).toEqual(toImage(primaryKey(OPEN.id)));
    expect(record.dynamodb?.NewImage).toEqual(
      after === undefined ? undefined : toImage(toItem(after, EXAMPLE_WRITE_TIME)),
    );
    // A REMOVE's OldImage is the last write; a MODIFY's is the write before.
    const oldWriteTime: Date = name === "stream-remove-ttl" ? EXAMPLE_WRITE_TIME : EARLIER_WRITE_TIME;
    expect(record.dynamodb?.OldImage).toEqual(before === undefined ? undefined : toImage(toItem(before, oldWriteTime)));
  });

  it("stream-insert-invalid-image is the open slot's image plus a legacy endTime and spaces -1", () => {
    expect(loadStreamRecord("stream-insert-invalid-image").dynamodb?.NewImage).toEqual(
      toImage({ ...toItem(OPEN, EXAMPLE_WRITE_TIME), endTime: "11:00", spaces: -1 }),
    );
  });

  it("stream-insert-no-new-image carries only the keys (KEYS_ONLY)", () => {
    const record: DynamoDBRecord = loadStreamRecord("stream-insert-no-new-image");
    expect(record.dynamodb?.Keys).toEqual(toImage(primaryKey(OPEN.id)));
    expect(record.dynamodb?.NewImage).toBeUndefined();
    expect(record.dynamodb?.OldImage).toBeUndefined();
  });
});

describe("R9.4 / R9.6 / D13 INSERT decodes NewImage with the repository's item schema and mapper", () => {
  it("decodes an INSERT of an open slot to a change with no before and that slot as after", () => {
    const change: SlotChange = decoded(loadStreamRecord("stream-insert-open"));
    expect(change.before).toBeUndefined();
    expect(change.after).toStrictEqual(OPEN);
    expect(change.opensSlot()).toBe(true);
  });

  it("decodes a closed slot too, rounding cost back to pence, and it isn't an opening", () => {
    // 10.05 pounds is 1005.0000000000001 pence in floating point, so this goes through toDomain's rounding.
    const slot: CourtSlot = buildSlot({ isOpen: false, spaces: 0, costPence: 1005 });
    const change: SlotChange = decoded(streamRecord("INSERT", { newItem: toItem(slot, EXAMPLE_WRITE_TIME) }));
    expect(change.before).toBeUndefined();
    expect(change.after).toStrictEqual(slot);
    expect(change.opensSlot()).toBe(false);
  });
});

describe("R9.2 / R9.3 / R9.6 / R9.7 MODIFY decodes both images", () => {
  it("decodes closed → open as an opening", () => {
    const change: SlotChange = decoded(loadStreamRecord("stream-modify-closed-to-open"));
    expect(change.before).toStrictEqual(CLOSED);
    expect(change.after).toStrictEqual(OPEN);
    expect(change.opensSlot()).toBe(true);
  });

  it("decodes open → open with changed spaces as a change that isn't an opening", () => {
    const change: SlotChange = decoded(loadStreamRecord("stream-modify-open-spaces-changed"));
    expect(change.before).toStrictEqual(OPEN_FOUR_SPACES);
    expect(change.after).toStrictEqual(OPEN);
    expect(change.opensSlot()).toBe(false);
  });

  it("decodes open → closed as a change that isn't an opening", () => {
    const change: SlotChange = decoded(
      streamRecord("MODIFY", {
        newItem: toItem(CLOSED, EXAMPLE_WRITE_TIME),
        oldItem: toItem(OPEN, EARLIER_WRITE_TIME),
      }),
    );
    expect(change.before).toStrictEqual(OPEN);
    expect(change.after).toStrictEqual(CLOSED);
    expect(change.opensSlot()).toBe(false);
  });
});

// D13: the stream filter already drops REMOVE. Returning null without parsing means a filter mistake can't push TTL
// deletions into the failure queue, whatever the deleted item looked like.
describe("R9.4 / D13 REMOVE decodes to null", () => {
  it("returns null for a TTL deletion", () => {
    expect(decodeSlotChange(loadStreamRecord("stream-remove-ttl"))).toBeNull();
  });

  it("returns null for a REMOVE whose OldImage fails the item schema", () => {
    expect(decodeSlotChange(streamRecord("REMOVE", { oldItem: { ...EXAMPLE_ITEM, endTime: "11:00" } }))).toBeNull();
  });

  it("returns null for a REMOVE with no images", () => {
    expect(decodeSlotChange(streamRecord("REMOVE", {}))).toBeNull();
  });
});

describe("R9.5 a missing or invalid image throws a ValidationError naming the item key", () => {
  it("rejects an INSERT without NewImage and names NewImage", () => {
    const error: ValidationError = rejection(loadStreamRecord("stream-insert-no-new-image"));
    expectNamesKey(error);
    expect(error.message).toContain("NewImage");
  });

  it("rejects a MODIFY that has OldImage but no NewImage", () => {
    const error: ValidationError = rejection(streamRecord("MODIFY", { oldItem: toItem(OPEN, EARLIER_WRITE_TIME) }));
    expectNamesKey(error);
    expect(error.message).toContain("NewImage");
  });

  it("rejects an invalid NewImage and names the image and every failing field", () => {
    const error: ValidationError = rejection(loadStreamRecord("stream-insert-invalid-image"));
    expectNamesKey(error);
    expect(error.message).toContain("NewImage");
    expect(error.message).toContain("endTime");
    expect(error.message).toContain("spaces");
  });

  it("rejects a MODIFY whose OldImage is invalid even when NewImage is valid, and names OldImage", () => {
    // A legacy-shaped earlier write: costPence instead of cost (DATA_MODEL.md §7).
    const legacy: Record<string, unknown> = { ...toItem(CLOSED, EARLIER_WRITE_TIME), costPence: 1285 };
    delete legacy["cost"];
    const error: ValidationError = rejection(
      streamRecord("MODIFY", { newItem: toItem(OPEN, EXAMPLE_WRITE_TIME), oldItem: legacy }),
    );
    expectNamesKey(error);
    expect(error.message).toContain("OldImage");
    expect(error.message).toContain("costPence");
  });

  it("rejects a record with no dynamodb section", () => {
    const record: DynamoDBRecord = loadStreamRecord("stream-insert-open");
    delete record.dynamodb;
    expect(rejection(record)).toBeInstanceOf(ValidationError);
  });
});
