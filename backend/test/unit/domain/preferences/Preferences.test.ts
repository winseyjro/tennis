// Tests build their own catalogue and policy instead of using COURTS and S07's config values, so they keep working
// when S05 adds courts and S07 settles the caps (D10).
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import type { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../src/domain/preferences/DayTimeWindow";
import {
  type PreferencePolicy,
  Preferences,
  type PreferencesInput,
  type PreferencesProps,
} from "../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";

function court(id: string): Court {
  return {
    id: CourtId.of(id),
    displayName: `Court ${id}`,
    venue: { system: "better", venueSlug: `${id}-venue`, activitySlug: id },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };
}

// R8.4: the legacy ClubSpark and mixed-court cases name battersea-park-tennis, wimbledon-park-tennis and
// tufnell-park-tennis, which aren't in COURTS yet, so the test catalogue holds them alongside the two Better courts.
const CATALOGUE: CourtCatalogue = new CourtCatalogue(
  ["battersea-park-tennis", "wimbledon-park-tennis", "tufnell-park-tennis", "tennis-court-outdoor", "highbury-tennis"]
    .map(court),
);

function policy(overrides: Partial<PreferencePolicy> = {}): PreferencePolicy {
  return { catalogue: CATALOGUE, maxCourts: 3, maxSubscriptionRows: 20, ...overrides };
}

const USER: UserId = UserId.of("1b4e28ba-2fa1-11d2-883f-0016d3cca427");

function input(overrides: Partial<PreferencesInput> = {}): PreferencesInput {
  return {
    userId: USER,
    email: "alex@example.com",
    name: "Alex",
    courts: ["highbury-tennis"],
    windows: [{ day: 0, hourStart: 10, hourEnd: 12 }],
    active: true,
    ...overrides,
  };
}

function create(overrides: Partial<PreferencesInput> = {}, policyOverrides: Partial<PreferencePolicy> = {}): Preferences {
  return Preferences.create(input(overrides), policy(policyOverrides));
}

function props(overrides: Partial<PreferencesProps> = {}): PreferencesProps {
  return {
    userId: USER,
    email: "alex@example.com",
    name: "Alex",
    courts: [CourtId.of("highbury-tennis")],
    windows: [DayTimeWindow.of({ day: 0, hourStart: 10, hourEnd: 12 })],
    active: true,
    ...overrides,
  };
}

function slot(courtId: string, date: string, startTime: string): SlotId {
  return SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime);
}

function windowProps(windows: readonly DayTimeWindow[]): DayTimeWindowProps[] {
  return windows.map((w: DayTimeWindow) => ({ day: w.day, hourStart: w.hourStart, hourEnd: w.hourEnd }));
}

/** Runs `fn` and returns the ValidationError it throws, so a test can inspect its details. */
function validationErrorFrom(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a ValidationError, but nothing was thrown");
}

function hasDetail(error: ValidationError, test: (detail: string) => boolean): boolean {
  return error.details.some(test);
}

/** Every day, every hour: 7 × 24 = 168 (day, hour) pairs. */
const WHOLE_WEEK: readonly DayTimeWindowProps[] = [0, 1, 2, 3, 4, 5, 6].map((day: number) => ({
  day,
  hourStart: 0,
  hourEnd: 24,
}));

// Calendar facts (design, Confirmed facts): 2026-12-26 is a Saturday, 2026-12-27 a Sunday, 2026-11-15 a Sunday.
const SATURDAY: string = "2026-12-26";
const SUNDAY: string = "2026-12-27";
const MONDAY: string = "2026-12-28";

describe("R5.1 Preferences.create keeps a valid input, courts in input order and windows sorted", () => {
  it("holds the input's fields", () => {
    const p: Preferences = create({
      courts: ["tennis-court-outdoor", "highbury-tennis"],
      windows: [
        { day: 6, hourStart: 9, hourEnd: 10 },
        { day: 0, hourStart: 18, hourEnd: 21 },
        { day: 0, hourStart: 7, hourEnd: 9 },
      ],
    });
    expect(p.userId.equals(USER)).toBe(true);
    expect(p.email).toBe("alex@example.com");
    expect(p.name).toBe("Alex");
    expect(p.courts.map((c: CourtId) => c.toString())).toEqual(["tennis-court-outdoor", "highbury-tennis"]);
    expect(windowProps(p.windows)).toEqual([
      { day: 0, hourStart: 7, hourEnd: 9 },
      { day: 0, hourStart: 18, hourEnd: 21 },
      { day: 6, hourStart: 9, hourEnd: 10 },
    ]);
    expect(p.active).toBe(true);
  });

  it("accepts inactive input, because active: false is how a user pauses (D8)", () => {
    expect(create({ active: false }).active).toBe(false);
  });

  it("accepts input with no name (D11)", () => {
    const withoutName: PreferencesInput = {
      userId: USER,
      email: "alex@example.com",
      courts: ["highbury-tennis"],
      windows: [{ day: 0, hourStart: 10, hourEnd: 12 }],
      active: true,
    };
    expect(Preferences.create(withoutName, policy()).name).toBeUndefined();
  });
});

