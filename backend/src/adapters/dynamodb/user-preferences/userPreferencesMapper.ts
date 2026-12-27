import { CourtId } from "../../../domain/courts/CourtId";
import { DayTimeWindow } from "../../../domain/preferences/DayTimeWindow";
import { Preferences } from "../../../domain/preferences/Preferences";
import { ValidationError } from "../../../domain/shared/errors";
import { UserId } from "../../../domain/shared/UserId";
import { invalidItem, parseItem } from "../itemErrors";
import { UserPreferencesItem } from "./UserPreferencesItem";
import { primaryKey } from "./userPreferencesKeys";

const TABLE: string = "UserPreferences";

// The item key attribute, named in every error so a bad item can be found in the table.
const KEY_NAMES: readonly string[] = ["userId"];

/**
 * The stored item for `preferences`, written at `at` (AP-10). createdAt is `at` too; the update keeps the first
 * save's value with if_not_exists, so this item is exactly what a first save stores.
 */
export function toItem(preferences: Preferences, at: Date): UserPreferencesItem {
  const timestamp: string = at.toISOString();
  return {
    ...primaryKey(preferences.userId),
    email: preferences.email,
    // Omitted, not undefined, so the item matches what DynamoDB stores and the update builder can REMOVE it.
    ...(preferences.name !== undefined && { name: preferences.name }),
    courts: preferences.courts.map((courtId: CourtId) => courtId.value),
    dayTimeWindows: preferences.windows.map((window: DayTimeWindow) => ({
      day: window.day,
      hourStart: window.hourStart,
      hourEnd: window.hourEnd,
    })),
    active: preferences.active,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/**
 * The preferences a stored item describes. Parses with UserPreferencesItem first (rule 3), then rebuilds through
 * the domain factories with Preferences.restore, which skips catalogue and cap checks so an off-catalogue court
 * stays readable (S03 D6). Every failure is one ValidationError naming userId and every failing field.
 */
export function toDomain(item: unknown): Preferences {
  const parsed: UserPreferencesItem = parseItem(UserPreferencesItem, item, TABLE, KEY_NAMES);

  // Courts and windows are rebuilt one by one, collecting every problem, so one read reports all of them.
  const details: string[] = [];
  const courts: CourtId[] = [];
  parsed.courts.forEach((raw: string, index: number) => {
    const courtId: CourtId | undefined = collect(details, `courts[${index}]`, () => CourtId.of(raw));
    if (courtId !== undefined) courts.push(courtId);
  });
  const windows: DayTimeWindow[] = [];
  parsed.dayTimeWindows.forEach((props: UserPreferencesItem["dayTimeWindows"][number], index: number) => {
    const window: DayTimeWindow | undefined = collect(details, `dayTimeWindows[${index}]`, () =>
      DayTimeWindow.of(props),
    );
    if (window !== undefined) windows.push(window);
  });
  if (details.length > 0) {
    throw invalidItem(TABLE, item, KEY_NAMES, details);
  }

  try {
    return Preferences.restore({
      userId: UserId.of(parsed.userId),
      email: parsed.email,
      name: parsed.name,
      courts,
      windows,
      active: parsed.active,
    });
  } catch (error: unknown) {
    if (error instanceof ValidationError) throw invalidItem(TABLE, item, KEY_NAMES, error.details);
    throw error;
  }
}

/**
 * `build()`, or undefined after adding its ValidationError to `details` as `<path>: <detail>`. An error without
 * details (CourtId.of gives none) is reported by its message.
 */
function collect<T>(details: string[], path: string, build: () => T): T | undefined {
  try {
    return build();
  } catch (error: unknown) {
    if (!(error instanceof ValidationError)) throw error;
    const problems: readonly string[] = error.details.length > 0 ? error.details : [error.message];
    details.push(...problems.map((problem: string) => `${path}: ${problem}`));
    return undefined;
  }
}
