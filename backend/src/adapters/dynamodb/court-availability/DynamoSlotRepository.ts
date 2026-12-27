import type { SlotRepository } from "../../../application/ports/SlotRepository";
import type { CourtId } from "../../../domain/courts/CourtId";
import type { LondonDate } from "../../../domain/shared/LondonDate";
import type { CourtSlot } from "../../../domain/slots/CourtSlot";
import type { DynamoTable } from "../DynamoTable";
import { courtDate } from "./courtAvailabilityKeys";
import { toDomain, toItem } from "./courtAvailabilityMapper";

/**
 * The SlotRepository port on the CourtAvailability table (DATA_MODEL.md §3.3, §4). One method per access pattern
 * (rule 1); attribute names live in the item schema and mapper, the key format in courtAvailabilityKeys.
 *
 * Implements only AP-01 and AP-02 for now: S04 adds listOpenForCourtDay (AP-06) and close (AP-03) and restores
 * `implements SlotRepository` (S03 D13). Nothing deployed calls the other two before then.
 */
export class DynamoSlotRepository implements Pick<SlotRepository, "listForCourtDay" | "save"> {
  constructor(private readonly table: DynamoTable) {}

  /**
   * AP-01: every stored slot for one court-day. A key-condition Query on the partition only, so neighbouring
   * court-days can't leak in. Eventually consistent, as DATA_MODEL.md §2 specifies: the worker never reads a write
   * it made in the same run. Every item is parsed (rule 3), so one bad item fails the whole read.
   */
  async listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    const items: Record<string, unknown>[] = await this.table.queryAll({
      KeyConditionExpression: "courtDate = :courtDate",
      ExpressionAttributeValues: { ":courtDate": courtDate(courtId, date) },
    });
    return items.map((item: Record<string, unknown>) => toDomain(item));
  }

  /** AP-02: create or replace one slot with a plain PutItem; DATA_MODEL.md §4 gives AP-02 no write guard (D14). */
  async save(slot: CourtSlot, at: Date): Promise<void> {
    await this.table.put({ ...toItem(slot, at) });
  }
}
