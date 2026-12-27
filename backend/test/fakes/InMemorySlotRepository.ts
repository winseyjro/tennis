import type { SlotRepository } from "../../src/application/ports/SlotRepository";
import type { CourtId } from "../../src/domain/courts/CourtId";
import type { LondonDate } from "../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../src/domain/slots/CourtSlot";
import type { SlotId } from "../../src/domain/slots/SlotId";

export interface SavedSlot {
  readonly slot: CourtSlot;
  readonly at: Date;
}

/** One close call (AP-03) and what it returned. */
export interface ClosedSlot {
  readonly slotId: SlotId;
  readonly at: Date;
  /** True when an open stored slot was closed; false when it was missing or already closed. */
  readonly closed: boolean;
}

export interface InMemorySlotRepositoryOptions {
  /** Shared with other fakes, so a test can check the order of calls across them. */
  readonly journal?: string[];
  /** Slots stored before the test starts. Not recorded in `saves` or the journal. */
  readonly initial?: readonly CourtSlot[];
}

/**
 * A SlotRepository held in a map keyed by SlotId, like the table's (courtDate, startTime) key. It must pass the same
 * contract suite as DynamoSlotRepository (D18), so the use-case tests that rely on it mean the same thing in AWS.
 */
export class InMemorySlotRepository implements SlotRepository {
  /** Every save call, in call order. */
  readonly saves: SavedSlot[] = [];
  /** Every close call, in call order, including the ones that changed nothing. */
  readonly closes: ClosedSlot[] = [];
  private readonly journal: string[];
  private readonly slots: Map<string, CourtSlot> = new Map<string, CourtSlot>();

  constructor(options: InMemorySlotRepositoryOptions = {}) {
    this.journal = options.journal ?? [];
    for (const slot of options.initial ?? []) {
      this.slots.set(slot.id.toString(), slot);
    }
  }

  // Not `async`, and the journal entry is pushed before returning, so it is recorded at call time; subclasses in tests
  // override these methods to inject failures.
  listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    this.journal.push(`list ${courtId.value} ${date.toString()}`);
    return Promise.resolve(this.courtDay(courtId, date));
  }

  listOpenForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    this.journal.push(`list-open ${courtId.value} ${date.toString()}`);
    // AP-06 is the AP-01 query with FilterExpression available = true (DATA_MODEL.md §4), so the same court-day here.
    return Promise.resolve(this.courtDay(courtId, date).filter((slot: CourtSlot) => slot.isOpen));
  }

  save(slot: CourtSlot, at: Date): Promise<void> {
    this.journal.push(`save ${slot.id.toString()}`);
    this.saves.push({ slot, at });
    // Replaces any stored slot with the same SlotId, as PutItem does (AP-02).
    this.slots.set(slot.id.toString(), slot);
    return Promise.resolve();
  }

  close(slotId: SlotId, at: Date): Promise<boolean> {
    this.journal.push(`close ${slotId.toString()}`);
    const stored: CourtSlot | undefined = this.slots.get(slotId.toString());
    // Only an open stored slot changes, as AP-03's `attribute_exists(courtDate) AND available = :true` condition
    // allows; a missing slot is never created (rule 4).
    const closed: boolean = stored?.isOpen === true;
    if (stored !== undefined && closed) {
      this.slots.set(slotId.toString(), stored.close());
    }
    this.closes.push({ slotId, at, closed });
    return Promise.resolve(closed);
  }

  private courtDay(courtId: CourtId, date: LondonDate): CourtSlot[] {
    return [...this.slots.values()].filter(
      (slot: CourtSlot) => slot.id.courtId.equals(courtId) && slot.id.date.equals(date),
    );
  }
}
