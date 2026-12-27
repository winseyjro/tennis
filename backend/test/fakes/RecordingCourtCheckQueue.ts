import type { CourtCheckQueue } from "../../src/application/ports/CourtCheckQueue";
import type { CourtId } from "../../src/domain/courts/CourtId";

/** A CourtCheckQueue that records the court IDs of every enqueue call and accepts them all. */
export class RecordingCourtCheckQueue implements CourtCheckQueue {
  readonly calls: (readonly CourtId[])[] = [];

  enqueue(courtIds: readonly CourtId[]): Promise<void> {
    // A copy, so a caller that reuses its array can't change what was recorded.
    this.calls.push([...courtIds]);
    return Promise.resolve();
  }
}