describe("R5.2 Preferences.create rejects an empty court list, which doesn't mean all courts (D8)", () => {
  it("throws one detail naming courts", () => {
    const error: ValidationError = validationErrorFrom(() => create({ courts: [] }));
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toContain("courts");
  });
});

describe("R5.3 Preferences.create rejects an empty window list (D8)", () => {
  it("throws one detail naming windows", () => {
    const error: ValidationError = validationErrorFrom(() => create({ windows: [] }));
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toContain("windows");
  });
});

describe("R5.4 Preferences.create names every court ID that is malformed or not in the catalogue", () => {
  it("names a malformed ID and an unknown one in the same error", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({ courts: ["Bad ID", "highbury-tennis", "no-such-court"] }),
    );
    expect(hasDetail(error, (d: string) => d.includes("Bad ID"))).toBe(true);
    expect(hasDetail(error, (d: string) => d.includes("no-such-court"))).toBe(true);
    expect(hasDetail(error, (d: string) => d.includes("highbury-tennis"))).toBe(false);
  });
});

describe("R5.5 Preferences.create rejects repeated courts and more courts than maxCourts", () => {
  it("names a repeated court ID", () => {
    const error: ValidationError = validationErrorFrom(() => create({ courts: ["highbury-tennis", "highbury-tennis"] }));
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toContain("highbury-tennis");
  });

  it("names the count and the cap when there are 4 courts and maxCourts is 3", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({ courts: ["highbury-tennis", "tennis-court-outdoor", "tufnell-park-tennis", "battersea-park-tennis"] }),
    );
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toMatch(/\b4\b/);
    expect(error.details[0]).toMatch(/\b3\b/);
  });

  it("accepts exactly maxCourts courts", () => {
    expect(create({ courts: ["highbury-tennis", "tennis-court-outdoor", "tufnell-park-tennis"] }).courts).toHaveLength(3);
  });
});

describe("R5.6 Preferences.create names each invalid window by its index", () => {
  it("names windows[1] for a day of 7", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({ windows: [{ day: 0, hourStart: 10, hourEnd: 12 }, { day: 7, hourStart: 10, hourEnd: 12 }] }),
    );
    expect(error.details.length).toBeGreaterThan(0);
    expect(error.details.every((d: string) => d.includes("windows[1]"))).toBe(true);
  });

  it("names windows[0] and windows[2] and not the valid windows[1]", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({
        windows: [
          { day: 1, hourStart: 12, hourEnd: 10 },
          { day: 2, hourStart: 10, hourEnd: 12 },
          { day: 3, hourStart: 10, hourEnd: 25 },
        ],
      }),
    );
    expect(hasDetail(error, (d: string) => d.includes("windows[0]"))).toBe(true);
    expect(hasDetail(error, (d: string) => d.includes("windows[2]"))).toBe(true);
    expect(hasDetail(error, (d: string) => d.includes("windows[1]"))).toBe(false);
  });
});

describe("R5.7 Preferences.create rejects overlapping windows on one day and accepts disjoint ones (D9)", () => {
  it("rejects 10-13 and 12-14 on Monday, naming both windows", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({ windows: [{ day: 1, hourStart: 10, hourEnd: 13 }, { day: 1, hourStart: 12, hourEnd: 14 }] }),
    );
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toContain("windows[0]");
    expect(error.details[0]).toContain("windows[1]");
  });

  it.each([
    ["07-09 and 18-21", [{ day: 1, hourStart: 7, hourEnd: 9 }, { day: 1, hourStart: 18, hourEnd: 21 }]],
    ["10-12 and 12-14 (adjacent)", [{ day: 1, hourStart: 10, hourEnd: 12 }, { day: 1, hourStart: 12, hourEnd: 14 }]],
    ["the same hours on different days", [{ day: 1, hourStart: 10, hourEnd: 13 }, { day: 2, hourStart: 10, hourEnd: 13 }]],
  ] as const)("accepts %s", (_label: string, windows: readonly DayTimeWindowProps[]) => {
    expect(create({ windows }).windows).toHaveLength(2);
  });
});

