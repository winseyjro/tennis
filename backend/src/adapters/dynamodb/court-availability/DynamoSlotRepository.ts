import type { SlotRepository } from "../../../application/ports/SlotRepository";
import type { CourtId } from "../../../domain/courts/CourtId";
import type { LondonDate } from "../../../domain/shared/LondonDate";
import type { CourtSlot } from "../../../domain/slots/CourtSlot";
import type { SlotId } from "../../../domain/slots/SlotId";
import type { DynamoTable } from "../DynamoTable";
import { courtDate, primaryKey } from "./courtAvailabilityKeys";
import { toDomain, toItem } from "./courtAvailabilityMapper";

/**
 * The SlotRepository port on the CourtAvailability table (DATA_MODEL.md §3.3, §4). One method per access pattern
 * (rule 1); attribute names live in the item schema and mapper, the key format in courtAvailabilityKeys.
 */
export class DynamoSlotRepository implements SlotRepository {
  constructor(private readonly table: DynamoTable) { }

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

  /**
   * AP-06: the open slots of one court-day. The filter runs after the key condition, so closed slots still cost
   * read capacity; a court-day partition is under 10 KB, so DATA_MODEL.md §6 prefers that to a GSI doubling slot
   * writes. Every item is parsed (rule 3).
   */
  async listOpenForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    const items: Record<string, unknown>[] = await this.table.queryAll({
      KeyConditionExpression: "courtDate = :courtDate",
      FilterExpression: "available = :true",
      ExpressionAttributeValues: { ":courtDate": courtDate(courtId, date), ":true": true },
    });
    return items.map((item: Record<string, unknown>) => toDomain(item));
  }

  /** AP-02: create or replace one slot with a plain PutItem; DATA_MODEL.md §4 gives AP-02 no write guard (D14). */
  async save(slot: CourtSlot, at: Date): Promise<void> {
    await this.table.put({ ...toItem(slot, at) });
  }

  /**
   * AP-03: mark one stored open slot closed. `attribute_exists` stops the update from creating a bare item for a
   * slot TTL has already deleted, and `available = :true` makes closing a closed slot a no-op that leaves
   * `updatedAt` alone. Only `available` and `updatedAt` change, as `CourtSlot.close()` does.
   */
  async close(slotId: SlotId, at: Date): Promise<boolean> {
    return this.table.update({
      Key: primaryKey(slotId),
      UpdateExpression: "SET available = :false, updatedAt = :now",
      ConditionExpression: "attribute_exists(courtDate) AND available = :true",
      ExpressionAttributeValues: { ":false": false, ":now": at.toISOString(), ":true": true },
    });
  }
}
