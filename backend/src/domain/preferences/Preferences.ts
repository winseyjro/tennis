import type { CourtCatalogue } from "../courts/CourtCatalogue";
import { CourtId } from "../courts/CourtId";
import { ValidationError } from "../shared/errors";
import type { UserId } from "../shared/UserId";
import type { SlotId } from "../slots/SlotId";
import { CourtDayHour } from "./CourtDayHour";
import { DayTimeWindow, type DayTimeWindowProps } from "./DayTimeWindow";

/**
 * What a user submits plus the identity fields from their token, before validation. Courts are strings, so every
 * bad ID is reported at once rather than failing on the first CourtId.of.
 */
export interface PreferencesInput {
  readonly userId: UserId;
  readonly email: string;
  readonly name?: string;
  readonly courts: readonly string[];
  readonly windows: readonly DayTimeWindowProps[];
  readonly active: boolean;
}

/**
 * Rules that depend on configuration, passed in so the domain holds no values (D10). S07 supplies the caps from
 * config; they aren't validated here because they come from the deployment, not from the user.
 */
export interface PreferencePolicy {
  readonly catalogue: CourtCatalogue;
  /** Integer ≥ 1. */
  readonly maxCourts: number;
  /** Integer ≥ 1: courts × distinct (day, hour) pairs, the number of CourtSubscription rows the user gets. */
  readonly maxSubscriptionRows: number;
}

/** Already-validated values, as S04's mapper rebuilds them from a stored item. */
export interface PreferencesProps {
  readonly userId: UserId;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly CourtId[];
  readonly windows: readonly DayTimeWindow[];
  readonly active: boolean;
}

const MAX_EMAIL_LENGTH: number = 254;
const MAX_NAME_LENGTH: number = 256;
const WHITESPACE: RegExp = /\s/;

/** One user's courts and day-and-time windows, and whether they want emails at all. */
export class Preferences {
  readonly userId: UserId;
  readonly email: string;
  readonly name: string | undefined;
  /** Input order, as the user listed them. */
  readonly courts: readonly CourtId[];
  /** Sorted by day, then hourStart, so equal preferences compare equal whatever order they were submitted in. */
  readonly windows: readonly DayTimeWindow[];
  readonly active: boolean;

  private constructor(props: PreferencesProps) {
    this.userId = props.userId;
    this.email = props.email;
    this.name = props.name;
    this.courts = [...props.courts];
    this.windows = [...props.windows].sort(
      (a: DayTimeWindow, b: DayTimeWindow) => a.day - b.day || a.hourStart - b.hourStart,
    );
    this.active = props.active;
  }

  /**
   * New input (SavePreferences): the structural rules plus catalogue membership, maxCourts and maxSubscriptionRows.
   * Throws ValidationError with one detail per problem, so the user can fix everything in one go (R5.11).
   */
  static create(input: PreferencesInput, policy: PreferencePolicy): Preferences {
    const details: string[] = [...identityProblems(input.email, input.name)];

    const courts: CourtId[] = [];
    if (input.courts.length === 0) {
      details.push(emptyCourtsDetail());
    }
    const seen: Set<string> = new Set<string>();
    const repeated: Set<string> = new Set<string>();
    for (const raw of input.courts) {
      if (seen.has(raw)) {
        repeated.add(raw);
        continue;
      }
      seen.add(raw);
      const courtId: CourtId | undefined = courtIdOrUndefined(raw);
      if (courtId === undefined) {
        details.push(`courts: ${JSON.stringify(raw)} is not a valid court ID`);
      } else if (policy.catalogue.find(courtId) === undefined) {
        details.push(`courts: unknown court ${JSON.stringify(raw)}`);
      } else {
        courts.push(courtId);
      }
    }
    details.push(...[...repeated].map(repeatedCourtDetail));
    if (input.courts.length > policy.maxCourts) {
      details.push(`courts: ${input.courts.length} given, at most ${policy.maxCourts} allowed`);
    }

    if (input.windows.length === 0) {
      details.push(emptyWindowsDetail());
    }
    // Indexes are kept with each valid window so an overlap is reported against what the user submitted.
    const windows: IndexedWindow[] = [];
    input.windows.forEach((props: DayTimeWindowProps, index: number) => {
      try {
        windows.push({ index, window: DayTimeWindow.of(props) });
      } catch (error: unknown) {
        // DayTimeWindow.of throws only ValidationError. A cast rather than an instanceof guard, because the guard's
        // rethrow could never run and would hold domain statement coverage under 100 % (D23).
        const problems: readonly string[] = (error as ValidationError).details;
        details.push(...problems.map((detail: string) => `windows[${index}]: ${detail}`));
      }
    });
    details.push(...overlapDetails(windows));

    // The row count is only meaningful once every court and window is valid and the court count is in range, so it
    // is checked last and only when nothing else failed (R5.10).
    if (details.length === 0) {
      const rows: number = courts.length * distinctDayHours(windows.map((w: IndexedWindow) => w.window)).length;
      if (rows > policy.maxSubscriptionRows) {
        details.push(
          `courts × hours gives ${rows} subscription rows, more than the cap of ${policy.maxSubscriptionRows}`,
        );
      }
    }

    if (details.length > 0) {
      throw new ValidationError(`Invalid preferences for user ${input.userId.toString()}`, details);
    }
    return new Preferences({
      userId: input.userId,
      email: input.email,
      name: input.name,
      courts,
      windows: windows.map((w: IndexedWindow) => w.window),
      active: input.active,
    });
  }