describe("R5.8 Preferences.create checks the email's shape", () => {
  const atExample: string = "@example.com"; // 12 characters

  it.each([
    ["empty", ""],
    ["255 characters", `${"a".repeat(255 - atExample.length)}${atExample}`],
    ["a space inside", "alex smith@example.com"],
    ["a trailing newline", "alex@example.com\n"],
    ["no @", "alex.example.com"],
    ["two @", "alex@@example.com"],
    ["nothing before @", "@example.com"],
    ["nothing after @", "alex@"],
  ])("rejects an email with %s, naming email", (_label: string, email: string) => {
    const error: ValidationError = validationErrorFrom(() => create({ email }));
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toContain("email");
  });

  it.each([`${"a".repeat(254 - atExample.length)}${atExample}`, "a@b"])("accepts %s", (email: string) => {
    expect(create({ email }).email).toBe(email);
  });
});

describe("R5.9 Preferences.create checks a given name is 1-256 characters after trimming", () => {
  it.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["257 characters", "x".repeat(257)],
  ])("rejects a name that is %s, naming name", (_label: string, name: string) => {
    const error: ValidationError = validationErrorFrom(() => create({ name }));
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toContain("name");
  });

  it.each([["one character", "A"], ["256 characters", "x".repeat(256)], ["surrounded by spaces", "  Alex  "]])(
    "accepts a name of %s",
    (_label: string, name: string) => {
      expect(() => create({ name })).not.toThrow();
    },
  );
});

describe("R5.10 Preferences.create caps courts × distinct (day, hour) pairs at maxSubscriptionRows", () => {
  const twoCourts: readonly string[] = ["highbury-tennis", "tennis-court-outdoor"];

  it("accepts 2 courts × 10 hours = 20 rows at a cap of 20", () => {
    expect(() => create({ courts: twoCourts, windows: [{ day: 0, hourStart: 0, hourEnd: 10 }] })).not.toThrow();
  });

  it("rejects 2 courts × 11 hours = 22 rows, naming the count and the cap", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({ courts: twoCourts, windows: [{ day: 0, hourStart: 0, hourEnd: 11 }] }),
    );
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toMatch(/\b22\b/);
    expect(error.details[0]).toMatch(/\b20\b/);
  });

  it("counts hours across several windows: 1 court × (12 + 9) = 21 rows", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({ windows: [{ day: 0, hourStart: 0, hourEnd: 12 }, { day: 1, hourStart: 0, hourEnd: 9 }] }),
    );
    expect(error.details).toHaveLength(1);
    expect(error.details[0]).toMatch(/\b21\b/);
  });

  // The row count is only meaningful once the courts and windows are valid, so it isn't reported alongside them.
  it.each([
    // 2 courts × 11 hours = 22 rows
    ["a bad email", { email: "not-an-email", courts: twoCourts }, /email/],
    // 4 courts × 11 hours = 44 rows; the one detail is the court count (4 over a cap of 3)
    ["too many courts", { courts: [...twoCourts, "tufnell-park-tennis", "battersea-park-tennis"] }, /\b4\b/],
    // 3 courts × 11 hours = 33 rows
    ["an unknown court", { courts: [...twoCourts, "no-such-court"] }, /no-such-court/],
  ] as const)(
    "doesn't check the row cap when the input has %s",
    (_label: string, overrides: Partial<PreferencesInput>, named: RegExp) => {
      const error: ValidationError = validationErrorFrom(() =>
        create({ windows: [{ day: 0, hourStart: 0, hourEnd: 11 }], ...overrides }),
      );
      expect(error.details).toHaveLength(1);
      expect(error.details[0]).toMatch(named);
    },
  );
});

describe("R5.11 Preferences.create reports every broken rule at once", () => {
  it("gives four details for a bad email, an empty name, an unknown court and a bad window", () => {
    const error: ValidationError = validationErrorFrom(() =>
      create({
        email: "not-an-email",
        name: "",
        courts: ["highbury-tennis", "no-such-court"],
        windows: [{ day: 7, hourStart: 10, hourEnd: 12 }],
      }),
    );
    expect(error.details).toHaveLength(4);
    expect(hasDetail(error, (d: string) => d.includes("email"))).toBe(true);
    expect(hasDetail(error, (d: string) => d.includes("name"))).toBe(true);
    expect(hasDetail(error, (d: string) => d.includes("no-such-court"))).toBe(true);
    expect(hasDetail(error, (d: string) => d.includes("windows[0]"))).toBe(true);
  });
});

