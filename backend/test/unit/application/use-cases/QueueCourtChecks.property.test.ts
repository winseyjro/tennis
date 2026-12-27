// Feature: 02-walking-skeleton, Property 8: Every catalogue court is queued exactly once
//
// QueueCourtChecks runs through the real SqsCourtCheckQueue, so the property covers the whole orchestrator path up to
// the SQS client: the use case's court list, the adapter's batching and the message encoding. Only `send` is faked.
import {
  SendMessageBatchCommand,
  SQSClient,
  type BatchResultErrorEntry,
  type SendMessageBatchCommandInput,
  type SendMessageBatchRequestEntry,
} from "@aws-sdk/client-sqs";
import * as fc from "fast-check";
import { CourtCheckQueueError, SqsCourtCheckQueue } from "../../../../src/adapters/sqs/SqsCourtCheckQueue";
import { CourtCheckMessage } from "../../../../src/application/ports/CourtCheckQueue";
import { QueueCourtChecks } from "../../../../src/application/use-cases/QueueCourtChecks";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { testCourt } from "../courts";

const QUEUE_URL: string = "https://sqs.eu-west-2.amazonaws.com/123456789012/court-check-queue-test";

/** Plain view of one SendMessageBatch call, built from literals so `toEqual` compares like with like. */
interface SentBatch {
  readonly queueUrl: string | undefined;
  readonly courtIds: string[];
}

interface RecordingSqs {
  readonly client: SQSClient;
  readonly batches: SentBatch[];
}

/**
 * A real SQSClient (fake credentials, an endpoint nothing listens on) whose `send` is replaced by a recorder, as in
 * SqsCourtCheckQueue.test.ts (D16, R15.1). Entries whose court is in `rejected` come back in `Failed`, in reverse
 * order, so the adapter has to map them back by entry ID rather than by position in the list.
 */
function recordingSqs(rejected: ReadonlySet<string>): RecordingSqs {
  const client: SQSClient = new SQSClient({
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:9",
    credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
  });
  const batches: SentBatch[] = [];
  const send = async (command: object): Promise<Record<string, unknown>> => {
    if (!(command instanceof SendMessageBatchCommand)) throw new Error(`Unexpected ${command.constructor.name}`);
    const input: SendMessageBatchCommandInput = structuredClone(command.input);
    const entries: SendMessageBatchRequestEntry[] = input.Entries ?? [];
    // Parsing every body here means a body the worker couldn't read fails the property (R2.2, D7).
    const courtIds: string[] = entries.map(courtIdOf);
    batches.push({ queueUrl: input.QueueUrl, courtIds });
    const failed: BatchResultErrorEntry[] = entries
      .filter((entry) => rejected.has(courtIdOf(entry)))
      .map((entry) => ({ Id: entry.Id, Code: "InternalError", Message: "Try again", SenderFault: false }))
      .reverse();
    const successful = entries
      .filter((entry) => !rejected.has(courtIdOf(entry)))
      .map((entry) => ({ Id: entry.Id, MessageId: `message-${entry.Id ?? ""}`, MD5OfMessageBody: "not-checked" }));
    return { $metadata: {}, Successful: successful, Failed: failed };
  };
  Object.assign(client, { send });
  return { client, batches };
}

function courtIdOf(entry: SendMessageBatchRequestEntry): string {
  return CourtCheckMessage.parse(JSON.parse(entry.MessageBody ?? "")).courtId;
}

// CourtId's alphabet. Mostly short IDs over few characters, so near-duplicates (prefixes of each other) come up and a
// mix-up between similar courts would show; uniqueness is enforced by the generator, as the catalogue requires.
const courtIdArb: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[a-z0-9-]{1,64}$/),
  fc.stringMatching(/^[a1-]{1,4}$/),
);

/** 1–25 distinct court IDs, the property's catalogue sizes; 25 gives up to three batches (10, 10, 5). */
const catalogueIdsArb: fc.Arbitrary<string[]> = fc.uniqueArray(courtIdArb, { minLength: 1, maxLength: 25 });

function chunksOfTen(ids: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let start: number = 0; start < ids.length; start += 10) chunks.push(ids.slice(start, start + 10));
  return chunks;
}

describe("Property 8: Every catalogue court is queued exactly once", () => {
  /** **Validates: Requirements 2.1, 2.2, 2.3** */
  it("sends one parseable message per catalogue court, in order, in batches of at most 10, and counts them", async () => {
    await fc.assert(
      fc.asyncProperty(catalogueIdsArb, async (ids) => {
        const { client, batches } = recordingSqs(new Set());
        const catalogue: CourtCatalogue = new CourtCatalogue(ids.map(testCourt));

        const result = await new QueueCourtChecks(catalogue, new SqsCourtCheckQueue(client, QUEUE_URL)).execute();

        // Batches of 10 in catalogue order: each court exactly once, none dropped or repeated, every batch ≤ 10.
        const expected: SentBatch[] = chunksOfTen(ids).map((chunk) => ({ queueUrl: QUEUE_URL, courtIds: chunk }));
        expect(batches).toEqual(expected);
        expect({ ...result }).toEqual({ courtsQueued: ids.length });
      }),
      { numRuns: 100 },
    );
  });

  /**
   * R2.5 alongside Property 8: when SQS rejects some entries, every court is still sent once, and the error names
   * exactly the rejected courts. Requested with this task; it uses the same generator and recorder.
   *
   * **Validates: Requirements 2.1, 2.2, 2.5**
   */
  it("still sends every court once when SQS rejects some, and the error names exactly the rejected courts", async () => {
    const arb = catalogueIdsArb.chain((ids) =>
      fc.tuple(fc.constant(ids), fc.subarray(ids, { minLength: 1 })),
    );
    await fc.assert(
      fc.asyncProperty(arb, async ([ids, rejectedIds]) => {
        const { client, batches } = recordingSqs(new Set(rejectedIds));
        const catalogue: CourtCatalogue = new CourtCatalogue(ids.map(testCourt));

        const error: unknown = await new QueueCourtChecks(catalogue, new SqsCourtCheckQueue(client, QUEUE_URL))
          .execute()
          .then(() => undefined, (e: unknown) => e);

        expect(batches.flatMap((batch) => batch.courtIds)).toEqual(ids);
        expect(error).toBeInstanceOf(CourtCheckQueueError);
        const failures: readonly { courtId: string }[] = (error as CourtCheckQueueError).failures;
        // Sorted, because the order of Failed entries within a batch is SQS's, not ours.
        expect(failures.map((f) => f.courtId).sort()).toEqual([...rejectedIds].sort());
        for (const courtId of rejectedIds) expect((error as Error).message).toContain(courtId);
      }),
      { numRuns: 100 },
    );
  });
});
