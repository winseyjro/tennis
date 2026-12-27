// Feature: 04-persistence-adapters, Property 3: Batch writes apply every request exactly once
// **Validates: Requirements 3.2, 3.3, 3.4**
//
// For any puts and deletes and any scripted UnprocessedItems replies, batchWrite sends puts then deletes in chunks of
// at most 25, resends exactly the requests the last reply left unprocessed, and never sends a processed request again.
// It resolves exactly when every chunk clears within 6 requests, with every request processed once; otherwise it
// rejects after the 6th request of the failing chunk, naming the table and the count left, and sends no later chunk.
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";

import { DynamoTable } from "../../../../src/adapters/dynamodb/DynamoTable";
import { recordingClient, type Reply, type SentCommand } from "./recordingClient";

const TABLE: string = "batch-property-test";
const CHUNK: number = 25;
const MAX_ATTEMPTS: number = 6;

type WriteRequest = { PutRequest: { Item: { id: string } } } | { DeleteRequest: { Key: { id: string } } };

function idOf(request: WriteRequest): string {
  return "PutRequest" in request ? request.PutRequest.Item.id : request.DeleteRequest.Key.id;
}

interface Scenario {
  readonly puts: number;
  readonly deletes: number;
  /** One mask per request the table sends; bit i set leaves the i-th request of that send unprocessed. */
  readonly masks: readonly number[];
  /**
   * A chunk whose every reply leaves at least its first pending request unprocessed, so it can never clear; null for
   * none. Random masks alone exhaust 6 requests in only a few percent of runs, so this makes rejections common.
   */
  readonly stubbornChunk: number | null;
}

// Masks are zero (everything processed) one time in three; once they run out every request is processed.
const maskArb: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.constant(0), weight: 1 },
  { arbitrary: fc.integer({ min: 1, max: 2 ** CHUNK - 1 }), weight: 2 },
);

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  puts: fc.integer({ min: 0, max: 40 }),
  deletes: fc.integer({ min: 0, max: 40 }),
  masks: fc.array(maskArb, { maxLength: 40 }),
  // Up to 80 requests make at most 4 chunks; an index past the last chunk means no chunk is stubborn.
  stubbornChunk: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 3 })),
});

describe("R3.2, R3.3, R3.4 Property 3: batch writes apply every request exactly once", () => {
  const outcomes: { resolved: number; rejected: number } = { resolved: 0, rejected: 0 };

  it("sends chunks in order, resends exactly the unprocessed requests, and rejects only after 6 requests", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario: Scenario) => {
        const puts: { id: string }[] = Array.from({ length: scenario.puts }, (_: unknown, i: number) => ({ id: `p${i}` }));
        const deletes: { id: string }[] = Array.from({ length: scenario.deletes }, (_: unknown, i: number) => ({
          id: `d${i}`,
        }));
        const order: string[] = [...puts, ...deletes].map((key: { id: string }) => key.id);
        const chunkCount: number = Math.ceil(order.length / CHUNK);

        // The oracle: which chunk is being written, what the next send must hold, and how often it has been sent.
        let chunk: number = 0;
        let expected: string[] = order.slice(0, CHUNK);
        let attempts: number = 0;
        let leftAfterLast: number = 0;
        let sendIndex: number = 0;
        const processed: Map<string, number> = new Map<string, number>();
        const violations: string[] = [];

        const reply = (input: Record<string, unknown>): Record<string, unknown> => {
          const requests: WriteRequest[] = (input["RequestItems"] as Record<string, WriteRequest[]>)[TABLE] ?? [];
          const ids: string[] = requests.map(idOf);
          if (chunk >= chunkCount) violations.push(`send ${sendIndex} after every chunk cleared: ${ids.join(",")}`);
          if (attempts >= MAX_ATTEMPTS) violations.push(`chunk ${chunk} sent more than ${MAX_ATTEMPTS} times`);
          if (ids.length > CHUNK) violations.push(`send ${sendIndex} holds ${ids.length} requests`);
          if (ids.join(",") !== expected.join(",")) {
            violations.push(`send ${sendIndex} held [${ids.join(",")}], expected [${expected.join(",")}]`);
          }
          for (const id of ids) {
            if (processed.has(id)) violations.push(`${id} sent again after it was processed`);
          }
          attempts += 1;

          const mask: number = (scenario.masks[sendIndex] ?? 0) | (chunk === scenario.stubbornChunk ? 1 : 0);
          sendIndex += 1;
          const left: WriteRequest[] = requests.filter((_: WriteRequest, i: number) => ((mask >> i) & 1) === 1);
          const leftIds: Set<string> = new Set(left.map(idOf));
          for (const id of ids) {
            if (!leftIds.has(id)) processed.set(id, (processed.get(id) ?? 0) + 1);
          }
          leftAfterLast = left.length;
          if (left.length === 0) {
            chunk += 1;
            expected = order.slice(chunk * CHUNK, (chunk + 1) * CHUNK);
            attempts = 0;
            return {};
          }
          expected = left.map(idOf);
          return { UnprocessedItems: { [TABLE]: left } };
        };
        // One more reply than a correct run can use, so an extra send is reported as a violation, not a missing reply.
        const replies: Reply[] = Array.from({ length: chunkCount * MAX_ATTEMPTS + 1 }, () => reply);
        const { client, sent } = recordingClient(replies);
        const table: DynamoTable = new DynamoTable(client, TABLE, {
          sleep: async (): Promise<void> => { },
          random: (): number => 0.5,
        });

        let error: unknown;
        try {
          await table.batchWrite(puts, deletes);
        } catch (caught: unknown) {
          error = caught;
        }

        expect(violations).toEqual([]);
        expect(sent.every((command: SentCommand) => command.kind === "BatchWrite")).toBe(true);
        for (const count of processed.values()) expect(count).toBe(1);

        // The oracle's own verdict: the run fails exactly when the current chunk used all 6 requests and is not clear.
        const shouldReject: boolean = chunk < chunkCount && attempts === MAX_ATTEMPTS;
        if (!shouldReject) {
          outcomes.resolved += 1;
          expect(error).toBeUndefined();
          expect(chunk).toBe(chunkCount);
          expect([...processed.keys()].sort()).toEqual([...order].sort());
        } else {
          outcomes.rejected += 1;
          expect(error).toBeInstanceOf(Error);
          const message: string = (error as Error).message;
          expect(message).toContain(TABLE);
          expect(message).toContain(`left ${leftAfterLast} of`);
          expect(message).toContain(`after ${MAX_ATTEMPTS} attempts`);
          // Earlier chunks are fully written; no request from a later chunk was sent.
          for (const [i, id] of order.entries()) {
            const of: number = Math.floor(i / CHUNK);
            if (of < chunk) expect(processed.get(id)).toBe(1);
            if (of > chunk) expect(processed.has(id)).toBe(false);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  // A stubborn chunk exists in roughly a third of runs (null half the time, and only some indexes name a real chunk),
  // and runs without one mostly resolve, so 100 runs essentially always reach both branches. This fails only if the
  // generator stops reaching one of the two outcomes the property describes.
  it("exercises both the resolving and the rejecting branch", () => {
    expect(outcomes.resolved).toBeGreaterThan(0);
    expect(outcomes.rejected).toBeGreaterThan(0);
  });
});