describe("R5.12 Preferences.create takes its caps only from the policy (D10)", () => {
  const fiveCourts: readonly string[] = CATALOGUE.all().map((c: Court) => c.id.toString());

  it("applies a maxCourts of 1", () => {
    expect(() => create({ courts: ["highbury-tennis", "tennis-court-outdoor"] }, { maxCourts: 1 })).toThrow(
      ValidationError,
    );
  });

  it("applies a maxSubscriptionRows of 1", () => {
    expect(() => create({ windows: [{ day: 0, hourStart: 10, hourEnd: 12 }] }, { maxSubscriptionRows: 1 })).toThrow(
      ValidationError,
    );
    expect(() => create({ windows: [{ day: 0, hourStart: 10, hourEnd: 11 }] }, { maxSubscriptionRows: 1 })).not.toThrow();
  });

  it("applies caps of 1,000, so 5 courts × 168 hours = 840 rows is accepted", () => {
    const p: Preferences = create(
      { courts: fiveCourts, windows: WHOLE_WEEK },
      { maxCourts: 1000, maxSubscriptionRows: 1000 },
    );
    expect(p.courts).toHaveLength(5);
  });
});

describe("R6.2 Preferences.restore applies the structural rules only (D6)", () => {
  it("accepts a court outside any catalogue and counts over every cap", () => {
    const courts: readonly CourtId[] = ["closed-court", ...CATALOGUE.all().map((c: Court) => c.id.toString())].map(
      (id: string) => CourtId.of(id),
    );
    const windows: readonly DayTimeWindow[] = WHOLE_WEEK.map((w: DayTimeWindowProps) => DayTimeWindow.of(w));
    const p: Preferences = Preferences.restore(props({ courts, windows }));
    expect(p.courts.map((c: CourtId) => c.toString())[0]).toBe("closed-court");
    expect(p.subscriptionKeys()).toHaveLength(6 * 168);
  });

  const overlapping: readonly DayTimeWindow[] = [
    DayTimeWindow.of({ day: 1, hourStart: 10, hourEnd: 13 }),
    DayTimeWindow.of({ day: 1, hourStart: 12, hourEnd: 14 }),
  ];
  const highbury: CourtId = CourtId.of("highbury-tennis");

  it.each([
    ["empty courts", { courts: [] }, "courts"],
    ["empty windows", { windows: [] }, "windows"],
    ["overlapping windows", { windows: overlapping }, "windows"],
    ["a bad email", { email: "not-an-email" }, "email"],
    ["a blank name", { name: "  " }, "name"],
    ["a repeated court", { courts: [highbury, highbury] }, "highbury-tennis"],
  ] as const)("rejects %s, naming it", (_label: string, overrides: Partial<PreferencesProps>, named: string) => {
    const error: ValidationError = validationErrorFrom(() => Preferences.restore(props(overrides)));
    expect(hasDetail(error, (d: string) => d.includes(named))).toBe(true);
  });
});

describe("R6.3 pause() keeps every field and sets active false", () => {
  it("returns paused preferences and leaves the original active", () => {
    const original: Preferences = create({ courts: ["tennis-court-outdoor", "highbury-tennis"] });
    const paused: Preferences = original.pause();
    expect(paused.active).toBe(false);
    expect(paused.userId.equals(original.userId)).toBe(true);
    expect(paused.email).toBe(original.email);
    expect(paused.name).toBe(original.name);
    expect(paused.courts).toEqual(original.courts);
    expect(windowProps(paused.windows)).toEqual(windowProps(original.windows));
    expect(original.active).toBe(true);
  });
});

describe("R7.1 subscriptionKeys() is every court × every (day, hour) covered, each once, sorted", () => {
  it("gives 6 keys for 2 courts × { 0, 10, 12 } and { 6, 9, 10 }", () => {
    const p: Preferences = create({
      courts: ["tennis-court-outdoor", "highbury-tennis"],
      windows: [{ day: 6, hourStart: 9, hourEnd: 10 }, { day: 0, hourStart: 10, hourEnd: 12 }],
    });
    expect(p.subscriptionKeys().map((k: CourtDayHour) => k.toString())).toEqual([
      "highbury-tennis#0#10",
      "highbury-tennis#0#11",
      "highbury-tennis#6#9",
      "tennis-court-outdoor#0#10",
      "tennis-court-outdoor#0#11",
      "tennis-court-outdoor#6#9",
    ]);
  });
});

describe("R7.2 inactive preferences have no keys and want nothing (D7)", () => {
  const wanted: SlotId = slot("highbury-tennis", SUNDAY, "10:00");

  it("gives [] and wants nothing when created inactive", () => {
    const p: Preferences = create({ active: false });
    expect(p.subscriptionKeys()).toEqual([]);
    expect(p.wants(wanted)).toBe(false);
  });

  it("gives [] and wants nothing after pause()", () => {
    const p: Preferences = create().pause();
    expect(p.subscriptionKeys()).toEqual([]);
    expect(p.wants(wanted)).toBe(false);
  });
});

