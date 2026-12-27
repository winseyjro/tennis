import { CourtId } from "../courts/CourtId";
import { ValidationError } from "../shared/errors";
import { type DayOfWeek, isDayOfWeek } from "../shared/LondonDate";
import type { SlotId } from "../slots/SlotId";

// Only toString's own spelling: a single digit 0–6, and 0–23 with no leading zero, sign, exponent or space. Number()
// would accept "09", "+1" and "1e1", and each would be a second string for an existing key, so a second
// subscription row for the same court-day-hour.
const DAY_PART: RegExp = /^[0-6]$/;
const HOUR_PART: RegExp = /^(?:\d|1\d|2[0-3])$/;

/** The AP-04 subscription key: a court, a London weekday and a start hour. */
export class CourtDayHour {
  private constructor(
    readonly courtId: CourtId,
    readonly day: DayOfWeek,
    readonly hour: number,
  ) {}

  /** day an integer 0–6 (0 = Sunday), hour an integer 0–23. Throws ValidationError with one detail per bad part. */
  static of(courtId: CourtId, day: number, hour: number): CourtDayHour {
    const validDay: DayOfWeek | undefined = isDayOfWeek(day) ? day : undefined;
    const details: string[] = [];
    if (validDay === undefined) {
      details.push(`day must be an integer from 0 (Sunday) to 6 (Saturday), got ${day}`);
    }
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      details.push(`hour must be an integer from 0 to 23, got ${hour}`);
    }
    if (validDay === undefined || details.length > 0) {
      throw new ValidationError(`Invalid subscription key for court ${courtId.toString()}`, details);
    }
    return new CourtDayHour(courtId, validDay, hour);
  }

  /**
   * The key a slot is looked up by (AP-04). Uses the same SlotId.startHour() and LondonDate.dayOfWeek() as
   * DayTimeWindow.contains, so the stream handler's lookup and Preferences.wants can't disagree (D4).
   */
  static fromSlot(slotId: SlotId): CourtDayHour {
    return CourtDayHour.of(slotId.courtId, slotId.date.dayOfWeek(), slotId.startHour());
  }

  /** Inverse of toString, for S04's CourtSubscription mapper. Throws ValidationError. */
  static parse(value: string): CourtDayHour {
    // Court IDs can't contain "#", so a valid key has exactly three parts.
    const parts: readonly string[] = value.split("#");
    const [court, day, hour] = parts;
    if (
      parts.length !== 3 ||
      court === undefined ||
      day === undefined ||
      hour === undefined ||
      !DAY_PART.test(day) ||
      !HOUR_PART.test(hour)
    ) {
      throw new ValidationError(
        `Invalid subscription key ${JSON.stringify(value)}: expected <courtId>#<day 0-6>#<hour 0-23>`,
      );
    }
    return CourtDayHour.of(CourtId.of(court), Number(day), Number(hour));
  }

  equals(other: CourtDayHour): boolean {
    return this.courtId.equals(other.courtId) && this.day === other.day && this.hour === other.hour;
  }

  /**
   * "highbury-tennis#0#10": day and hour in decimal without leading zeros ("#0#9", not "#0#09"). The only place the
   * court#day#hour format is written (SOFTWARE_ARCHITECTURE.md §4).
   */
  toString(): string {
    return `${this.courtId.toString()}#${this.day}#${this.hour}`;
  }
}
