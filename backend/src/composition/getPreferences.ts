import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { DynamoPreferencesRepository } from "../adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { GetPreferences } from "../application/use-cases/GetPreferences";
import { loadEnv, PreferencesApiEnv } from "../config/env";
import { documentClient } from "./clients";

/**
 * The get-preferences function's use case with its production adapter. Without an argument it parses process.env, so
 * a function deployed without USER_PREFERENCES_TABLE fails at cold start naming the variable; tests pass an explicit
 * env.
 */
export function buildGetPreferences(env: PreferencesApiEnv = loadEnv(PreferencesApiEnv)): GetPreferences {
  return new GetPreferences(
    new DynamoPreferencesRepository(new DynamoTable(documentClient(), env.USER_PREFERENCES_TABLE)),
  );
}
