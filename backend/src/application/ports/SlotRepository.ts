import type { CourtId } from "../../domain/courts/CourtId";
import type { LondonDate } from "../../domain/shared/LondonDate";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotId } from "../../domain/slots/SlotId";

/**
 * Stored court slots (the CourtAvailability table), one method per access pattern (SOFTWARE_ARCHITECTURE.md §6.2
 * rule 1). Until S04 implements AP-03 and AP-06 in DynamoDB, the deployed adapter and the worker's use case depend
 * only on Pick<SlotRepository, "listForCourtDay" | "save"> (S03 D13).
 */
export interface SlotRepository {
  /** AP-01: every stored slot for one court-day, any order. */
  listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-06: the open stored slots for one court-day, any order. The notifier reads these (NotifyUser). */
  listOpenForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-02: create or replace one slot; `at` becomes updatedAt (D6). */
  save(slot: CourtSlot, at: Date): Promise<void>;
  /**
   * AP-03: mark a stored open slot closed, keeping its other fields; `at` becomes updatedAt. Resolves true when it
   * closed one, and false with nothing written when the slot is missing or already closed (§6.2 rule 4: a failed
   * guard is a result, not an exception).
   */
  close(slotId: SlotId, at: Date): Promise<boolean>;
}
