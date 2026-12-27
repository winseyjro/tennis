import { ValidationError } from "../shared/errors";
import type { CourtSlot } from "./CourtSlot";

export interface SlotDiff {
  /** Fetched slots to write with AP-02. `toClose` is added in S05 with AP-03 (D3). */
  readonly toWrite: readonly CourtSlot[];
}

/** Compares what is stored for one court-day with what the provider returned. */
export class SlotChangeDetector {
  /** Both lists are one court-day. toWrite = fetched slots with no stored slot of the same SlotId, or whose state
   *  differs. Order follows `fetched`. Throws ValidationError if `fetched` repeats a SlotId. */
  diff(stored: readonly CourtSlot[], fetched: readonly CourtSlot[]): SlotDiff {
    // Keyed by the SlotId string: SlotId instances aren't reference-equal across reads.
    const storedById: Map<string, CourtSlot> = new Map<string, CourtSlot>(
      stored.map((slot: CourtSlot): [string, CourtSlot] => [slot.id.toString(), slot]),
    );
    const seen: Set<string> = new Set<string>();
    const toWrite: CourtSlot[] = [];
    for (const slot of fetched) {
      const key: string = slot.id.toString();
      // A repeat would mean two different states for one slot in one response, so there is no right one to keep.
      if (seen.has(key)) {
        throw new ValidationError(`Fetched slots repeat ${key}`);
      }
      seen.add(key);
      const before: CourtSlot | undefined = storedById.get(key);
      if (before === undefined || !before.hasSameStateAs(slot)) {
        toWrite.push(slot);
      }
    }
    return { toWrite };
  }
}
