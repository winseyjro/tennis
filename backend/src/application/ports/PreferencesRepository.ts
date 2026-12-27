import type { Preferences } from "../../domain/preferences/Preferences";
import type { UserId } from "../../domain/shared/UserId";

/** Stored user preferences (the UserPreferences table). */
export interface PreferencesRepository {
  /** AP-05, AP-09: null when the user has never saved. */
  get(userId: UserId): Promise<Preferences | null>;
  /**
   * AP-10: create or replace. `at` becomes updatedAt, and createdAt on the first save. The caller passes the time
   * because repositories never read a clock (D12, S02 D6).
   */
  save(preferences: Preferences, at: Date): Promise<void>;
}
