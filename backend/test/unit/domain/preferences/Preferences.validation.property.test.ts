// Feature: 03-domain-model, Property 5: Preference validation accepts exactly the valid inputs
// **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 6.1**
//
// SavePreferences trusts Preferences.create to reject every input that can't notify the user and to report every
// problem at once (R5.11), and S04's mapper trusts restore to read back whatever create accepted (R6.1). Each case
// starts from a valid input and injects 0–4 defects from the R5 table. The oracle below re-implements the R5 rules
// with plain loops on the final literals (it never calls CourtId.of, DayTimeWindow.of or the catalogue), so a defect
// that the generator meant to inject but the rules don't see, or one the implementation misses, both show up.
//
// The second check also exercises R6.2's split between the factories: restore applies the structural rules only, so
// an unknown court or an over-cap input that create rejects is still readable once stored (D6).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import type { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { type PreferencePolicy, Preferences } from "../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { UserId } from "../../../../src/domain/shared/UserId";
import { uuidArb } from "../arbitraries";
import { emailArb, nameArb, type WindowLiteral, windowsArb } from "./arbitraries";

const RUNS = 100;

/**
 * A local catalogue rather than PREFERENCES_CATALOGUE: the shared pool holds "a" and "a-1", which are substrings of
 * almost every detail, so a detail couldn't be shown to name them. None of these IDs contains another, "email" or
 * "name".
 */
const CATALOGUE_IDS: readonly string[] = [
  "highbury-tennis",
  "tennis-court-outdoor",
  "battersea-park-tennis",
  "wimbledon-park-tennis",
  "tufnell-park-tennis",
];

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

const CATALOGUE: CourtCatalogue = new CourtCatalogue(CATALOGUE_IDS.map(court));

// ---------------------------------------------------------------------------------------------------------------
// Generators (local to this property, per the task)
// ---------------------------------------------------------------------------------------------------------------

type DefectKind =
  | "email" // R5.8
  | "name" // R5.9
  | "emptyCourts" // R5.2
  | "malformedCourt" // R5.4, fails the CourtId format
  | "unknownCourt" // R5.4, well-formed but not in the catalogue
  | "repeatedCourt" // R5.5
  | "tooManyCourts" // R5.5
  | "emptyWindows" // R5.3
  | "badWindow" // R5.6
  | "overlap" // R5.7
  | "rowCap"; // R5.10

const DEFECT_KINDS: readonly DefectKind[] = [
  "email",
  "name",
  "emptyCourts",
  "malformedCourt",
  "unknownCourt",
  "repeatedCourt",
  "tooManyCourts",
  "emptyWindows",
  "badWindow",
  "overlap",
  "rowCap",
];

// The second defect of each pair adds an entry to the list the first one empties, so together they can't both hold.
const INCOMPATIBLE: readonly (readonly [DefectKind, DefectKind])[] = [
  ["emptyCourts", "malformedCourt"],
  ["emptyCourts", "unknownCourt"],
  ["emptyCourts", "repeatedCourt"],
  ["emptyCourts", "tooManyCourts"],
  ["emptyWindows", "badWindow"],
  ["emptyWindows", "overlap"],
];

/**
 * Mostly 1–4 defects, with about a fifth of cases left valid so the accept side comes up as often as each rule. The
 * row cap only counts when it is the sole defect (R5.10), which random subsets rarely give, so it is weighted in alone.
 */
const defectsArb: fc.Arbitrary<DefectKind[]> = fc.oneof(
  { arbitrary: fc.constant<DefectKind[]>([]), weight: 1 },
  { arbitrary: fc.constant<DefectKind[]>(["rowCap"]), weight: 1 },
  {
    arbitrary: fc
      .subarray([...DEFECT_KINDS], { minLength: 1, maxLength: 4 })
      .filter((kinds: DefectKind[]): boolean =>
        INCOMPATIBLE.every(([a, b]) => !(kinds.includes(a) && kinds.includes(b))),
      ),
    weight: 4,
  },
);

