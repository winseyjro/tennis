// Feature: 04-persistence-adapters, Property 1: Items round trip through their mappers
// **Validates: Requirements 7.2, 7.3**
//
// The preferences part of Property 1. userPreferencesMapper.test.ts pins the DATA_MODEL.md §3.1 example and named
// edge cases; this test covers any valid Preferences (built through create or restore, so off-catalogue courts, an
// absent name and shuffled window input all come up) and any write instant. The expected item comes from the
// literals preferencesArb built the Preferences from, not from reading the Preferences back, so a mapper that
// copied a wrong field would not agree with its own oracle.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { UserPreferencesItem } from "../../../../../src/adapters/dynamodb/user-preferences/UserPreferencesItem";
import { toDomain, toItem } from "../../../../../src/adapters/dynamodb/user-preferences/userPreferencesMapper";
import { Preferences } from "../../../../../src/domain/preferences/Preferences";
import { instantArb } from "../../../domain/arbitraries";
import {
  type GeneratedPreferences,
  preferencesArb,
  type WindowLiteral,
} from "../../../domain/preferences/arbitraries";
import { type PreferencesView, viewOf } from "./exampleItem";

const RUNS = 100;

describe("Property 1 / R7.2 / R7.3 preferences item round trip", () => {
  it("toItem writes the §3.1 attributes from the preferences' literals, and the item passes the schema", async () => {
    await fc.assert(
      fc.property(preferencesArb(), instantArb, (generated: GeneratedPreferences, at: Date): void => {
        const item: UserPreferencesItem = toItem(generated.preferences, at);
        const timestamp: string = at.toISOString();
        // toStrictEqual: exactly these attributes, with name absent (not undefined) when there is none (R7.2).
        expect(item).toStrictEqual({
          userId: generated.preferences.userId.value,
          email: generated.email,
          ...(generated.name !== undefined && { name: generated.name }),
          courts: [...generated.courts],
          dayTimeWindows: sortedWindows(generated.windows),
          active: generated.active,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        // parse output equal to the input: the schema accepts the item without changing or stripping anything.
        expect(UserPreferencesItem.parse(item)).toStrictEqual(item);
      }),
      { numRuns: RUNS },
    );
  });

  it("toDomain(toItem(p, at)) equals p, and writing it back at createdAt gives the same item", async () => {
    await fc.assert(
      fc.property(preferencesArb(), instantArb, (generated: GeneratedPreferences, at: Date): void => {
        const item: UserPreferencesItem = toItem(generated.preferences, at);
        const back: Preferences = toDomain(item);
        expect(back).toBeInstanceOf(Preferences);
        expect(viewOf(back)).toStrictEqual(expectedView(generated));
        expect(viewOf(back)).toStrictEqual(viewOf(generated.preferences));
        // R7.5's round trip in the other direction, for any item a save writes, not only the §3.1 example.
        expect(toItem(back, new Date(item.createdAt))).toStrictEqual(item);
      }),
      { numRuns: RUNS },
    );
  });
});

/** Windows in Preferences order (day, then hourStart), as fresh plain literals. Windows never overlap. */
function sortedWindows(windows: readonly WindowLiteral[]): WindowLiteral[] {
  return windows
    .map((w: WindowLiteral): WindowLiteral => ({ day: w.day, hourStart: w.hourStart, hourEnd: w.hourEnd }))
    .sort((a: WindowLiteral, b: WindowLiteral) => a.day - b.day || a.hourStart - b.hourStart);
}

function expectedView(generated: GeneratedPreferences): PreferencesView {
  return {
    userId: generated.preferences.userId.value,
    email: generated.email,
    name: generated.name,
    courts: [...generated.courts],
    windows: sortedWindows(generated.windows),
    active: generated.active,
  };
}
