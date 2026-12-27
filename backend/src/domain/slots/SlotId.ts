import { CourtId } from "../courts/CourtId";
import { ValidationError } from "../shared/errors";
import { LondonDate } from "../shared/LondonDate";

// Zero-padded 24-hour HH:mm. The start time is the stored sort key and part of the dedupe key, so only one spelling
// of each time is allowed ("9:00" and "09:00" would otherwise be two slots).
const START_TIME: RegExp = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Identifies one slot: a court, a London date and a start time. */
export class SlotId {
  private constructor(
    readonly courtId: CourtId,
    readonly date: LondonDate,
    readonly startTime: string,
  ) { }

  /** startTime is HH:mm, 00:00–23:59. Throws ValidationError otherwise. */
  static of(courtId: CourtId, date: LondonDate, startTime: string): SlotId {
    if (!START_TIME.test(startTime)) {
      throw new ValidationError(`Invalid start time ${JSON.stringify(startTime)}: expected HH:mm from 00:00 to 23:59`);
    }
    return new SlotId(courtId, date, startTime);
  }

  /**
   * Inverse of toString ("highbury-tennis#2026-12-27#10:00"). S04's NotificationHistory mapper reads stored slotIds
   * with it, so the format stays defined in one place. Throws ValidationError.
   */
  static parse(value: string): SlotId {
    // Court IDs, dates and start times can't contain "#", so a valid ID has exactly three parts.
    const parts: readonly string[] = value.split("#");
    const [court, date, startTime] = parts;
    if (parts.length !== 3 || court === undefined || date === undefined || startTime === undefined) {
      throw new ValidationError(
        `Invalid slot ID ${JSON.stringify(value)}: expected <courtId>#<YYYY-MM-DD>#<HH:mm>`,
      );
    }
    return SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime);
  }

  /** The hour of startTime, 0–23: "10:30" → 10. The one place a start time becomes an hour (D4). */
  startHour(): number {
    // startTime passed START_TIME in of(), so its first two characters are a zero-padded hour.
    return Number(this.startTime.slice(0, 2));
  }

  equals(other: SlotId): boolean {
    return this.courtId.equals(other.courtId) && this.date.equals(other.date) && this.startTime === other.startTime;
  }

  /** "highbury-tennis#2026-12-27#10:00", the dedupe key used later in NotificationHistory. */
  toString(): string {
    return `${this.courtId.toString()}#${this.date.toString()}#${this.startTime}`;
  }
}