/** Each breaks R5.8 in one way; the last is 256 characters, two over the limit. */
const BAD_EMAILS: readonly string[] = [
  "",
  "alex",
  "alex@@example.com",
  "a@b@c",
  "@example.com",
  "alex@",
  "alex smith@example.com",
  "alex@example.com\n",
  "\talex@example.com",
  `${"x".repeat(250)}@b.co`,
];

/** Each breaks R5.9: nothing left after trimming, or 257 characters after trimming. */
const BAD_NAMES: readonly string[] = ["", "   ", "\t\n", "x".repeat(257), `  ${"y".repeat(257)}  `];

/** Fail the CourtId format: capitals, spaces, underscores, "#", 65 characters. */
const MALFORMED_COURTS: readonly string[] = ["Highbury Tennis", "UPPER-court", "under_score", "hash#court", "q".repeat(65)];

/** Well-formed IDs missing from CATALOGUE. */
const UNKNOWN_COURTS: readonly string[] = ["closed-court", "regents-park-tennis"];

/** Windows that break R3.1, some in one field and some in two, built on a given day. */
const BAD_WINDOW_SHAPES: readonly ((day: number) => WindowLiteral)[] = [
  () => ({ day: 7, hourStart: 10, hourEnd: 11 }),
  () => ({ day: -1, hourStart: 10, hourEnd: 11 }),
  () => ({ day: 2.5, hourStart: 10, hourEnd: 11 }),
  () => ({ day: Number.NaN, hourStart: 10, hourEnd: 11 }),
  (day: number) => ({ day, hourStart: 1.5, hourEnd: 3 }),
  (day: number) => ({ day, hourStart: -1, hourEnd: 3 }),
  (day: number) => ({ day, hourStart: 10, hourEnd: 25 }),
  (day: number) => ({ day, hourStart: 0, hourEnd: 0 }),
  (day: number) => ({ day, hourStart: 5, hourEnd: 5 }),
  (day: number) => ({ day, hourStart: 12, hourEnd: 9 }),
  (day: number) => ({ day, hourStart: 24, hourEnd: 25 }),
  () => ({ day: 7, hourStart: 23.5, hourEnd: 30 }),
];

interface Literals {
  readonly userId: string;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly string[];
  readonly windows: readonly WindowLiteral[];
  readonly active: boolean;
}

interface Case {
  readonly input: Literals;
  readonly maxCourts: number;
  readonly maxSubscriptionRows: number;
  /** The defects that were actually injected (rowCap is skipped when the input has a single row). */
  readonly applied: readonly DefectKind[];
}

/** A valid input, including the R5.8 and R5.9 length boundaries, which the shared generators don't reach. */
const baseArb: fc.Arbitrary<Literals> = fc.record({
  userId: uuidArb,
  email: fc.oneof({ arbitrary: emailArb, weight: 4 }, { arbitrary: fc.constant(`${"x".repeat(248)}@b.com`), weight: 1 }),
  name: fc.oneof({ arbitrary: nameArb, weight: 4 }, { arbitrary: fc.constant(` ${"x".repeat(256)} `), weight: 1 }),
  courts: fc.shuffledSubarray([...CATALOGUE_IDS], { minLength: 1, maxLength: 4 }),
  windows: windowsArb,
  active: fc.boolean(),
});

function insertAt<T>(list: readonly T[], item: T, position: number): T[] {
  const index: number = position % (list.length + 1);
  return [...list.slice(0, index), item, ...list.slice(index)];
}

