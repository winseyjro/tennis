import type { SlotRepository } from "../../src/application/ports/SlotRepository";
import type { CourtId } from "../../src/domain/courts/CourtId";
import type { LondonDate } from "../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../src/domain/slots/CourtSlot";

export interface SavedSlot {
  readonly slot: CourtSlot;
  readonly at: Date;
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
  private readonly journal: string[];
  private readonly slots: Map<string, CourtSlot> = new Map<string, CourtSlot>();

  constructor(options: InMemorySlotRepositoryOptions = {}) {
    this.journal = options.journal ?? [];
    for (const slot of options.initial ?? []) {
      this.slots.set(slot.id.toString(), slot);
    }
  }

  // Not `async`, and the journal entry is pushed before returning, so it is recorded at call time; subclasses in tests
  // override this method to inject failures.
  listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    this.journal.push(`list ${courtId.value} ${date.toString()}`);
    const day: CourtSlot[] = [...this.slots.values()].filter(
      (slot: CourtSlot) => slot.id.courtId.equals(courtId) && slot.id.date.equals(date),
    );
    return Promise.resolve(day);
  }

  save(slot: CourtSlot, at: Date): Promise<void> {
    this.journal.push(`save ${slot.id.toString()}`);
    this.saves.push({ slot, at });
    // Replaces any stored slot with the same SlotId, as PutItem does (AP-02).
    this.slots.set(slot.id.toString(), slot);
    return Promise.resolve();
  }
}
