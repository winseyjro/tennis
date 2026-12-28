import type { Preferences } from "../../domain/preferences/Preferences";
import { NotFoundError } from "../../domain/shared/errors";
import type { UserId } from "../../domain/shared/UserId";
import type { PreferencesRepository } from "../ports/PreferencesRepository";

/** The preferences API's read (AP-09). S07 wires it to GET /me/preferences. */
export class GetPreferences {
  constructor(private readonly preferences: PreferencesRepository) {}

  /**
   * The stored preferences as they are, paused ones included, because the API shows them to the user. Never saved is
   * a NotFoundError rather than null, so S07 can map it to 404 without a branch of its own (D19).
   */
  async execute(userId: UserId): Promise<Preferences> {
    const stored: Preferences | null = await this.preferences.get(userId);
    if (stored === null) {
      throw new NotFoundError(`No preferences saved for user ${userId.value}`);
    }
    return stored;
  }
}
