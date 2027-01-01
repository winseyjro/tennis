import { QueueCourtChecks, type QueueCourtChecksResult } from "../../../../src/application/use-cases/QueueCourtChecks";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import type { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import { RecordingCourtCheckQueue } from "../../../fakes/RecordingCourtCheckQueue";
import { testCourt } from "../courts";

/** The catalogue's ten court IDs in COURTS order: the ten Better courts (the ClubSpark ones are withheld). */
const COURT_IDS: readonly string[] = [
  "highbury-tennis",
  "tennis-court-outdoor",
  "tufnell-park-tennis",
  "islington-indoor-tennis",
  "lee-valley-indoor-tennis",
  "rosemary-gardens-tennis",
  "gunnersbury-park-tennis",
  "lee-valley-outdoor-tennis",
  "whitton-tennis",
  "haggerston-tennis",
  // The five ClubSpark courts are withheld from COURTS (Cloudflare challenges AWS IPs).
  // "brockwell-park-tennis",
  // "clapham-common-tennis",
  // "finsbury-park-tennis",
  // "victoria-park-tennis",
  // "wimbledon-park-tennis",
];

// Flattened, because how the use case splits the IDs across enqueue calls is the queue adapter's concern (batches of
// 10 are tested on SqsCourtCheckQueue), not part of this use case's contract.
function queuedIds(queue: RecordingCourtCheckQueue): string[] {
  return queue.calls.flat().map((id: CourtId) => id.value);
}

describe("R2.1 QueueCourtChecks enqueues every catalogue court once", () => {
  it("enqueues each court of a three-court catalogue once, in catalogue order", async () => {
    const catalogue: CourtCatalogue = new CourtCatalogue([testCourt("court-a"), testCourt("court-b"), testCourt("court-c")]);
    const queue: RecordingCourtCheckQueue = new RecordingCourtCheckQueue();

    const result: QueueCourtChecksResult = await new QueueCourtChecks(catalogue, queue).execute();

    expect(queuedIds(queue)).toEqual(["court-a", "court-b", "court-c"]);
    expect(result).toEqual({ courtsQueued: 3 });
  });

  it("enqueues the ten catalogue courts once each, in order, and reports ten courts queued (D33, S05 D3, S12 D10)", async () => {
    const queue: RecordingCourtCheckQueue = new RecordingCourtCheckQueue();

    const result: QueueCourtChecksResult = await new QueueCourtChecks(new CourtCatalogue(COURTS), queue).execute();

    expect(queuedIds(queue)).toEqual(COURT_IDS);
    expect(result).toEqual({ courtsQueued: 10 });
  });
});