  /**
   * Stored data: the structural rules only (email and name shape, ≥ 1 court, ≥ 1 window, no repeated court, no
   * overlapping windows). Catalogue membership and the caps are left out, so a court later removed from the
   * catalogue or a lowered cap never makes a stored item unreadable and the user silently stops getting email (D6).
   */
  static restore(props: PreferencesProps): Preferences {
    const details: string[] = [...identityProblems(props.email, props.name)];
    if (props.courts.length === 0) {
      details.push(emptyCourtsDetail());
    }
    const seen: Set<string> = new Set<string>();
    const repeated: Set<string> = new Set<string>();
    for (const courtId of props.courts) {
      if (seen.has(courtId.value)) {
        repeated.add(courtId.value);
      }
      seen.add(courtId.value);
    }
    details.push(...[...repeated].map(repeatedCourtDetail));
    if (props.windows.length === 0) {
      details.push(emptyWindowsDetail());
    }
    details.push(...overlapDetails(props.windows.map((window: DayTimeWindow, index: number) => ({ index, window }))));
    if (details.length > 0) {
      throw new ValidationError(`Invalid stored preferences for user ${props.userId.toString()}`, details);
    }
    return new Preferences(props);
  }

  /**
   * Every court × every (day, hour) the windows cover, each once, sorted by toString. Empty when inactive, so
   * SyncSubscriptions removes a paused user's rows with no active branch of its own (D7).
   */
  subscriptionKeys(): readonly CourtDayHour[] {
    if (!this.active) {
      return [];
    }
    const pairs: readonly DayHour[] = distinctDayHours(this.windows);
    const keys: CourtDayHour[] = this.courts.flatMap((courtId: CourtId) =>
      pairs.map((pair: DayHour) => CourtDayHour.of(courtId, pair.day, pair.hour)),
    );
    // Plain code-unit order, not localeCompare, so the order is the same in every process locale.
    return keys
      .map((key: CourtDayHour) => ({ key, text: key.toString() }))
      .sort((a: KeyText, b: KeyText) => Number(a.text > b.text) - Number(a.text < b.text))
      .map((entry: KeyText) => entry.key);
  }

  /**
   * Active, the slot's court is one of `courts`, and some window contains it. Uses the same DayTimeWindow.contains
   * rule as the keys come from, so this is true exactly when subscriptionKeys() holds CourtDayHour.fromSlot(slotId)
   * and the stream handler's AP-04 lookup and the notifier can't disagree (Property 3).
   */
  wants(slotId: SlotId): boolean {
    return (
      this.active &&
      this.courts.some((courtId: CourtId) => courtId.equals(slotId.courtId)) &&
      this.windows.some((window: DayTimeWindow) => window.contains(slotId))
    );
  }

