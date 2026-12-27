import type { Court } from "../../domain/courts/Court";
import type { CourtCatalogue } from "../../domain/courts/CourtCatalogue";
import type { CourtId } from "../../domain/courts/CourtId";
import type { CourtCheckQueue } from "../ports/CourtCheckQueue";

export interface QueueCourtChecksResult {
  readonly courtsQueued: number;
}

/** The orchestrator's job: one court-check message per catalogue court, so each court is checked and retried alone. */
export class QueueCourtChecks {
  constructor(
    private readonly catalogue: CourtCatalogue,
    private readonly queue: CourtCheckQueue,
  ) {}

  async execute(): Promise<QueueCourtChecksResult> {
    const courtIds: readonly CourtId[] = this.catalogue.all().map((court: Court) => court.id);
    // One call: splitting into SQS batches of 10 is the queue adapter's concern.
    await this.queue.enqueue(courtIds);
    return { courtsQueued: courtIds.length };
  }
}
