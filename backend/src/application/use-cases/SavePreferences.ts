import {
  Preferences,
  type PreferencePolicy,
  type PreferencesInput,
} from "../../domain/preferences/Preferences";
import type { Clock } from "../ports/Clock";
import type { PreferencesRepository } from "../ports/PreferencesRepository";

/** The preferences API's write (AP-10). S07 wires it to PUT /me/preferences and supplies the policy from config (D10). */
export class SavePreferences {
  constructor(
    private readonly preferences: PreferencesRepository,
    private readonly policy: PreferencePolicy,
    private readonly clock: Clock,
  ) {}

  /**
   * Validates with Preferences.create before any write, so invalid input saves nothing and the caller gets create's
   * ValidationError, every problem listed, unchanged (D19). The time comes from the clock port because repositories
   * never read one (D12). Returns the saved instance so the API can echo it.
   */
  async execute(input: PreferencesInput): Promise<Preferences> {
    const preferences: Preferences = Preferences.create(input, this.policy);
    await this.preferences.save(preferences, this.clock.now());
    return preferences;
  }
}
