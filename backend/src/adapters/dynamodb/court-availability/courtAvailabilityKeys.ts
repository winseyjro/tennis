import { CourtId } from "../../../domain/courts/CourtId";
import { ValidationError } from "../../../domain/shared/errors";
import { LondonDate } from "../../../domain/shared/LondonDate";
import type { SlotId } from "../../../domain/slots/SlotId";

// The only place the CourtAvailability key formats are written (SOFTWARE_ARCHITECTURE.md §6.1). "#" is safe as the
// separator because neither a court ID nor a date can contain it.
const SEPARATOR: string = "#";

/** The partition key of one court-day: "highbury-tennis#2026-12-27". */
export function courtDate(courtId: CourtId, date: LondonDate): string {
  return `${courtId.value}${SEPARATOR}${date.toString()}`;
}

/** Reads a partition key back. Throws ValidationError for anything `courtDate` can't have built. */
export function parseCourtDate(value: string): { courtId: CourtId; date: LondonDate } {
  const parts: string[] = value.split(SEPARATOR);
  if (parts.length !== 2) {
    throw new ValidationError(`Invalid courtDate ${JSON.stringify(value)}: expected <courtId>#<YYYY-MM-DD>`);
  }
  const [courtId, date] = parts as [string, string];
  try {
    return { courtId: CourtId.of(courtId), date: LondonDate.parse(date) };
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      throw new ValidationError(`Invalid courtDate ${JSON.stringify(value)}: ${error.message}`, error.details);
    }
    throw error;
  }
}

/** The item key of one slot. */
export function primaryKey(id: SlotId): { courtDate: string; startTime: string } {
  return { courtDate: courtDate(id.courtId, id.date), startTime: id.startTime };
}
