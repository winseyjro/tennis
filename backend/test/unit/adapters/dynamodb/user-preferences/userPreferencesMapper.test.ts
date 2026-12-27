import { UserPreferencesItem } from "../../../../../src/adapters/dynamodb/user-preferences/UserPreferencesItem";
import { toDomain, toItem } from "../../../../../src/adapters/dynamodb/user-preferences/userPreferencesMapper";
import { Preferences } from "../../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import {
  EXAMPLE_ITEM,
  EXAMPLE_USER_ID,
  EXAMPLE_WRITE_TIME,
  examplePreferences,
  exampleWithout,
  viewOf,
} from "./exampleItem";

// The key as itemErrors.ts names it in every message (rule 3), so a bad item can be found in the table.
const NAMED_KEY: string = `userId="${EXAMPLE_USER_ID}"`;

/** The ValidationError that `toDomain(item)` throws; fails the test if it throws anything else or nothing. */
function rejection(item: unknown): ValidationError {
  try {
    toDomain(item);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error("toDomain accepted the item");
}

describe("R7.2 / AP-10 toItem writes the DATA_MODEL.md §3.1 attributes", () => {
  it("gives exactly the §3.1 example for the same preferences and write time", () => {
    // toStrictEqual: no extra attributes and none set to undefined.
    expect(toItem(examplePreferences(), EXAMPLE_WRITE_TIME)).toStrictEqual(EXAMPLE_ITEM);
  });

  it("omits name entirely when the preferences have none", () => {
    const item: UserPreferencesItem = toItem(examplePreferences({ name: undefined }), EXAMPLE_WRITE_TIME);
    expect(item).toStrictEqual(exampleWithout("name"));
    expect("name" in item).toBe(false);
  });

  it("keeps courts in the preferences' order, not sorted", () => {
    const courts: readonly string[] = ["tufnell-park-tennis", "highbury-tennis", "clissold-park-tennis"];
    expect(toItem(examplePreferences({ courts }), EXAMPLE_WRITE_TIME).courts).toEqual(courts);
  });

  it("writes windows in the preferences' order (sorted by day, then hourStart) as plain maps", () => {
    const preferences: Preferences = examplePreferences({
      windows: [
        { day: 6, hourStart: 18, hourEnd: 21 },
        { day: 0, hourStart: 0, hourEnd: 24 },
        { day: 6, hourStart: 7, hourEnd: 9 },
      ],
    });
    expect(toItem(preferences, EXAMPLE_WRITE_TIME).dayTimeWindows).toStrictEqual([
      { day: 0, hourStart: 0, hourEnd: 24 },
      { day: 6, hourStart: 7, hourEnd: 9 },
      { day: 6, hourStart: 18, hourEnd: 21 },
    ]);
  });

  it("writes a paused user with active false", () => {
    expect(toItem(examplePreferences({ active: false }), EXAMPLE_WRITE_TIME).active).toBe(false);
  });

  it("writes createdAt and updatedAt as `at` in ISO 8601 UTC, whatever the London offset", () => {
    const item: UserPreferencesItem = toItem(examplePreferences(), new Date("2026-07-01T09:00:00+01:00"));
    expect(item.createdAt).toBe("2026-07-01T08:00:00.000Z");
    expect(item.updatedAt).toBe("2026-07-01T08:00:00.000Z");
  });

  it("gives an item that passes UserPreferencesItem, with and without a name", () => {
    expect(UserPreferencesItem.safeParse(toItem(examplePreferences(), EXAMPLE_WRITE_TIME)).success).toBe(true);
    expect(
      UserPreferencesItem.safeParse(toItem(examplePreferences({ name: undefined }), EXAMPLE_WRITE_TIME)).success,
    ).toBe(true);
  });
});

describe("R7.3 / AP-05, AP-09 toDomain reads a stored item back", () => {
  it("reads the §3.1 example as the preferences it was written from", () => {
    const read: Preferences = toDomain(EXAMPLE_ITEM);
    expect(read).toBeInstanceOf(Preferences);
    expect(viewOf(read)).toEqual(viewOf(examplePreferences()));
  });

  it("reads an item without name as name undefined", () => {
    expect(toDomain(exampleWithout("name")).name).toBeUndefined();
  });

  it("accepts a court ID outside the catalogue (Preferences.restore, S03 D6)", () => {
    expect(viewOf(toDomain({ ...EXAMPLE_ITEM, courts: ["closed-court"] })).courts).toEqual(["closed-court"]);
  });

  it("reads a paused user", () => {
    expect(toDomain({ ...EXAMPLE_ITEM, active: false }).active).toBe(false);
  });
});

describe("R7.5 the §3.1 example maps both ways", () => {
  it("maps the example to Preferences and back to the same item, given its createdAt as `at`", () => {
    const at: Date = new Date(EXAMPLE_ITEM["createdAt"] as string);
    expect(toItem(toDomain(EXAMPLE_ITEM), at)).toStrictEqual(EXAMPLE_ITEM);
  });

  it("maps toItem's output back to equal preferences", () => {
    const preferences: Preferences = examplePreferences({
      name: undefined,
      courts: ["tufnell-park-tennis", "closed-court"],
      windows: [
        { day: 3, hourStart: 12, hourEnd: 14 },
        { day: 1, hourStart: 7, hourEnd: 9 },
      ],
      active: false,
    });
    expect(viewOf(toDomain(toItem(preferences, EXAMPLE_WRITE_TIME)))).toEqual(viewOf(preferences));
  });
});

describe("R7.4 toDomain rejects an invalid item with a ValidationError naming userId and the fields", () => {
  it("names the key and the attribute for an unknown attribute", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, lastNotifiedSlots: [] });
    expect(error.message).toContain(NAMED_KEY);
    expect(error.message).toContain("lastNotifiedSlots");
  });

  it("names every failing schema field, not just the first", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, active: "yes", updatedAt: "yesterday" });
    expect(error.message).toContain(NAMED_KEY);
    expect(error.details.some((detail: string) => detail.includes("active"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("updatedAt"))).toBe(true);
  });

  it("names a missing attribute", () => {
    expect(rejection(exampleWithout("email")).message).toContain("email");
  });

  it("names the bad userId itself", () => {
    expect(rejection({ ...EXAMPLE_ITEM, userId: "alice" }).message).toContain('userId="alice"');
  });

  it("names userId and courts for a malformed court ID", () => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, courts: ["Highbury Tennis"] });
    expect(error.message).toContain(NAMED_KEY);
    expect(error.message).toContain("courts");
  });

  it("names userId for a window DayTimeWindow.of rejects (day 7, hourEnd 25)", () => {
    const error: ValidationError = rejection({
      ...EXAMPLE_ITEM,
      dayTimeWindows: [{ day: 7, hourStart: 10, hourEnd: 25 }],
    });
    expect(error.message).toContain(NAMED_KEY);
    expect(error.details.some((detail: string) => detail.includes("day"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("hourEnd"))).toBe(true);
  });

  // Preferences.restore's structural rules: each failure is reported with the item's key, and with every detail
  // restore gave, so one read shows everything wrong with the item.
  it.each([
    ["no courts", { courts: [] }, /courts/],
    ["a repeated court", { courts: ["highbury-tennis", "highbury-tennis"] }, /repeated/],
    ["no windows", { dayTimeWindows: [] }, /windows/],
    [
      "overlapping windows",
      {
        dayTimeWindows: [
          { day: 0, hourStart: 10, hourEnd: 14 },
          { day: 0, hourStart: 13, hourEnd: 15 },
        ],
      },
      /overlap/,
    ],
    ["a blank name", { name: "   " }, /name/],
    ["an email without @", { email: "alice.example.com" }, /email/],
  ])("names userId and the problem for %s", (_: string, overrides: Record<string, unknown>, problem: RegExp) => {
    const error: ValidationError = rejection({ ...EXAMPLE_ITEM, ...overrides });
    expect(error.message).toContain(NAMED_KEY);
    expect(error.details.some((detail: string) => problem.test(detail))).toBe(true);
  });

  it("reports every restore problem at once", () => {
    const error: ValidationError = rejection({
      ...EXAMPLE_ITEM,
      courts: ["highbury-tennis", "highbury-tennis"],
      email: "not-an-email",
    });
    expect(error.details.some((detail: string) => detail.includes("repeated"))).toBe(true);
    expect(error.details.some((detail: string) => detail.includes("email"))).toBe(true);
  });

  it.each([
    ["null", null],
    ["a string", "not an item"],
    ["an empty object", {}],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(rejection(value)).toBeInstanceOf(ValidationError);
  });
});