const caseArb: fc.Arbitrary<Case> = fc
  .record({
    base: baseArb,
    defects: defectsArb,
    badEmail: fc.constantFrom(...BAD_EMAILS),
    badName: fc.constantFrom(...BAD_NAMES),
    malformed: fc.constantFrom(...MALFORMED_COURTS),
    unknown: fc.constantFrom(...UNKNOWN_COURTS),
    badWindow: fc
      .tuple(fc.constantFrom(...BAD_WINDOW_SHAPES), fc.integer({ min: 0, max: 6 }))
      .map(([shape, day]): WindowLiteral => shape(day)),
    // Where each inserted entry goes, and which existing court or window it copies, taken modulo the list length.
    positions: fc.array(fc.nat({ max: 50 }), { minLength: 5, maxLength: 5 }),
    pick: fc.nat({ max: 50 }),
    straddle: fc.boolean(),
    courtSlack: fc.integer({ min: 0, max: 2 }),
    rowSlack: fc.integer({ min: 0, max: 3 }),
  })
  .map((g): Case => {
    const has = (kind: DefectKind): boolean => g.defects.includes(kind);
    const at = (i: number): number => g.positions[i] ?? 0;
    const applied: DefectKind[] = [];
    let { email, name } = g.base;
    let courts: string[] = [...g.base.courts];
    let windows: WindowLiteral[] = [...g.base.windows];

    if (has("email")) {
      email = g.badEmail;
      applied.push("email");
    }
    if (has("name")) {
      name = g.badName;
      applied.push("name");
    }
    if (has("emptyCourts")) {
      courts = [];
      applied.push("emptyCourts");
    }
    if (has("emptyWindows")) {
      windows = [];
      applied.push("emptyWindows");
    }
    if (has("repeatedCourt")) {
      const copied: string = g.base.courts[g.pick % g.base.courts.length] ?? "";
      courts = insertAt(courts, copied, at(0));
      applied.push("repeatedCourt");
    }
    if (has("malformedCourt")) {
      courts = insertAt(courts, g.malformed, at(1));
      applied.push("malformedCourt");
    }
    if (has("unknownCourt")) {
      courts = insertAt(courts, g.unknown, at(2));
      applied.push("unknownCourt");
    }
    if (has("badWindow")) {
      windows = insertAt(windows, g.badWindow, at(3));
      applied.push("badWindow");
    }
    if (has("overlap")) {
      // Same day as an existing window and sharing its first hour, or straddling its last hour.
      const target: WindowLiteral = g.base.windows[g.pick % g.base.windows.length] ?? { day: 0, hourStart: 0, hourEnd: 1 };
      const extra: WindowLiteral = g.straddle
        ? { day: target.day, hourStart: target.hourEnd - 1, hourEnd: Math.min(24, target.hourEnd + 1) }
        : { day: target.day, hourStart: target.hourStart, hourEnd: target.hourStart + 1 };
      windows = insertAt(windows, extra, at(4));
      applied.push("overlap");
    }

    let maxCourts: number;
    if (has("tooManyCourts")) {
      if (courts.length === 1) {
        // A cap below 1 isn't a valid policy, so add a second catalogue court and cap at 1.
        courts = [...courts, CATALOGUE_IDS.find((id: string) => !courts.includes(id)) ?? ""];
      }
      maxCourts = courts.length - 1;
      applied.push("tooManyCourts");
    } else {
      maxCourts = Math.max(1, courts.length + g.courtSlack);
    }

    const rows: number = rowCount(courts, windows);
    let maxSubscriptionRows: number;
    if (has("rowCap") && rows >= 2) {
      maxSubscriptionRows = rows - 1;
      applied.push("rowCap");
    } else {
      maxSubscriptionRows = Math.max(1, rows) + g.rowSlack;
    }

    return { input: { ...g.base, email, name, courts, windows }, maxCourts, maxSubscriptionRows, applied };
  });

// ---------------------------------------------------------------------------------------------------------------
// Oracle: the R5 rules on plain literals
// ---------------------------------------------------------------------------------------------------------------

/** The oracle reports problems in the same terms as the defects that cause them. */
type ProblemKind = DefectKind;

interface Problem {
  readonly kind: ProblemKind;
  /** What a detail must say to count as reporting this problem (the field, ID, window index, or count and cap). */
  readonly matches: (detail: string) => boolean;
}

