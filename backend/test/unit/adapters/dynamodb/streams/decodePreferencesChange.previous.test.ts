// S19 Part A: decodePreferencesChange also returns `previous`, the decoded OldImage of a MODIFY, so the sync handler
// can tell whether a save changed the user's choices (S19 design "decodePreferencesChange").
import type { DynamoDBRecord } from "aws-lambda";
import { decodePreferencesChange } from "../../../../../src/adapters/dynamodb/streams/decodePreferencesChange";
import type { Preferences } from "../../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { EXAMPLE_ITEM, EXAMPLE_USER_ID, examplePreferences, exampleWithout, viewOf } from "../user-preferences/exampleItem";
import { toImage } from "./streamFixtures";

/** The first save: one court, one window, no name, paused. Differs from EXAMPLE_ITEM in every choice. */
const OLD_ITEM: Readonly<Record<string, unknown>> = {
  ...exampleWithout("name"),
  courts: ["highbury-tennis"],
  dayTimeWindows: [{ day: 0, hourStart: 10, hourEnd: 14 }],
  active: false,
};

function record(
  eventName: "INSERT" | "MODIFY" | "REMOVE",
  images: { readonly newItem?: object; readonly oldItem?: object },
): DynamoDBRecord {
  return {
    eventID: "s19-test",
    eventName,
    eventVersion: "1.1",
    eventSource: "aws:dynamodb",
    awsRegion: "eu-west-2",
    dynamodb: {
      Keys: toImage({ userId: EXAMPLE_USER_ID }),
      ...(images.newItem === undefined ? {} : { NewImage: toImage(images.newItem) }),
      ...(images.oldItem === undefined ? {} : { OldImage: toImage(images.oldItem) }),
      SequenceNumber: "1",
      SizeBytes: 1,
      StreamViewType: "NEW_AND_OLD_IMAGES",
    },
    eventSourceARN: "arn:aws:dynamodb:eu-west-2:123456789012:table/UserPreferences/stream/2026-12-01T00:00:00.000",
  };
}

describe("S19 R1.1 a MODIFY decodes its OldImage into previous", () => {
  it("returns the OldImage's preferences as previous and the NewImage's as current", () => {
    const change = decodePreferencesChange(record("MODIFY", { newItem: EXAMPLE_ITEM, oldItem: OLD_ITEM }));
    expect(viewOf(change.current as Preferences)).toEqual(viewOf(examplePreferences()));
    expect(change.previous).not.toBeNull();
    expect(viewOf(change.previous as Preferences)).toEqual(
      viewOf(examplePreferences({ name: undefined, courts: ["highbury-tennis"], windows: [{ day: 0, hourStart: 10, hourEnd: 14 }], active: false })),
    );
  });
});

describe("S19 R1.3 previous is null when there is nothing safe to compare", () => {
  it("is null for an INSERT, even when the record carries an OldImage", () => {
    expect(decodePreferencesChange(record("INSERT", { newItem: EXAMPLE_ITEM, oldItem: OLD_ITEM })).previous).toBeNull();
  });

  it("is null for a REMOVE, without reading its images", () => {
    const change = decodePreferencesChange(record("REMOVE", { oldItem: { ...EXAMPLE_ITEM, active: "yes" } }));
    expect(change.current).toBeNull();
    expect(change.previous).toBeNull();
  });

  it("is null for a MODIFY with no OldImage, and current still decodes", () => {
    const change = decodePreferencesChange(record("MODIFY", { newItem: EXAMPLE_ITEM }));
    expect(change.previous).toBeNull();
    expect(viewOf(change.current as Preferences)).toEqual(viewOf(examplePreferences()));
  });

  it.each<[string, object]>([
    ["a field of the wrong type", { ...EXAMPLE_ITEM, active: "yes" }],
    ["an empty courts list", { ...EXAMPLE_ITEM, courts: [] }],
    ["a missing email", exampleWithout("email")],
  ])("is null, and does not throw, for a MODIFY whose OldImage has %s", (_label: string, oldItem: object) => {
    const change = decodePreferencesChange(record("MODIFY", { newItem: EXAMPLE_ITEM, oldItem }));
    expect(change.previous).toBeNull();
    expect(viewOf(change.current as Preferences)).toEqual(viewOf(examplePreferences()));
  });
});

describe("S19 an invalid NewImage still throws, whatever the OldImage", () => {
  it("throws a ValidationError for a MODIFY whose NewImage is invalid and whose OldImage is valid", () => {
    expect(() =>
      decodePreferencesChange(record("MODIFY", { newItem: { ...EXAMPLE_ITEM, active: "yes" }, oldItem: OLD_ITEM })),
    ).toThrow(ValidationError);
  });
});
