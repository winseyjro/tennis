import { systemClock } from "../adapters/clock/systemClock";
import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import { DynamoPreferencesRepository } from "../adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { SavePreferences } from "../application/use-cases/SavePreferences";
import { loadEnv, PreferencesApiEnv } from "../config/env";
import { MAX_COURTS, MAX_SUBSCRIPTION_ROWS } from "../config/preferencePolicy";
import { CourtCatalogue } from "../domain/courts/CourtCatalogue";
import { COURTS } from "../domain/courts/courts";
import type { PreferencePolicy } from "../domain/preferences/Preferences";
import { documentClient } from "./clients";

/**
 * Built here rather than in config/ so config/ holds only values and imports nothing from the domain (D14), as
 * courtLimit.ts does. The catalogue is the same COURTS list the poller checks, so a saved court is always one that
 * gets polled.
 */
function preferencePolicy(): PreferencePolicy {
  return {
    catalogue: new CourtCatalogue(COURTS),
    maxCourts: MAX_COURTS,
    maxSubscriptionRows: MAX_SUBSCRIPTION_ROWS,
  };
}

/**
 * The put-preferences function's use case with its production adapters. Without an argument it parses process.env,
 * so a function deployed without USER_PREFERENCES_TABLE fails at cold start naming the variable; tests pass an
 * explicit env.
 */
export function buildSavePreferences(env: PreferencesApiEnv = loadEnv(PreferencesApiEnv)): SavePreferences {
  return new SavePreferences(
    new DynamoPreferencesRepository(new DynamoTable(documentClient(), env.USER_PREFERENCES_TABLE)),
    preferencePolicy(),
    systemClock,
  );
}