  /**
   * True when `other` watches the same courts (as a set), the same (day, hour) pairs and has the same active flag.
   * Email and name aren't choices. Windows compare by their distinct pairs, so a reordered or split list that covers
   * the same hours is the same choice (S19 R1.6).
   */
  sameChoicesAs(other: Preferences): boolean {
    if (this.active !== other.active) {
      return false;
    }
    const courts: ReadonlySet<string> = new Set<string>(this.courts.map((courtId: CourtId) => courtId.value));
    const otherCourts: ReadonlySet<string> = new Set<string>(other.courts.map((courtId: CourtId) => courtId.value));
    return sameMembers(courts, otherCourts) && sameMembers(dayHourTexts(this.windows), dayHourTexts(other.windows));
  }

  /** The same preferences with active false: how a user stops emails without losing their choices. */
  pause(): Preferences {
    return new Preferences({ ...this, active: false });
  }
}

function dayHourTexts(windows: readonly DayTimeWindow[]): ReadonlySet<string> {
  return new Set<string>(distinctDayHours(windows).map((pair: DayHour) => `${pair.day}#${pair.hour}`));
}
function sameMembers(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((member: string) => b.has(member));
}
interface IndexedWindow {
  readonly index: number;
  readonly window: DayTimeWindow;
}

interface DayHour {
  readonly day: number;
  readonly hour: number;
}

interface KeyText {
  readonly key: CourtDayHour;
  readonly text: string;
}

/** The email and name rules, shared by create and restore. At most one detail per field. */
function identityProblems(email: string, name: string | undefined): string[] {
  const details: string[] = [];
  const parts: readonly string[] = email.split("@");
  if (
    email.length === 0 ||
    email.length > MAX_EMAIL_LENGTH ||
    WHITESPACE.test(email) ||
    parts.length !== 2 ||
    parts.some((part: string) => part.length === 0)
  ) {
    details.push(
      `email must be 1-${MAX_EMAIL_LENGTH} characters with no whitespace and exactly one "@" with text on both sides`,
    );
  }
  if (name !== undefined) {
    const length: number = name.trim().length;
    if (length < 1 || length > MAX_NAME_LENGTH) {
      details.push(`name must be 1-${MAX_NAME_LENGTH} characters after trimming, got ${length}`);
    }
  }
  return details;
}

function emptyCourtsDetail(): string {
  // An empty list used to mean "all courts" in legacy; DATA_MODEL.md §3.1 drops that (D8).
  return "courts must list at least one court";
}

function emptyWindowsDetail(): string {
  // A user with no windows can never be notified; active: false is the way to pause (D8).
  return "windows must list at least one day-time window";
}

function repeatedCourtDetail(courtId: string): string {
  return `courts: ${JSON.stringify(courtId)} is repeated`;
}

/** CourtId.of without the throw, so create can collect every malformed ID. CourtId.of throws only ValidationError. */
function courtIdOrUndefined(raw: string): CourtId | undefined {
  try {
    return CourtId.of(raw);
  } catch {
    return undefined;
  }
}

/** One detail per overlapping pair on the same day, naming both indexes (D9). */
function overlapDetails(windows: readonly IndexedWindow[]): string[] {
  const details: string[] = [];
  windows.forEach((a: IndexedWindow, i: number) => {
    for (const b of windows.slice(i + 1)) {
      if (a.window.overlaps(b.window)) {
        details.push(
          `windows[${a.index}] and windows[${b.index}] overlap: both are on day ${a.window.day} and share an hour`,
        );
      }
    }
  });
  return details;
}

/**
 * Each (day, hour) covered by some window, once. Validated windows never overlap, so this is the plain sum of their
 * hours, but deduplicating keeps the row count and the key list right without relying on that.
 */
function distinctDayHours(windows: readonly DayTimeWindow[]): DayHour[] {
  const byText: Map<string, DayHour> = new Map<string, DayHour>(
    windows.flatMap((window: DayTimeWindow) =>
      window.hours().map((hour: number): [string, DayHour] => [`${window.day}#${hour}`, { day: window.day, hour }]),
    ),
  );
  return [...byText.values()];
}
