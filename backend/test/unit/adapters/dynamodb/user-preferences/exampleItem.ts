// The DATA_MODEL.md §3.1 example item, shared by the UserPreferences schema, mapper, repository and integration
// tests. EXAMPLE_PREFERENCES is the same user's preferences built through Preferences.restore, not through the
// mapper, so the mapper tests compare against an independent value. Not a test file itself.
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../../src/domain/shared/UserId";

export const EXAMPLE_USER_ID: string = "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23";

/** The write time behind the example's createdAt and updatedAt (both written by the first save). */
export const EXAMPLE_WRITE_TIME: Date = new Date("2026-12-24T10:00:00.000Z");

export const EXAMPLE_ITEM: Readonly<Record<string, unknown>> = {
  userId: EXAMPLE_USER_ID,
  email: "alice@example.com",
  name: "Alice",
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 0, hourStart: 10, hourEnd: 14 },
    { day: 6, hourStart: 10, hourEnd: 14 },
  ],
  active: true,
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
};

/** The example item with one attribute removed. */
export function exampleWithout(attribute: string): Record<string, unknown> {
  const item: Record<string, unknown> = { ...EXAMPLE_ITEM };
  delete item[attribute];
  return item;
}

export interface ExamplePreferencesFields {
  readonly userId?: string;
  readonly email?: string;
  readonly name?: string | undefined;
  readonly courts?: readonly string[];
  readonly windows?: readonly DayTimeWindowProps[];
  readonly active?: boolean;
}

/** The example's preferences, with any field replaced. `name: undefined` gives preferences without a name. */
export function examplePreferences(fields: ExamplePreferencesFields = {}): Preferences {
  return Preferences.restore({
    userId: UserId.of(fields.userId ?? EXAMPLE_USER_ID),
    email: fields.email ?? "alice@example.com",
    name: "name" in fields ? fields.name : "Alice",
    courts: (fields.courts ?? ["highbury-tennis", "tufnell-park-tennis"]).map((id: string) => CourtId.of(id)),
    windows: (
      fields.windows ?? [
        { day: 0, hourStart: 10, hourEnd: 14 },
        { day: 6, hourStart: 10, hourEnd: 14 },
      ]
    ).map((w: DayTimeWindowProps) => DayTimeWindow.of(w)),
    active: fields.active ?? true,
  });
}

/** The fields a caller can observe on Preferences, as plain values for readable diffs. */
export interface PreferencesView {
  readonly userId: string;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly string[];
  readonly windows: readonly DayTimeWindowProps[];
  readonly active: boolean;
}

export function viewOf(preferences: Preferences): PreferencesView {
  return {
    userId: preferences.userId.value,
    email: preferences.email,
    name: preferences.name,
    courts: preferences.courts.map((courtId: CourtId) => courtId.value),
    windows: preferences.windows.map((w: DayTimeWindow) => ({ day: w.day, hourStart: w.hourStart, hourEnd: w.hourEnd })),
    active: preferences.active,
  };
}
