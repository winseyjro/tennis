import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { systemClock } from "../../../src/adapters/clock/systemClock";
import { DynamoPreferencesRepository } from "../../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { SavePreferences } from "../../../src/application/use-cases/SavePreferences";
import { documentClient } from "../../../src/composition/clients";
import { buildSavePreferences } from "../../../src/composition/savePreferences";
import type { Court } from "../../../src/domain/courts/Court";
import { COURTS } from "../../../src/domain/courts/courts";
import type { DayTimeWindowProps } from "../../../src/domain/preferences/DayTimeWindow";
import type { PreferencesInput } from "../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../src/domain/shared/errors";
import { UserId } from "../../../src/domain/shared/UserId";

// Building wires adapters and SDK clients but sends nothing. The execute calls below are for inputs the policy
// rejects, which Preferences.create does before the repository's save, so no case makes a request (R15.1). A spy on
// the shared document client, which every builder's DynamoTable sends through, makes a stray DynamoDB call fail the
// test instead of reaching AWS.

const TABLE_NAME: string = "TennisDev-Stateful-UserPreferences-ABC123";
const USER_ID: UserId = UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23");

function input(courts: readonly string[], windows: readonly DayTimeWindowProps[]): PreferencesInput {
  return { userId: USER_ID, email: "alice@example.com", name: "Alice", courts, windows, active: true };
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected the save to be rejected");
    },
    (error: unknown) => error,
  );
}

describe("R14.1 buildSavePreferences", () => {
  it("builds a SavePreferences from an explicit env, without USER_PREFERENCES_TABLE in process.env", () => {
    expect(process.env["USER_PREFERENCES_TABLE"]).toBeUndefined();
    expect(buildSavePreferences({ USER_PREFERENCES_TABLE: TABLE_NAME })).toBeInstanceOf(SavePreferences);
  });

  // Bracket access reads the private constructor fields without widening the class's public surface.
  it("passes a DynamoPreferencesRepository and systemClock to the use case", () => {
    const useCase: SavePreferences = buildSavePreferences({ USER_PREFERENCES_TABLE: TABLE_NAME });
    expect(useCase["preferences"]).toBeInstanceOf(DynamoPreferencesRepository);
    expect(useCase["clock"]).toBe(systemClock);
  });

  it("throws a ValidationError naming USER_PREFERENCES_TABLE when built from an environment without it", () => {
    expect(process.env["USER_PREFERENCES_TABLE"]).toBeUndefined();
    expect(() => buildSavePreferences()).toThrow(ValidationError);
    expect(() => buildSavePreferences()).toThrow(/USER_PREFERENCES_TABLE/);
  });
});

// The policy is built in composition from config/preferencePolicy.ts and the catalogue (D14), so these cases check
// the values through the built use case rather than by importing the constants.
describe("R7.5 the use case buildSavePreferences returns uses COURTS, maxCourts 10 and maxSubscriptionRows 50", () => {
  let sendSpy: jest.SpyInstance;

  beforeEach(() => {
    const client: DynamoDBDocumentClient = documentClient();
    sendSpy = jest.spyOn(client, "send").mockImplementation(() => {
      throw new Error("no test may call DynamoDB");
    });
  });

  afterEach(() => {
    expect(sendSpy).not.toHaveBeenCalled();
    sendSpy.mockRestore();
  });

  it("rejects 11 courts with the detail `courts: 11 given, at most 10 allowed`, before any DynamoDB request", async () => {
    const catalogueIds: string[] = COURTS.map((court: Court) => court.id.value);
    const extraIds: string[] = Array.from(
      { length: 11 - catalogueIds.length },
      (_: unknown, i: number) => `extra-court-${i + 1}`,
    );
    const useCase: SavePreferences = buildSavePreferences({ USER_PREFERENCES_TABLE: TABLE_NAME });

    const error: unknown = await rejectionOf(
      useCase.execute(input([...catalogueIds, ...extraIds], [{ day: 1, hourStart: 18, hourEnd: 20 }])),
    );

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toContain("courts: 11 given, at most 10 allowed");
  });

  // 3 catalogue courts × 17 hours = 51 rows, one over the cap. The row cap is checked only when nothing else fails,
  // so a single detail also shows that every catalogue court is accepted and 3 courts are within maxCourts.
  it("rejects all three catalogue courts for 17 hours with the row-cap detail, before any DynamoDB request", async () => {
    expect(COURTS).toHaveLength(3);
    const seventeenHours: DayTimeWindowProps[] = [{ day: 1, hourStart: 6, hourEnd: 23 }];
    const useCase: SavePreferences = buildSavePreferences({ USER_PREFERENCES_TABLE: TABLE_NAME });

    const error: unknown = await rejectionOf(
      useCase.execute(input(COURTS.map((court: Court) => court.id.value), seventeenHours)),
    );

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toEqual([
      "courts × hours gives 51 subscription rows, more than the cap of 50",
    ]);
  });
});
