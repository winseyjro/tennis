import { ValidationError } from "./errors";

const STRICT_DATE: RegExp = /^(\d{4})-(\d{2})-(\d{2})$/;

// Built once: constructing an Intl.DateTimeFormat is far slower than formatting with one.
const LONDON_PARTS: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** 0 = Sunday … 6 = Saturday (DATA_MODEL.md conventions, and JavaScript's getUTCDay order). */
export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** True exactly for the integers 0 to 6. */
export function isDayOfWeek(value: number): value is DayOfWeek {
  return Number.isInteger(value) && value >= 0 && value <= 6;
}

/**
 * A calendar date in Europe/London. It holds no time or zone: once the London date of an instant is known, date
 * arithmetic is plain calendar arithmetic, which is why it is done in UTC below (UTC has no 23- or 25-hour days).
 */
export class LondonDate {
  private constructor(
    private readonly year: number,
    private readonly month: number,
    private readonly day: number,
  ) { }

  /** Strict YYYY-MM-DD that exists in the calendar. Throws ValidationError otherwise. */
  static parse(value: string): LondonDate {
    const match: RegExpExecArray | null = STRICT_DATE.exec(value);
    if (match === null) {
      throw new ValidationError(`Invalid date ${JSON.stringify(value)}: expected YYYY-MM-DD`);
    }
    const year: number = Number(match[1]);
    const month: number = Number(match[2]);
    const day: number = Number(match[3]);
    // A date that doesn't exist (2026-02-30) rolls over into another one, so compare after the round trip.
    const date: LondonDate = LondonDate.fromUtc(utcDate(year, month, day));
    if (date.year !== year || date.month !== month || date.day !== day) {
      throw new ValidationError(`Invalid date ${JSON.stringify(value)}: no such calendar date`);
    }
    return date;
  }

  /** The calendar date in Europe/London at instant `now`. */
  static today(now: Date): LondonDate {
    const parts: Intl.DateTimeFormatPart[] = LONDON_PARTS.formatToParts(now);
    const part = (type: Intl.DateTimeFormatPartTypes): number =>
      Number(parts.find((p: Intl.DateTimeFormatPart) => p.type === type)?.value);
    return new LondonDate(part("year"), part("month"), part("day"));
  }

  private static fromUtc(date: Date): LondonDate {
    return new LondonDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }

  /** n consecutive dates starting with this one: next(7) = this, this+1, …, this+6. n must be an integer ≥ 1. */
  next(n: number): readonly LondonDate[] {
    if (!Number.isInteger(n) || n < 1) {
      throw new ValidationError(`next(n) needs an integer n >= 1, got ${n}`);
    }
    return Array.from({ length: n }, (_: unknown, i: number) => this.plusDays(i));
  }

  plusDays(n: number): LondonDate {
    if (!Number.isInteger(n)) {
      throw new ValidationError(`plusDays(n) needs an integer n, got ${n}`);
    }
    // Date normalises an out-of-range day into the right month and year.
    return LondonDate.fromUtc(utcDate(this.year, this.month, this.day + n));
  }

  /**
   * The weekday of this calendar date. Calendar arithmetic in UTC on the stored year, month and day, with no time
   * zone lookup, so a clock change can't move it (D5).
   */
  dayOfWeek(): DayOfWeek {
    // getUTCDay is 0–6 for any valid Date, and every LondonDate is a valid calendar date, so the cast can't lie.
    return utcDate(this.year, this.month, this.day).getUTCDay() as DayOfWeek;
  }

  equals(other: LondonDate): boolean {
    return this.year === other.year && this.month === other.month && this.day === other.day;
  }

  /** YYYY-MM-DD */
  toString(): string {
    return `${pad(this.year, 4)}-${pad(this.month, 2)}-${pad(this.day, 2)}`;
  }
}

function utcDate(year: number, month: number, day: number): Date {
  // setUTCFullYear rather than Date.UTC, which maps years 0–99 to 1900–1999.
  const date: Date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}
