/**
 * Orchestrator Lambda
 * 
 * Triggered by EventBridge every 15 minutes (7am-11pm).
 * 
 * Responsibilities:
 * - Send court IDs to court-check-queue for parallel processing
 * - Phase 0: Only sends 3 Better courts
 * - Phase 1: Will send all 137 courts
 * 
 * Architecture:
 * EventBridge (15min) → Orchestrator → SQS (court-check-queue) → Worker
 */

import { SQSClient, SendMessageBatchCommand } from "@aws-sdk/client-sqs";
import { AWS_REGION, COURT_CHECK_QUEUE_URL } from "./config";
import { BETTER_COURT_IDS, type CourtId } from "../types/court-ids";

const sqsClient = new SQSClient({ region: AWS_REGION });

/**
 * Phase 0: Only check Better courts
 * Phase 1: Replace with ALL_COURT_IDS to check all 137 courts
 */
const COURTS_TO_CHECK: CourtId[] = [...BETTER_COURT_IDS];

export interface OrchestratorEvent {
  // EventBridge scheduled event (no specific payload needed)
}

export interface OrchestratorResult {
  courtsQueued: number;
  batchesSent: number;
}

/**
 * Lambda handler for orchestrator.
 * 
 * Sends each court ID as a separate message to SQS for worker processing.
 * Uses batch sends (up to 10 messages per batch) for efficiency.
 */
export async function handler(
  event: OrchestratorEvent
): Promise<OrchestratorResult> {
  console.log("Orchestrator started", {
    courtsToCheck: COURTS_TO_CHECK.length,
    phase: "Phase 0 - Better courts only",
  });

  // Split courts into batches of 10 (SQS batch limit)
  const batches = chunkArray(COURTS_TO_CHECK, 10);

  let totalQueued = 0;

  for (const batch of batches) {
    const entries = batch.map((courtId, index) => ({
      Id: `${courtId}-${Date.now()}-${index}`, // Unique ID for deduplication
      MessageBody: JSON.stringify({ courtId }),
      MessageAttributes: {
        courtId: {
          DataType: "String",
          StringValue: courtId,
        },
      },
    }));

    await sqsClient.send(
      new SendMessageBatchCommand({
        QueueUrl: COURT_CHECK_QUEUE_URL,
        Entries: entries,
      })
    );

    totalQueued += batch.length;
    console.log(`Queued batch of ${batch.length} courts`, {
      batchNumber: batches.indexOf(batch) + 1,
      totalBatches: batches.length,
      totalQueued,
    });
  }

  console.log("Orchestrator completed", {
    courtsQueued: totalQueued,
    batchesSent: batches.length,
  });

  return {
    courtsQueued: totalQueued,
    batchesSent: batches.length,
  };
}

/**
 * Splits an array into chunks of specified size.
 */
function chunkArray<T>(array: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}
