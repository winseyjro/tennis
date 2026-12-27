import { ValidationError } from "../shared/errors";
import { type DayOfWeek, isDayOfWeek } from "../shared/LondonDate";
import type { SlotId } from "../slots/SlotId";

/** A window as submitted or stored, before validation. */
export interface DayTimeWindowProps {
  readonly day: number;
  readonly hourStart: number;
  readonly hourEnd: number;
}

/**
 * A day of the week and a range of London wall-clock start hours. hourEnd is exclusive (D3), so { 6, 10, 14 } covers
 * slots starting 10:00 to 13:59, and hourEnd 24 is what lets a window include a 23:00 start.
 */
export class DayTimeWindow {
  private constructor(
    readonly day: DayOfWeek,
    readonly hourStart: number,
    readonly hourEnd: number,
  ) {}

  /**
   * Integers with 0 ≤ day ≤ 6 and 0 ≤ hourStart < hourEnd ≤ 24 (DATA_MODEL.md AP-10). Throws ValidationError with
   * one detail per failing field, so Preferences.create can report every problem at once.
   */
  static of(props: DayTimeWindowProps): DayTimeWindow {
    const { hourStart, hourEnd } = props;
    const day: DayOfWeek | undefined = isDayOfWeek(props.day) ? props.day : undefined;
    const details: string[] = [];
    if (day === undefined) {
      details.push(`day must be an integer from 0 (Sunday) to 6 (Saturday), got ${props.day}`);
    }
    const startOk: boolean = isIntegerIn(hourStart, 0, 23);
    if (!startOk) {
      details.push(`hourStart must be an integer from 0 to 23, got ${hourStart}`);
    }
    const endOk: boolean = isIntegerIn(hourEnd, 1, 24);
    if (!endOk) {
      details.push(`hourEnd must be an integer from 1 to 24, got ${hourEnd}`);
    }
    // Only compared when both hours are valid on their own, so one bad hour gives one detail rather than two.
    if (startOk && endOk && hourStart >= hourEnd) {
      details.push(`hourStart must be less than hourEnd (hourEnd is exclusive), got ${hourStart} and ${hourEnd}`);
    }
    if (day === undefined || details.length > 0) {
      throw new ValidationError(`Invalid day-time window ${JSON.stringify(props)}`, details);
    }
    return new DayTimeWindow(day, hourStart, hourEnd);
  }

  /**
   * The slot's London weekday is `day` and its start hour is in [hourStart, hourEnd). Both come from the slot's
   * calendar date and wall-clock start time, so a clock change can't move a slot between windows (D4, D5).
   */
  contains(slotId: SlotId): boolean {
    const hour: number = slotId.startHour();
    return slotId.date.dayOfWeek() === this.day && this.hourStart <= hour && hour < this.hourEnd;
  }

  /** hourStart, hourStart + 1, …, hourEnd − 1: the hours Preferences turns into subscription keys. */
  hours(): readonly number[] {
    return Array.from({ length: this.hourEnd - this.hourStart }, (_: unknown, i: number) => this.hourStart + i);
  }

  /** Same day and at least one hour in common. Adjacent windows (10–12, 12–14) share no hour, so don't overlap. */
  overlaps(other: DayTimeWindow): boolean {
    return this.day === other.day && this.hourStart < other.hourEnd && other.hourStart < this.hourEnd;
  }
}

function isIntegerIn(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}
