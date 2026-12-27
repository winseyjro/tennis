import type { Court } from "../../domain/courts/Court";
import type { LondonDate } from "../../domain/shared/LondonDate";
import type { CourtSlot } from "../../domain/slots/CourtSlot";

/** One booking system's availability source (Better in S02). */
export interface BookingProvider {
  /**
   * Open (bookable) slots only, for one court and one London date. Throws on transport or format errors.
   * Takes the catalogue Court, not an ID, so the adapter gets its venue without a second lookup (D6).
   */
  fetchAvailability(court: Court, date: LondonDate): Promise<readonly CourtSlot[]>;
}
