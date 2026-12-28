import { DynamoPreferencesRepository } from "../../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { GetPreferences } from "../../../src/application/use-cases/GetPreferences";
import { buildGetPreferences } from "../../../src/composition/getPreferences";
import { ValidationError } from "../../../src/domain/shared/errors";

// Building wires adapters and SDK clients but sends nothing; no case here calls execute, which would reach DynamoDB
// (R15.1).

const TABLE_NAME: string = "TennisDev-Stateful-UserPreferences-ABC123";

describe("R14.1 buildGetPreferences", () => {
  it("builds a GetPreferences from an explicit env, without USER_PREFERENCES_TABLE in process.env", () => {
    expect(process.env["USER_PREFERENCES_TABLE"]).toBeUndefined();
    expect(buildGetPreferences({ USER_PREFERENCES_TABLE: TABLE_NAME })).toBeInstanceOf(GetPreferences);
  });

  // Bracket access reads the private constructor field without widening the class's public surface.
  it("passes a DynamoPreferencesRepository as the use case's repository", () => {
    const useCase: GetPreferences = buildGetPreferences({ USER_PREFERENCES_TABLE: TABLE_NAME });
    expect(useCase["preferences"]).toBeInstanceOf(DynamoPreferencesRepository);
  });

  // Without an argument it parses process.env at cold start, so a function deployed without its variable fails on
  // its first invocation with the variable's name.
  it("throws a ValidationError naming USER_PREFERENCES_TABLE when built from an environment without it", () => {
    expect(process.env["USER_PREFERENCES_TABLE"]).toBeUndefined();
    expect(() => buildGetPreferences()).toThrow(ValidationError);
    expect(() => buildGetPreferences()).toThrow(/USER_PREFERENCES_TABLE/);
  });
});
