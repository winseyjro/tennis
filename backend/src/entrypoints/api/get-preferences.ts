// TennisFunction entry for GET /me/preferences: wiring only (R14.2). Composition runs once per cold start, at import,
// and parses USER_PREFERENCES_TABLE then, so a missing variable fails the first invocation with its name.
import { buildGetPreferences } from "../../composition/getPreferences";
import { logger } from "../shared/observability";
import { type ApiHandler, createGetPreferencesHandler } from "./createGetPreferencesHandler";

export const handler: ApiHandler = createGetPreferencesHandler({
  getPreferences: buildGetPreferences(),
  logger,
});
