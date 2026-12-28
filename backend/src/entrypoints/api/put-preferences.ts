// TennisFunction entry for PUT /me/preferences: wiring only (R14.2). Composition runs once per cold start, at import,
// and parses USER_PREFERENCES_TABLE then, so a missing variable fails the first invocation with its name.
import { buildSavePreferences } from "../../composition/savePreferences";
import { logger } from "../shared/observability";
import { type ApiHandler, createPutPreferencesHandler } from "./createPutPreferencesHandler";

export const handler: ApiHandler = createPutPreferencesHandler({
  savePreferences: buildSavePreferences(),
  logger,
});
