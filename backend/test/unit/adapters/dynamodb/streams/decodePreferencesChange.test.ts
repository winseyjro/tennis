import type { AttributeValue, DynamoDBRecord } from "aws-lambda";

import {
  decodePreferencesChange,
  type PreferencesChange,
} from "../../../../../src/adapters/dynamodb/streams/decodePreferencesChange";
import { Preferences } from "../../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";
import {
  EXAMPLE_ITEM,
  EXAMPLE_USER_ID,
  examplePreferences,
  exampleWithout,
  viewOf,
} from "../user-preferences/exampleItem";
import { loadStreamRecord, type StreamFixture, toImage } from "./streamFixtures";

const OTHER_USER_ID: string = "0b6d4c1e-7a2f-4e8b-9c3d-5f1a2b3c4d5e";

/** The MODIFY fixture's NewImage: the §3.1 example saved again half an hour later, so createdAt stays. */
const RESAVED_ITEM: Readonly<Record<string, unknown>> = { ...EXAMPLE_ITEM, updatedAt: "2026-12-24T10:30:00.000Z" };

/** The MODIFY fixture's OldImage: the first save, paused, with one court, one window and no name. */
const FIRST_SAVE_ITEM: Readonly<Record<string, unknown>> = {
  ...exampleWithout("name"),
  courts: ["highbury-tennis"],
  dayTimeWindows: [{ day: 0, hourStart: 10, hourEnd: 14 }],
  active: false,
};

interface RecordParts {
  /** The record's dynamodb.Keys as a plain object; null leaves Keys out. Defaults to the example user's key. */
  readonly keys?: object | null;
  readonly newItem?: object;
  readonly oldItem?: object;
}

/** A NEW_AND_OLD_IMAGES UserPreferences record with only the parts a case needs. */
function preferencesRecord(eventName: "INSERT" | "MODIFY" | "REMOVE", parts: RecordParts = {}): DynamoDBRecord {
  const keys: object | null = parts.keys === undefined ? { userId: EXAMPLE_USER_ID } : parts.keys;
  return {
    eventID: "built-in-test",
    eventName,
    eventVersion: "1.1",
    eventSource: "aws:dynamodb",
    awsRegion: "eu-west-2",
    dynamodb: {
      ...(keys === null ? {} : { Keys: toImage(keys) }),
      ...(parts.newItem === undefined ? {} : { NewImage: toImage(parts.newItem) }),
      ...(parts.oldItem === undefined ? {} : { OldImage: toImage(parts.oldItem) }),
      SequenceNumber: "1",
      SizeBytes: 1,
      StreamViewType: "NEW_AND_OLD_IMAGES",
    },
    eventSourceARN: "arn:aws:dynamodb:eu-west-2:123456789012:table/UserPreferences/stream/2026-12-01T00:00:00.000",
  };
}

