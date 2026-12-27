import type { CourtId } from "../../domain/courts/CourtId";
import type { LondonDate } from "../../domain/shared/LondonDate";
import type { CourtSlot } from "../../domain/slots/CourtSlot";

/** Stored court slots (the CourtAvailability table). S02 needs AP-01 and AP-02 only. */
export interface SlotRepository {
  /** AP-01: every stored slot for one court-day, any order. */
  listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-02: create or replace one slot; `at` becomes updatedAt (D6). */
  save(slot: CourtSlot, at: Date): Promise<void>;
  // listOpenForCourtDay (AP-06) arrives in S06, close (AP-03) in S05.
}
