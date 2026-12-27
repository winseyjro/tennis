import { ValidationError } from "../shared/errors";
import type { CourtSlot } from "./CourtSlot";

export interface SlotDiff {
  /** Fetched slots to write with AP-02, in fetched order. */
  readonly toWrite: readonly CourtSlot[];
  /** Stored open slots with no fetched slot of the same SlotId, in stored order (the legacy worker rule). Stored
   *  slots that are already closed are left out, so AP-03 never gets a no-op. These are the stored instances, not
   *  close()d copies: S05 applies them with AP-03, and CheckCourtAvailability ignores them until then (D14). */
  readonly toClose: readonly CourtSlot[];
}

/** Compares what is stored for one court-day with what the provider returned. */
export class SlotChangeDetector {
  /** Both lists are one court-day. toWrite = fetched slots with no stored slot of the same SlotId, or whose state
   *  differs. toClose = stored open slots whose SlotId isn't fetched. Throws ValidationError if either list repeats
   *  a SlotId. */
  diff(stored: readonly CourtSlot[], fetched: readonly CourtSlot[]): SlotDiff {
    // Keyed by the SlotId string: SlotId instances aren't reference-equal across reads.
    const storedById: Map<string, CourtSlot> = new Map<string, CourtSlot>();
    for (const slot of stored) {
      const key: string = slot.id.toString();
      // A repeat would mean the repository returned two states for one slot, so there is no right one to compare.
      if (storedById.has(key)) {
        throw new ValidationError(`Stored slots repeat ${key}`);
      }
      storedById.set(key, slot);
    }

    const fetchedIds: Set<string> = new Set<string>();
    const toWrite: CourtSlot[] = [];
    for (const slot of fetched) {
      const key: string = slot.id.toString();
      // A repeat would mean two different states for one slot in one response, so there is no right one to keep.
      if (fetchedIds.has(key)) {
        throw new ValidationError(`Fetched slots repeat ${key}`);
      }
      fetchedIds.add(key);
      const before: CourtSlot | undefined = storedById.get(key);
      if (before === undefined || !before.hasSameStateAs(slot)) {
        toWrite.push(slot);
      }
    }

    const toClose: CourtSlot[] = stored.filter(
      (slot: CourtSlot): boolean => slot.isOpen && !fetchedIds.has(slot.id.toString()),
    );
    return { toWrite, toClose };
  }
}
