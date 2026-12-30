// Feature: 04-persistence-adapters, Property 4: Preferences stream records decode to what was stored
// **Validates: Requirements 14.1, 14.2**
//
// decodePreferencesChange.test.ts pins the hand-written fixtures and each rejection. This test covers any valid
// Preferences: records are built the way DynamoDB Streams would deliver an AP-10 save (marshall over toItem), so
// INSERT and MODIFY must decode to the same user and preferences, and a REMOVE for the same key must decode to that
// user with current null whatever images it carries.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import type { AttributeValue, DynamoDBRecord } from "aws-lambda";

import {
  decodePreferencesChange,
  type PreferencesChange,
} from "../../../../../src/adapters/dynamodb/streams/decodePreferencesChange";
import type { UserPreferencesItem } from "../../../../../src/adapters/dynamodb/user-preferences/UserPreferencesItem";
import { toItem } from "../../../../../src/adapters/dynamodb/user-preferences/userPreferencesMapper";
import { Preferences } from "../../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { instantArb } from "../../../domain/arbitraries";
import { type GeneratedPreferences, preferencesArb } from "../../../domain/preferences/arbitraries";
import { viewOf } from "../user-preferences/exampleItem";
import { toImage } from "./streamFixtures";

const RUNS = 100;

/** A save as AP-10 makes it: the preferences and the instant that becomes updatedAt (and createdAt on first save). */
interface Save {
  readonly generated: GeneratedPreferences;
  readonly at: Date;
}

const saveArb: fc.Arbitrary<Save> = fc.record({ generated: preferencesArb(), at: instantArb });

/**
 * An INSERT (no OldImage) or a MODIFY whose OldImage is an earlier save of the same user. The OldImage is another
 * generated Preferences re-keyed to the user, so a decoder that read the wrong image would return different values.
 */
interface Change {
  readonly after: Save;
  readonly before: Save | undefined;
}

const changeArb: fc.Arbitrary<Change> = fc.record({ after: saveArb, before: fc.option(saveArb, { nil: undefined }) });

// A REMOVE may carry the user's last item, an item the schema rejects, another user's item, or nothing. The decoder
// reads none of them (R14.2), so none may change the result.
type RemoveImage =
  | { readonly kind: "none" }
  | { readonly kind: "valid" | "invalid" | "otherUser"; readonly save: Save };

const removeImageArb: fc.Arbitrary<RemoveImage> = fc.oneof(
  fc.constant<RemoveImage>({ kind: "none" }),
  fc.constantFrom("valid", "invalid", "otherUser").chain((kind: "valid" | "invalid" | "otherUser") =>
    saveArb.map((save: Save): RemoveImage => ({ kind, save })),
  ),
);

interface Remove {
  readonly stored: Save;
  readonly oldImage: RemoveImage;
  readonly newImage: RemoveImage;
}

const removeArb: fc.Arbitrary<Remove> = fc.record({
  stored: saveArb,
  oldImage: removeImageArb,
  newImage: removeImageArb,
});

describe("Property 4 / R14.1 / R14.2 preferences stream records decode to what was stored", () => {
  it("INSERT and MODIFY records built from toItem decode to the key's user and the stored preferences", async () => {
    await fc.assert(
      fc.property(changeArb, ({ after, before }: Change): void => {
        const preferences: Preferences = after.generated.preferences;
        const userId: string = preferences.userId.value;
        const record: DynamoDBRecord = buildRecord(before === undefined ? "INSERT" : "MODIFY", userId, {
          newImage: imageOf(after),
          oldImage: before === undefined ? undefined : imageOf(before, userId),
        });

        const change: PreferencesChange = decodePreferencesChange(record);

        expect(change.userId).toBeInstanceOf(UserId);
        expect(change.userId.value).toBe(userId);
        expect(change.current).toBeInstanceOf(Preferences);
        expect(viewOf(change.current as Preferences)).toStrictEqual(viewOf(preferences));
      }),
      { numRuns: RUNS },
    );
  });

  it("REMOVE records with the same keys decode to the key's user and current null, whatever images they carry", async () => {
    await fc.assert(
      fc.property(removeArb, ({ stored, oldImage, newImage }: Remove): void => {
        const userId: string = stored.generated.preferences.userId.value;
        const record: DynamoDBRecord = buildRecord("REMOVE", userId, {
          oldImage: removeImage(oldImage, userId),
          newImage: removeImage(newImage, userId),
        });

        const change: PreferencesChange = decodePreferencesChange(record);

        expect(change.userId).toBeInstanceOf(UserId);
        expect(change.userId.value).toBe(userId);
        expect(change.current).toBeNull();
      }),
      { numRuns: RUNS },
    );
  });
});

/** The NEW_AND_OLD_IMAGES image DynamoDB Streams delivers for an AP-10 save, optionally re-keyed to `userId`. */
function imageOf(save: Save, userId?: string): Record<string, AttributeValue> {
  const item: UserPreferencesItem = toItem(save.generated.preferences, save.at);
  return toImage(userId === undefined ? item : { ...item, userId });
}

function removeImage(image: RemoveImage, userId: string): Record<string, AttributeValue> | undefined {
  switch (image.kind) {
    case "none":
      return undefined;
    case "valid":
      return imageOf(image.save, userId);
    case "invalid":
      // A legacy attribute and a non-boolean active, both of which UserPreferencesItem rejects.
      return toImage({
        ...toItem(image.save.generated.preferences, image.save.at),
        userId,
        lastNotifiedSlots: [],
        active: "yes",
      });
    case "otherUser":
      // The generated user, which differs from the key's except with negligible probability; never read either way.
      return imageOf(image.save);
  }
}

/** A UserPreferences record keyed by `userId`, as the real stream would carry it. */
function buildRecord(
  eventName: "INSERT" | "MODIFY" | "REMOVE",
  userId: string,
  images: { readonly newImage?: Record<string, AttributeValue>; readonly oldImage?: Record<string, AttributeValue> },
): DynamoDBRecord {
  return {
    eventID: "property-test",
    eventName,
    eventVersion: "1.1",
    eventSource: "aws:dynamodb",
    awsRegion: "eu-west-2",
    dynamodb: {
      Keys: toImage({ userId }),
      ...(images.newImage === undefined ? {} : { NewImage: images.newImage }),
      ...(images.oldImage === undefined ? {} : { OldImage: images.oldImage }),
      SequenceNumber: "1",
      SizeBytes: 1,
      StreamViewType: "NEW_AND_OLD_IMAGES",
    },
    eventSourceARN: "arn:aws:dynamodb:eu-west-2:123456789012:table/UserPreferences/stream/2026-12-01T00:00:00.000",
  };
}
