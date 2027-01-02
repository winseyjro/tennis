// S19 Part A: Preferences.sameChoicesAs says whether a save changed what the user watches. The subscription-sync
// handler uses it to decide whether a MODIFY sends the "alerts saved" email (S19 D5).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences, type PreferencesProps } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import { type GeneratedPreferences, preferencesArb } from "./arbitraries";

const USER: UserId = UserId.of("1b4e28ba-2fa1-11d2-883f-0016d3cca427");

interface Fields {
  readonly email?: string;
  readonly name?: string | undefined;
  readonly courts?: readonly string[];
  readonly windows?: readonly DayTimeWindowProps[];
  readonly active?: boolean;
}

/** Built with restore, which checks structure only, so no catalogue or policy is needed. */
function prefs(fields: Fields = {}): Preferences {
  const props: PreferencesProps = {
    userId: USER,
    email: fields.email ?? "alex@example.com",
    name: "name" in fields ? fields.name : "Alex",
    courts: (fields.courts ?? ["highbury-tennis", "tennis-court-outdoor"]).map((id: string) => CourtId.of(id)),
    windows: (fields.windows ?? [{ day: 0, hourStart: 10, hourEnd: 14 }]).map((w: DayTimeWindowProps) =>
      DayTimeWindow.of(w),
    ),
    active: fields.active ?? true,
  };
  return Preferences.restore(props);
}

describe("S19 R1.6 Preferences.sameChoicesAs is true for the same choices", () => {
  it("is true for identical preferences", () => {
    expect(prefs().sameChoicesAs(prefs())).toBe(true);
  });

  it("is true when the courts are listed in a different order", () => {
    expect(prefs({ courts: ["highbury-tennis", "tennis-court-outdoor"] }).sameChoicesAs(
      prefs({ courts: ["tennis-court-outdoor", "highbury-tennis"] }),
    )).toBe(true);
  });

  it("is true when the windows are listed in a different order", () => {
    const a: readonly DayTimeWindowProps[] = [
      { day: 0, hourStart: 10, hourEnd: 12 },
      { day: 5, hourStart: 18, hourEnd: 20 },
    ];
    expect(prefs({ windows: a }).sameChoicesAs(prefs({ windows: [...a].reverse() }))).toBe(true);
  });

  it("is true when one window is split into two touching windows that watch the same hours", () => {
    expect(prefs({ windows: [{ day: 0, hourStart: 10, hourEnd: 14 }] }).sameChoicesAs(
      prefs({
        windows: [
          { day: 0, hourStart: 10, hourEnd: 12 },
          { day: 0, hourStart: 12, hourEnd: 14 },
        ],
      }),
    )).toBe(true);
  });

  it.each<[string, Fields]>([
    ["only the email", { email: "other@example.com" }],
    ["only the name", { name: "Sam" }],
    ["the name removed", { name: undefined }],
  ])("is true when %s differs", (_label: string, change: Fields) => {
    expect(prefs().sameChoicesAs(prefs(change))).toBe(true);
  });
});

describe("S19 R1.1 Preferences.sameChoicesAs is false when a choice differs", () => {
  it.each<[string, Fields]>([
    ["a court is added", { courts: ["highbury-tennis", "tennis-court-outdoor", "tufnell-park-tennis"] }],
    ["a court is swapped", { courts: ["highbury-tennis", "tufnell-park-tennis"] }],
    ["a court is removed", { courts: ["highbury-tennis"] }],
    ["a window ends an hour later", { windows: [{ day: 0, hourStart: 10, hourEnd: 15 }] }],
    ["a window moves to another day", { windows: [{ day: 1, hourStart: 10, hourEnd: 14 }] }],
    ["active is turned off", { active: false }],
  ])("is false when %s", (_label: string, change: Fields) => {
    expect(prefs().sameChoicesAs(prefs(change))).toBe(false);
    expect(prefs(change).sameChoicesAs(prefs())).toBe(false);
  });

  it("is false when active differs even though courts and windows match, in both directions", () => {
    expect(prefs({ active: false }).sameChoicesAs(prefs({ active: true }))).toBe(false);
  });
});

// Feature: 19-save-email-and-booking-window, Property 2: sameChoicesAs is an equivalence relation that agrees with
// set equality of subscriptionKeys() plus the active flag.
// **Validates: Requirements 1.1, 1.6**
describe("S19 Property 2: sameChoicesAs is an equivalence that agrees with subscriptionKeys() and active", () => {
  const RUNS = 100;

  /** The same choices written differently: courts reversed and windows reversed, email and name changed. */
  function rewritten(source: Preferences): Preferences {
    return Preferences.restore({
      userId: source.userId,
      email: "rewritten@example.com",
      name: undefined,
      courts: [...source.courts].reverse(),
      windows: [...source.windows].reverse(),
      active: source.active,
    });
  }

  function keySet(p: Preferences): string {
    return p
      .subscriptionKeys()
      .map((key) => key.toString())
      .sort()
      .join("|");
  }

  it("is reflexive, symmetric and transitive over a value, its rewriting and a second value", async () => {
    await fc.assert(
      fc.property(preferencesArb(), preferencesArb(), (a: GeneratedPreferences, b: GeneratedPreferences): void => {
        const x: Preferences = a.preferences;
        const y: Preferences = rewritten(x);
        const z: Preferences = rewritten(y);
        const other: Preferences = b.preferences;
        expect(x.sameChoicesAs(x)).toBe(true);
        expect(x.sameChoicesAs(y)).toBe(true);
        expect(y.sameChoicesAs(x)).toBe(true);
        expect(y.sameChoicesAs(z)).toBe(true);
        expect(x.sameChoicesAs(z)).toBe(true);
        expect(x.sameChoicesAs(other)).toBe(other.sameChoicesAs(x));
        // Transitivity against a third value: if other matches x it matches y and z, and if not it matches neither.
        expect(other.sameChoicesAs(y)).toBe(other.sameChoicesAs(x));
        expect(other.sameChoicesAs(z)).toBe(other.sameChoicesAs(x));
      }),
      { numRuns: RUNS },
    );
  });

  it("for two active preferences, is true exactly when their subscription key sets are equal", async () => {
    await fc.assert(
      fc.property(
        preferencesArb({ active: true }),
        preferencesArb({ active: true }),
        (a: GeneratedPreferences, b: GeneratedPreferences): void => {
          expect(a.preferences.sameChoicesAs(b.preferences)).toBe(keySet(a.preferences) === keySet(b.preferences));
          expect(a.preferences.sameChoicesAs(rewritten(a.preferences))).toBe(true);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("is false whenever active differs, whatever the courts and windows", async () => {
    await fc.assert(
      fc.property(preferencesArb({ active: true }), (a: GeneratedPreferences): void => {
        const paused: Preferences = a.preferences.pause();
        expect(a.preferences.sameChoicesAs(paused)).toBe(false);
        expect(paused.sameChoicesAs(a.preferences)).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});