/** The ValidationError that decoding `record` throws; fails the test if it throws anything else or nothing. */
function rejection(record: DynamoDBRecord): ValidationError {
  try {
    decodePreferencesChange(record);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error("decodePreferencesChange accepted the record");
}

function expectUser(change: PreferencesChange, userId: string): void {
  expect(change.userId).toBeInstanceOf(UserId);
  expect(change.userId.value).toBe(userId);
}

// The fixtures are hand-written JSON, so these cases pin them to the §3.1 example as marshall writes it. If the
// stored shape changes, these fail instead of the decoder tests passing against a stale image.
describe("R14 preferences stream fixtures hold §3.1 items (NEW_AND_OLD_IMAGES)", () => {
  it.each<[StreamFixture, object | undefined, object | undefined]>([
    ["preferences-insert", EXAMPLE_ITEM, undefined],
    ["preferences-modify", RESAVED_ITEM, FIRST_SAVE_ITEM],
    ["preferences-remove", undefined, EXAMPLE_ITEM],
  ])("%s", (name: StreamFixture, newItem: object | undefined, oldItem: object | undefined) => {
    const record: DynamoDBRecord = loadStreamRecord(name);
    expect(record.eventSource).toBe("aws:dynamodb");
    expect(record.eventSourceARN).toContain("table/UserPreferences/");
    expect(record.dynamodb?.StreamViewType).toBe("NEW_AND_OLD_IMAGES");
    expect(record.dynamodb?.Keys).toEqual(toImage({ userId: EXAMPLE_USER_ID }));
    expect(record.dynamodb?.NewImage).toEqual(newItem === undefined ? undefined : toImage(newItem));
    expect(record.dynamodb?.OldImage).toEqual(oldItem === undefined ? undefined : toImage(oldItem));
  });
});

describe("R14.1 INSERT and MODIFY decode NewImage with the UserPreferences mapper", () => {
  it("decodes an INSERT of the §3.1 example to its user and preferences", () => {
    const change: PreferencesChange = decodePreferencesChange(loadStreamRecord("preferences-insert"));
    expectUser(change, EXAMPLE_USER_ID);
    expect(change.current).toBeInstanceOf(Preferences);
    expect(viewOf(change.current as Preferences)).toEqual(viewOf(examplePreferences()));
  });

  it("decodes a MODIFY to the NewImage's preferences, not the OldImage's", () => {
    const change: PreferencesChange = decodePreferencesChange(loadStreamRecord("preferences-modify"));
    expectUser(change, EXAMPLE_USER_ID);
    expect(change.current).toBeInstanceOf(Preferences);
    expect(viewOf(change.current as Preferences)).toEqual(viewOf(examplePreferences()));
  });

  it("decodes a MODIFY without OldImage, since only NewImage is read", () => {
    const change: PreferencesChange = decodePreferencesChange(preferencesRecord("MODIFY", { newItem: EXAMPLE_ITEM }));
    expect(viewOf(change.current as Preferences)).toEqual(viewOf(examplePreferences()));
  });

  it("decodes an item without name as preferences with name undefined", () => {
    const change: PreferencesChange = decodePreferencesChange(
      preferencesRecord("INSERT", { newItem: exampleWithout("name") }),
    );
    expect(viewOf(change.current as Preferences)).toEqual(viewOf(examplePreferences({ name: undefined })));
  });

  it("decodes a paused user (active false) rather than dropping the record", () => {
    const change: PreferencesChange = decodePreferencesChange(
      preferencesRecord("MODIFY", { newItem: { ...EXAMPLE_ITEM, active: false }, oldItem: EXAMPLE_ITEM }),
    );
    expect(change.current?.active).toBe(false);
  });
});

// A REMOVE is meaningful here (account deletion clears the user's rows), so it decodes to current null instead of
// being dropped, and its images are never read: the deleted item's shape can't fail the sync.
describe("R14.2 REMOVE decodes to the key's user with current null", () => {
  it("decodes the REMOVE fixture", () => {
    const change: PreferencesChange = decodePreferencesChange(loadStreamRecord("preferences-remove"));
    expectUser(change, EXAMPLE_USER_ID);
    expect(change.current).toBeNull();
  });

  it("decodes a REMOVE whose OldImage fails the item schema", () => {
    const change: PreferencesChange = decodePreferencesChange(
      preferencesRecord("REMOVE", { oldItem: { ...EXAMPLE_ITEM, lastNotifiedSlots: [], active: "yes" } }),
    );
    expectUser(change, EXAMPLE_USER_ID);
    expect(change.current).toBeNull();
  });

  it("decodes a REMOVE with no images", () => {
    const change: PreferencesChange = decodePreferencesChange(preferencesRecord("REMOVE"));
    expectUser(change, EXAMPLE_USER_ID);
    expect(change.current).toBeNull();
  });

  it("ignores a NewImage on a REMOVE, even an invalid one", () => {
    const change: PreferencesChange = decodePreferencesChange(
      preferencesRecord("REMOVE", { newItem: { ...EXAMPLE_ITEM, userId: OTHER_USER_ID, email: "x" } }),
    );
    expectUser(change, EXAMPLE_USER_ID);
    expect(change.current).toBeNull();
  });
});

describe("R14.3 a record that can't be decoded throws a ValidationError naming the record's key", () => {
  it("rejects a record with no dynamodb section and names its eventID", () => {
    const record: DynamoDBRecord = loadStreamRecord("preferences-insert");
    delete record.dynamodb;
    expect(rejection(record).message).toContain("e4da3b7fbbce2345d7772b0674a318d5");
  });

  it("rejects a REMOVE with no dynamodb section, since its user can't be found", () => {
    const record: DynamoDBRecord = loadStreamRecord("preferences-remove");
    delete record.dynamodb;
    expect(rejection(record).message).toContain("70efdf2ec9b086079795c442636b55fb");
  });

  it.each<["INSERT" | "MODIFY" | "REMOVE"]>([["INSERT"], ["MODIFY"], ["REMOVE"]])(
    "rejects a %s with no Keys and says so",
    (eventName: "INSERT" | "MODIFY" | "REMOVE") => {
      expect(rejection(preferencesRecord(eventName, { keys: null, newItem: EXAMPLE_ITEM })).message).toContain(
        "Keys",
      );
    },
  );

  it("rejects Keys that can't be unmarshalled and says so", () => {
    const record: DynamoDBRecord = preferencesRecord("INSERT", { newItem: EXAMPLE_ITEM });
    // An attribute value with no type tag, which unmarshall can't read ("No value defined"). The type forbids it, so
    // it is cast: the decoder must still cope with whatever the stream delivers.
    (record.dynamodb as { Keys: Record<string, AttributeValue> }).Keys = { userId: {} as unknown as AttributeValue };
    expect(rejection(record).message).toContain("Keys");
  });

  it.each<["INSERT" | "MODIFY" | "REMOVE"]>([["INSERT"], ["MODIFY"], ["REMOVE"]])(
    "rejects a %s whose userId key isn't a valid user ID and names it",
    (eventName: "INSERT" | "MODIFY" | "REMOVE") => {
      const record: DynamoDBRecord = preferencesRecord(eventName, {
        keys: { userId: "alice" },
        newItem: { ...EXAMPLE_ITEM, userId: "alice" },
      });
      expect(rejection(record).message).toContain("alice");
    },
  );

  it("rejects a userId key that isn't a string", () => {
    const error: ValidationError = rejection(preferencesRecord("REMOVE", { keys: { userId: 42 } }));
    expect(error.message).toContain("userId");
    expect(error.message).toContain("42");
  });

  it("rejects Keys without userId", () => {
    expect(rejection(preferencesRecord("REMOVE", { keys: { courtDate: "x" } })).message).toContain("userId");
  });

  it.each<["INSERT" | "MODIFY"]>([["INSERT"], ["MODIFY"]])(
    "rejects a %s without NewImage and names the key and NewImage",
    (eventName: "INSERT" | "MODIFY") => {
      const error: ValidationError = rejection(preferencesRecord(eventName, { oldItem: EXAMPLE_ITEM }));
      expect(error.message).toContain(EXAMPLE_USER_ID);
      expect(error.message).toContain("NewImage");
    },
  );

  it("rejects a NewImage that fails the item schema and names the key, NewImage and every failing field", () => {
    const error: ValidationError = rejection(
      preferencesRecord("INSERT", { newItem: { ...EXAMPLE_ITEM, lastNotifiedSlots: [], active: "yes" } }),
    );
    expect(error.message).toContain(EXAMPLE_USER_ID);
    expect(error.message).toContain("NewImage");
    expect(error.message).toContain("lastNotifiedSlots");
    expect(error.details.some((detail: string) => detail.includes("active"))).toBe(true);
  });

  it("rejects a NewImage that fails Preferences.restore and keeps restore's details", () => {
    const error: ValidationError = rejection(
      preferencesRecord("MODIFY", {
        newItem: { ...EXAMPLE_ITEM, courts: ["highbury-tennis", "highbury-tennis"] },
        oldItem: EXAMPLE_ITEM,
      }),
    );
    expect(error.message).toContain(EXAMPLE_USER_ID);
    expect(error.message).toContain("NewImage");
    expect(error.details.some((detail: string) => detail.includes("repeated"))).toBe(true);
  });

  it("rejects a NewImage whose userId differs from the key and names both", () => {
    const error: ValidationError = rejection(
      preferencesRecord("MODIFY", { newItem: { ...EXAMPLE_ITEM, userId: OTHER_USER_ID }, oldItem: EXAMPLE_ITEM }),
    );
    expect(error.message).toContain(EXAMPLE_USER_ID);
    expect(error.message).toContain(OTHER_USER_ID);
  });

  it.each<[string, unknown]>([
    ["an unknown eventName", "UPDATE"],
    ["no eventName", undefined],
  ])("rejects %s and names the key", (_: string, eventName: unknown) => {
    const record: DynamoDBRecord = {
      ...preferencesRecord("INSERT", { newItem: EXAMPLE_ITEM }),
      eventName: eventName as DynamoDBRecord["eventName"],
    };
    const error: ValidationError = rejection(record);
    expect(error.message).toContain(EXAMPLE_USER_ID);
    expect(error.message).toContain("eventName");
  });
});