/** R2 court ID format, written out rather than calling CourtId.of. */
function isWellFormedCourtId(id: string): boolean {
  if (id.length < 1 || id.length > 64) {
    return false;
  }
  for (const ch of id) {
    const ok: boolean = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") || ch === "-";
    if (!ok) {
      return false;
    }
  }
  return true;
}

function isIntegerIn(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** R3.1, one entry per failing field; the order check only when both hours are valid on their own. */
function windowFieldProblems(w: WindowLiteral): number {
  let count = 0;
  const startOk: boolean = isIntegerIn(w.hourStart, 0, 23);
  const endOk: boolean = isIntegerIn(w.hourEnd, 1, 24);
  if (!isIntegerIn(w.day, 0, 6)) {
    count += 1;
  }
  if (!startOk) {
    count += 1;
  }
  if (!endOk) {
    count += 1;
  }
  if (startOk && endOk && w.hourStart >= w.hourEnd) {
    count += 1;
  }
  return count;
}

/** R5.10's row count: distinct catalogue courts × distinct (day, hour) pairs of the valid windows. */
function rowCount(courts: readonly string[], windows: readonly WindowLiteral[]): number {
  const distinctCourts: Set<string> = new Set<string>();
  for (const id of courts) {
    if (CATALOGUE_IDS.includes(id)) {
      distinctCourts.add(id);
    }
  }
  const pairs: Set<string> = new Set<string>();
  for (const w of windows) {
    if (windowFieldProblems(w) === 0) {
      for (let hour: number = w.hourStart; hour < w.hourEnd; hour += 1) {
        pairs.add(`${w.day}/${hour}`);
      }
    }
  }
  return distinctCourts.size * pairs.size;
}

/** A number as a whole token, so "2" doesn't match inside "22". */
function mentionsNumber(detail: string, n: number): boolean {
  return new RegExp(`(^|\\D)${n}(\\D|$)`).test(detail);
}

function expectedProblems(c: Case): Problem[] {
  const { input } = c;
  const problems: Problem[] = [];

  // R5.8: non-empty, ≤ 254 characters, no whitespace, exactly one "@" with text on both sides.
  let ats = 0;
  for (const ch of input.email) {
    if (ch === "@") {
      ats += 1;
    }
  }
  const at: number = input.email.indexOf("@");
  const emailOk: boolean =
    input.email.length >= 1 &&
    input.email.length <= 254 &&
    !/\s/.test(input.email) &&
    ats === 1 &&
    at > 0 &&
    at < input.email.length - 1;
  if (!emailOk) {
    problems.push({ kind: "email", matches: (d: string) => /\bemail\b/.test(d) });
  }

  // R5.9: when given, 1–256 characters after trimming.
  if (input.name !== undefined) {
    const trimmed: number = input.name.trim().length;
    if (trimmed < 1 || trimmed > 256) {
      problems.push({ kind: "name", matches: (d: string) => /\bname\b/.test(d) });
    }
  }

  // R5.2, R5.4, R5.5: each distinct bad ID once, each repeated ID once, then the count against the cap.
  if (input.courts.length === 0) {
    problems.push({ kind: "emptyCourts", matches: (d: string) => /\bcourts\b/.test(d) });
  }
  const seen: string[] = [];
  const repeated: string[] = [];
  for (const id of input.courts) {
    if (seen.includes(id)) {
      if (!repeated.includes(id)) {
        repeated.push(id);
      }
      continue;
    }
    seen.push(id);
    if (!isWellFormedCourtId(id)) {
      problems.push({ kind: "malformedCourt", matches: (d: string) => d.includes(id) });
    } else if (!CATALOGUE_IDS.includes(id)) {
      problems.push({ kind: "unknownCourt", matches: (d: string) => d.includes(id) });
    }
  }
  for (const id of repeated) {
    problems.push({ kind: "repeatedCourt", matches: (d: string) => d.includes(id) });
  }
  if (input.courts.length > c.maxCourts) {
    const count: number = input.courts.length;
    problems.push({
      kind: "tooManyCourts",
      matches: (d: string) => mentionsNumber(d, count) && mentionsNumber(d, c.maxCourts),
    });
  }

  // R5.3, R5.6, R5.7: each failing field of a window, by index; each overlapping pair of valid windows, by both.
  if (input.windows.length === 0) {
    problems.push({ kind: "emptyWindows", matches: (d: string) => /\bwindows\b/.test(d) });
  }
  const valid: { readonly index: number; readonly w: WindowLiteral }[] = [];
  input.windows.forEach((w: WindowLiteral, index: number) => {
    const fieldProblems: number = windowFieldProblems(w);
    for (let k = 0; k < fieldProblems; k += 1) {
      problems.push({ kind: "badWindow", matches: (d: string) => d.includes(`windows[${index}]`) });
    }
    if (fieldProblems === 0) {
      valid.push({ index, w });
    }
  });
  for (let i = 0; i < valid.length; i += 1) {
    for (let j: number = i + 1; j < valid.length; j += 1) {
      const a = valid[i];
      const b = valid[j];
      if (a && b && a.w.day === b.w.day && a.w.hourStart < b.w.hourEnd && b.w.hourStart < a.w.hourEnd) {
        problems.push({
          kind: "overlap",
          matches: (d: string) => d.includes(`windows[${a.index}]`) && d.includes(`windows[${b.index}]`),
        });
      }
    }
  }

  // R5.10: only once everything above holds.
  if (problems.length === 0) {
    const rows: number = rowCount(input.courts, input.windows);
    if (rows > c.maxSubscriptionRows) {
      problems.push({
        kind: "rowCap",
        matches: (d: string) => mentionsNumber(d, rows) && mentionsNumber(d, c.maxSubscriptionRows),
      });
    }
  }
  return problems;
}

/**
 * Whether each problem can be paired with a different detail that reports it (bipartite matching by augmenting
 * paths). Checking each problem against any detail would let one detail stand in for two problems.
 */
function eachProblemHasItsOwnDetail(problems: readonly Problem[], details: readonly string[]): boolean {
  const owner: number[] = details.map(() => -1);
  const assign = (p: number, visited: boolean[]): boolean => {
    for (let d = 0; d < details.length; d += 1) {
      if (!visited[d] && problems[p]?.matches(details[d] ?? "")) {
        visited[d] = true;
        const current: number = owner[d] ?? -1;
        if (current === -1 || assign(current, visited)) {
          owner[d] = p;
          return true;
        }
      }
    }
    return false;
  };
  return problems.every((_: Problem, p: number) => assign(p, details.map(() => false)));
}

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

function policyOf(c: Case): PreferencePolicy {
  return { catalogue: CATALOGUE, maxCourts: c.maxCourts, maxSubscriptionRows: c.maxSubscriptionRows };
}

function create(c: Case): Preferences {
  const { input } = c;
  return Preferences.create(
    {
      userId: UserId.of(input.userId),
      email: input.email,
      name: input.name,
      courts: input.courts,
      windows: input.windows,
      active: input.active,
    },
    policyOf(c),
  );
}

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

/** R5.1's window order, by a plain comparator on the literals. */
function sortedWindows(windows: readonly WindowLiteral[]): WindowLiteral[] {
  return [...windows].sort((a: WindowLiteral, b: WindowLiteral) =>
    a.day !== b.day ? a.day - b.day : a.hourStart - b.hourStart,
  );
}

interface Fields {
  readonly userId: string;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly string[];
  readonly windows: readonly WindowLiteral[];
  readonly active: boolean;
}

function fieldsOf(p: Preferences): Fields {
  return {
    userId: p.userId.value,
    email: p.email,
    name: p.name,
    courts: p.courts.map((id: CourtId): string => id.value),
    windows: p.windows.map((w: DayTimeWindow): WindowLiteral => ({ day: w.day, hourStart: w.hourStart, hourEnd: w.hourEnd })),
    active: p.active,
  };
}

function keyStrings(p: Preferences): string[] {
  return p.subscriptionKeys().map((k: CourtDayHour): string => k.toString());
}

/** Problems restore also checks (R6.2); unknown courts and the caps are create-only. */
const STRUCTURAL: readonly ProblemKind[] = ["email", "name", "emptyCourts", "repeatedCourt", "emptyWindows", "overlap"];
/** Inputs restore's typed props can't hold at all: a malformed CourtId or an invalid DayTimeWindow. */
const UNREPRESENTABLE: readonly ProblemKind[] = ["malformedCourt", "badWindow"];

// ---------------------------------------------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------------------------------------------

describe("Feature: 03-domain-model, Property 5: Preference validation accepts exactly the valid inputs", () => {
  it("R5.1–R5.11 create succeeds exactly when every rule holds, and otherwise gives one detail per broken rule", async () => {
    await fc.assert(
      fc.property(caseArb, (c: Case): void => {
        const problems: Problem[] = expectedProblems(c);
        const kinds: ProblemKind[] = problems.map((p: Problem) => p.kind);

        // The generator and the oracle agree on what was injected. rowCap is only checked when nothing else fails
        // (R5.10), so it's expected only when it was injected alone.
        for (const defect of c.applied) {
          if (defect !== "rowCap" || c.applied.length === 1) {
            expect(kinds).toContain(defect);
          }
        }

        const error: unknown = thrownBy(() => create(c));
        if (problems.length === 0) {
          expect(error).toBeUndefined();
          const created: Preferences = create(c);
          // R5.1: the input's fields, courts in input order, windows sorted by day then hourStart.
          expect(fieldsOf(created)).toEqual({
            userId: c.input.userId,
            email: c.input.email,
            name: c.input.name,
            courts: c.input.courts,
            windows: sortedWindows(c.input.windows),
            active: c.input.active,
          });
          return;
        }
        expect(error).toBeInstanceOf(ValidationError);
        const details: readonly string[] = (error as ValidationError).details;
        // R5.11: one detail per broken rule, each naming what broke, and nothing extra.
        expect(details).toHaveLength(problems.length);
        expect(eachProblemHasItsOwnDetail(problems, details)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it("R6.1 restore reads back what create accepted; restore applies only the structural rules (R6.2)", async () => {
    await fc.assert(
      fc.property(caseArb, (c: Case): void => {
        const kinds: ProblemKind[] = expectedProblems(c).map((p: Problem) => p.kind);

        if (kinds.length === 0) {
          // R6.1: same fields and the same subscription keys after a round trip through restore.
          const created: Preferences = create(c);
          const restored: Preferences = Preferences.restore({
            userId: created.userId,
            email: created.email,
            name: created.name,
            courts: created.courts,
            windows: created.windows,
            active: created.active,
          });
          expect(fieldsOf(restored)).toEqual(fieldsOf(created));
          expect(keyStrings(restored)).toEqual(keyStrings(created));
          return;
        }
        if (kinds.some((k: ProblemKind) => UNREPRESENTABLE.includes(k))) {
          return;
        }
        // Every court and window is well-formed, so the input can be passed to restore as typed props.
        const restore = (): Preferences =>
          Preferences.restore({
            userId: UserId.of(c.input.userId),
            email: c.input.email,
            name: c.input.name,
            courts: c.input.courts.map((id: string): CourtId => CourtId.of(id)),
            windows: c.input.windows.map((w: WindowLiteral): DayTimeWindow => DayTimeWindow.of(w)),
            active: c.input.active,
          });
        if (kinds.some((k: ProblemKind) => STRUCTURAL.includes(k))) {
          expect(thrownBy(restore)).toBeInstanceOf(ValidationError);
        } else {
          // Only unknown courts or caps broken: restore accepts and keeps the courts in input order.
          expect(fieldsOf(restore()).courts).toEqual(c.input.courts);
        }
      }),
      { numRuns: RUNS },
    );
  });
});