describe("R7.3 / R7.4 wants() needs one of the courts and a window containing the slot", () => {
  const p: Preferences = create({ courts: ["highbury-tennis"], windows: [{ day: 0, hourStart: 10, hourEnd: 14 }] });

  it.each([
    ["a wanted slot", slot("highbury-tennis", SUNDAY, "11:00"), true],
    ["the last hour before hourEnd", slot("highbury-tennis", SUNDAY, "13:59"), true],
    ["another court in the catalogue", slot("tennis-court-outdoor", SUNDAY, "11:00"), false],
    ["another day", slot("highbury-tennis", MONDAY, "11:00"), false],
    ["the day before", slot("highbury-tennis", SATURDAY, "11:00"), false],
    ["a slot at hourEnd", slot("highbury-tennis", SUNDAY, "14:00"), false],
  ] as const)("%s gives %s", (_label: string, slotId: SlotId, expected: boolean) => {
    expect(p.wants(slotId)).toBe(expected);
  });
});

describe("R7.6 a 10:30 slot is wanted when a window covers hour 10 (D4)", () => {
  it("wants highbury-tennis#2026-12-27#10:30 with { 0, 10, 11 }", () => {
    const p: Preferences = create({ windows: [{ day: 0, hourStart: 10, hourEnd: 11 }] });
    expect(p.wants(slot("highbury-tennis", SUNDAY, "10:30"))).toBe(true);
  });
});

// The legacy slotMatchesCourt(court, courts) is Preferences.wants with one window that contains the slot, so only
// the court decides. 2026-11-15 is a Sunday and { 0, 11, 14 } covers its 12:00 start.
describe("R8.1 legacy slotMatchesCourt cases and the empty-windows case", () => {
  const LEGACY_WINDOW: readonly DayTimeWindowProps[] = [{ day: 0, hourStart: 11, hourEnd: 14 }];

  function slotMatchesCourt(courtId: string, courts: readonly string[]): boolean {
    return create({ courts, windows: LEGACY_WINDOW }).wants(slot(courtId, "2026-11-15", "12:00"));
  }

  // ported from legacy userStore.test.ts: "returns false when user has no day/time windows (empty array)"
  it("returns false when user has no day/time windows (empty array)", () => {
    // R8.3: an empty window list can't reach matching any more, because create rejects it (D8, D25).
    expect(() => create({ windows: [] })).toThrow(ValidationError);
  });

  // ported from legacy userStore.test.ts: "returns true when user has no court restrictions (empty array)"
  it("returns true when user has no court restrictions (empty array)", () => {
    // R8.3: legacy read an empty court list as "all courts"; DATA_MODEL.md §3.1 drops that, so create rejects it
    // (D8, D25).
    expect(() => create({ courts: [], windows: LEGACY_WINDOW })).toThrow(ValidationError);
  });

  // ported from legacy userStore.test.ts: "returns true when slot court is in user's court list"
  it("returns true when slot court is in user's court list", () => {
    const userCourts: readonly string[] = ["highbury-tennis", "tufnell-park-tennis"];
    expect(slotMatchesCourt("highbury-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("tufnell-park-tennis", userCourts)).toBe(true);
  });

  // ported from legacy userStore.test.ts: "returns false when slot court is not in user's court list"
  it("returns false when slot court is not in user's court list", () => {
    const userCourts: readonly string[] = ["highbury-tennis"];
    expect(slotMatchesCourt("tufnell-park-tennis", userCourts)).toBe(false);
    expect(slotMatchesCourt("tennis-court-outdoor", userCourts)).toBe(false);
  });

  // ported from legacy userStore.test.ts: "works with ClubSpark courts"
  it("works with ClubSpark courts", () => {
    const userCourts: readonly string[] = ["battersea-park-tennis", "wimbledon-park-tennis"];
    expect(slotMatchesCourt("battersea-park-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("highbury-tennis", userCourts)).toBe(false);
  });

  // ported from legacy userStore.test.ts: "works with mixed Better and ClubSpark courts"
  it("works with mixed Better and ClubSpark courts", () => {
    const userCourts: readonly string[] = ["highbury-tennis", "battersea-park-tennis"];
    expect(slotMatchesCourt("highbury-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("battersea-park-tennis", userCourts)).toBe(true);
    expect(slotMatchesCourt("tufnell-park-tennis", userCourts)).toBe(false);
  });
});
