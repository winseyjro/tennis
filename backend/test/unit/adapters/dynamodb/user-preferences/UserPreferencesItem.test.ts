import {
  USER_PREFERENCES_UPDATE_ATTRIBUTES,
  UserPreferencesItem,
} from "../../../../../src/adapters/dynamodb/user-preferences/UserPreferencesItem";
import { EXAMPLE_ITEM, exampleWithout } from "./exampleItem";

function accepts(item: unknown): boolean {
  return UserPreferencesItem.safeParse(item).success;
}

const WINDOW: Readonly<Record<string, unknown>> = { day: 0, hourStart: 10, hourEnd: 14 };

describe("R7.1 UserPreferencesItem accepts the DATA_MODEL.md §3.1 shape", () => {
  it("accepts the §3.1 example item unchanged", () => {
    expect(UserPreferencesItem.parse(EXAMPLE_ITEM)).toStrictEqual(EXAMPLE_ITEM);
  });

  it("accepts an item without name, which is optional", () => {
    expect(UserPreferencesItem.parse(exampleWithout("name"))).toStrictEqual(exampleWithout("name"));
  });

  it.each([
    ["a paused user", { active: false }],
    ["one court and one window", { courts: ["highbury-tennis"], dayTimeWindows: [WINDOW] }],
    // The schema checks shape only; catalogue membership is never checked on read (S03 D6).
    ["an off-catalogue court", { courts: ["closed-court"] }],
    ["a whole-day window", { dayTimeWindows: [{ day: 3, hourStart: 0, hourEnd: 24 }] }],
    ["different createdAt and updatedAt", { updatedAt: "2026-12-27T10:15:00.000Z" }],
  ])("accepts %s", (_: string, overrides: Record<string, unknown>) => {
    expect(accepts({ ...EXAMPLE_ITEM, ...overrides })).toBe(true);
  });
});

describe("R7.1 UserPreferencesItem rejects anything toItem can't have written (rule 3)", () => {
  // strict(): a legacy-shaped item (lastNotifiedSlots, a numeric id) must fail loudly, not lose fields silently.
  it.each(["lastNotifiedSlots", "id", "somethingNew"])("rejects an unknown attribute %s", (attribute: string) => {
    expect(accepts({ ...EXAMPLE_ITEM, [attribute]: "x" })).toBe(false);
  });

  it.each(Object.keys(EXAMPLE_ITEM).filter((attribute: string) => attribute !== "name"))(
    "rejects an item without %s",
    (attribute: string) => {
      expect(accepts(exampleWithout(attribute))).toBe(false);
    },
  );

  it.each([
    ["an uppercase userId", { userId: "8C1F2E9A-3B4D-4A6E-9F10-2D7C5B8E1A23" }],
    ["a userId that isn't a UUID", { userId: "alice" }],
    ["userId as a number", { userId: 42 }],
    ["email as a number", { email: 42 }],
    ["name as null", { name: null }],
    ["name as a number", { name: 1 }],
    ["courts as a string", { courts: "highbury-tennis" }],
    ["a court that isn't a string", { courts: ["highbury-tennis", 7] }],
    ["dayTimeWindows as an object", { dayTimeWindows: WINDOW }],
    ["a window with a non-integer hourStart", { dayTimeWindows: [{ ...WINDOW, hourStart: 10.5 }] }],
    ["a window with a non-integer hourEnd", { dayTimeWindows: [{ ...WINDOW, hourEnd: 13.5 }] }],
    ["a window with a non-integer day", { dayTimeWindows: [{ ...WINDOW, day: 0.5 }] }],
    ["a window with hours as strings", { dayTimeWindows: [{ ...WINDOW, hourStart: "10" }] }],
    ["a window with an extra field", { dayTimeWindows: [{ ...WINDOW, minuteStart: 0 }] }],
    ["a window without hourEnd", { dayTimeWindows: [{ day: 0, hourStart: 10 }] }],
    ["active as a string", { active: "true" }],
    ["active as a number", { active: 1 }],
    ["createdAt that isn't a timestamp", { createdAt: "yesterday" }],
    ["createdAt with a UTC offset instead of Z", { createdAt: "2026-12-24T11:00:00.000+01:00" }],
    ["updatedAt as a date only", { updatedAt: "2026-12-24" }],
    ["updatedAt as epoch milliseconds", { updatedAt: 1798106400000 }],
  ])("rejects %s", (_: string, overrides: Record<string, unknown>) => {
    expect(accepts({ ...EXAMPLE_ITEM, ...overrides })).toBe(false);
  });

  it.each([
    ["null", null],
    ["a string", "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"],
    ["an array", [EXAMPLE_ITEM]],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(accepts(value)).toBe(false);
  });
});

describe("R8.3 / AP-10 USER_PREFERENCES_UPDATE_ATTRIBUTES lists what save writes", () => {
  // The example item holds every attribute the strict schema allows (the cases above reject any other and any
  // missing required one), so its keys are the schema's keys.
  it("equals the schema's attributes minus the key userId, each once", () => {
    const expected: string[] = Object.keys(EXAMPLE_ITEM).filter((attribute: string) => attribute !== "userId");
    expect([...USER_PREFERENCES_UPDATE_ATTRIBUTES].sort()).toEqual(expected.sort());
    expect(new Set(USER_PREFERENCES_UPDATE_ATTRIBUTES).size).toBe(USER_PREFERENCES_UPDATE_ATTRIBUTES.length);
  });
});
