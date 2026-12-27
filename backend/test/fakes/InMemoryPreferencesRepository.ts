import type { PreferencesRepository } from "../../src/application/ports/PreferencesRepository";
import type { Preferences } from "../../src/domain/preferences/Preferences";
import type { UserId } from "../../src/domain/shared/UserId";

export interface SavedPreferences {
  readonly preferences: Preferences;
  readonly at: Date;
}

export interface InMemoryPreferencesRepositoryOptions {
  /** Shared with other fakes, so a test can check the order of calls across them. */
  readonly journal?: string[];
  /** Preferences stored before the test starts. Not recorded in `saves` or the journal. */
  readonly initial?: readonly Preferences[];
}

/**
 * A PreferencesRepository held in a map keyed by user ID, like the table's `userId` key. It must pass the same
 * contract suite as S04's DynamoDB repository (D21). Preferences are immutable, so the stored instance is returned
 * as is rather than copied.
 */
export class InMemoryPreferencesRepository implements PreferencesRepository {
  /** Every save call, in call order, with the caller's instances. */
  readonly saves: SavedPreferences[] = [];
  private readonly journal: string[];
  private readonly stored: Map<string, Preferences> = new Map<string, Preferences>();

  constructor(options: InMemoryPreferencesRepositoryOptions = {}) {
    this.journal = options.journal ?? [];
    for (const preferences of options.initial ?? []) {
      this.stored.set(preferences.userId.value, preferences);
    }
  }

  // Not `async`, so each journal entry is pushed at call time and parallel calls are journalled in call order.
  get(userId: UserId): Promise<Preferences | null> {
    this.journal.push(`get preferences ${userId.value}`);
    return Promise.resolve(this.stored.get(userId.value) ?? null);
  }

  save(preferences: Preferences, at: Date): Promise<void> {
    this.journal.push(`save preferences ${preferences.userId.value}`);
    this.saves.push({ preferences, at });
    // Replaces the whole item, as PutItem does (AP-10): nothing from an earlier save survives.
    this.stored.set(preferences.userId.value, preferences);
    return Promise.resolve();
  }
}
