/**
 * Worker Lambda
 * 
 * Triggered by SQS court-check-queue messages.
 * 
 * Responsibilities:
 * - Consume court ID from queue
 * - Fetch availability from Better API for next 7 days
 * - Write each slot to state table (courtDate#startTime)
 * - Set TTL for automatic cleanup of old records
 * 
 * Architecture:
 * Orchestrator → SQS (court-check-queue) → Worker → DynamoDB (state table)
 */

import { SQSEvent, SQSRecord } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { AWS_REGION, DYNAMODB_STATE_TABLE_NAME, getCourtConfig } from "./config";
import type { CourtId } from "../types/court-ids";
import type { SlotStateRecord } from "../types/state";

const dynamoClient = new DynamoDBClient({ region: AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient, {
  marshallOptions: {
    convertEmptyValues: true,
    removeUndefinedValues: true,
  },
});

export interface WorkerResult {
  processedRecords: number;
  failedRecords: number;
  slotsWritten: number;
  slotsMarkedUnavailable: number;
}

/**
 * Lambda handler for worker.
 * 
 * Processes SQS messages containing court IDs.
 * For each court, fetches availability and writes to state table.
 */
export async function handler(event: SQSEvent): Promise<WorkerResult> {
  console.log("Worker started", {
    recordCount: event.Records.length,
  });

  let processedRecords = 0;
  let failedRecords = 0;
  let totalSlotsWritten = 0;
  let totalSlotsMarkedUnavailable = 0;

  for (const record of event.Records) {
    try {
      const result = await processRecord(record);
      totalSlotsWritten += result.slotsWritten;
      totalSlotsMarkedUnavailable += result.slotsMarkedUnavailable;
      processedRecords++;
    } catch (error) {
      console.error("Failed to process record", {
        messageId: record.messageId,
        error: error instanceof Error ? error.message : String(error),
      });
      failedRecords++;
      // Don't throw - allow other records to process
      // Failed messages will be retried by SQS or moved to DLQ
    }
  }

  console.log("Worker completed", {
    processedRecords,
    failedRecords,
    slotsWritten: totalSlotsWritten,
    slotsMarkedUnavailable: totalSlotsMarkedUnavailable,
  });

  return {
    processedRecords,
    failedRecords,
    slotsWritten: totalSlotsWritten,
    slotsMarkedUnavailable: totalSlotsMarkedUnavailable,
  };
}

/**
 * Process a single SQS record.
 */
async function processRecord(record: SQSRecord): Promise<{ slotsWritten: number; slotsMarkedUnavailable: number }> {
  const message = JSON.parse(record.body);
  const courtId = message.courtId as CourtId;

  console.log("Processing court", { courtId });

  // Get court configuration
  const courtConfig = getCourtConfig(courtId);
  if (!courtConfig) {
    throw new Error(`Unknown court ID: ${courtId}`);
  }

  // Fetch availability for next 7 days
  const today = new Date();
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(today);
    date.setDate(date.getDate() + i);
    dates.push(date.toISOString().split("T")[0]); // YYYY-MM-DD
  }

  let slotsWritten = 0;
  let slotsMarkedUnavailable = 0;

  // Fetch and write each day's availability
  for (const date of dates) {
    try {
      const result = await processDayAvailability(courtId, courtConfig, date);
      slotsWritten += result.written;
      slotsMarkedUnavailable += result.markedUnavailable;
    } catch (error) {
      console.error(`Failed to process ${courtId} on ${date}`, {
        error: error instanceof Error ? error.message : String(error),
      });
      // Continue with next date - don't fail entire court
    }
  }

  console.log(`Completed processing ${courtId}`, {
    slotsWritten,
    slotsMarkedUnavailable,
  });

  return { slotsWritten, slotsMarkedUnavailable };
}

/**
 * Process availability for a single court on a single date.
 * Implements diff-based logic to detect slots that became unavailable.
 */
async function processDayAvailability(
  courtId: CourtId,
  courtConfig: any,
  date: string
): Promise<{ written: number; markedUnavailable: number }> {

  // Step 1: Fetch current availability from API
  const apiSlots = await courtConfig.provider.fetchAvailability(courtConfig, date);

  console.log(`Fetched ${apiSlots.length} slots from API for ${courtId} on ${date}`);

  // Step 2: Query existing state table records for this court+date
  const existingSlots = await queryExistingSlots(courtId, date);

  console.log(`Found ${existingSlots.length} existing slots in state table`);

  // Step 3: Build a set of API slot times for quick lookup
  const apiSlotTimes = new Set(apiSlots.map((s: any) => s.startTime));

  // Step 4: Mark missing slots as unavailable (slots in state table but not in API)
  let markedUnavailable = 0;
  for (const existing of existingSlots) {
    if (!apiSlotTimes.has(existing.startTime) && existing.available) {
      // Slot was available but is no longer returned by API → mark as unavailable
      await markSlotUnavailable(existing);
      markedUnavailable++;
      console.log(`Marked slot unavailable: ${courtId} ${date} ${existing.startTime}`);
    }
  }

  // Step 5: Write/update all API slots as available
  let written = 0;
  for (const apiSlot of apiSlots) {
    const stateRecord: SlotStateRecord = {
      courtDate: `${courtId}#${date}`,
      startTime: apiSlot.startTime,
      available: true,
      spaces: apiSlot.spaces,
      cost: apiSlot.costPence / 100,
      courtId,
      date,
      ttl: getTTL(date),
      updatedAt: new Date().toISOString(),
      // Legacy fields
      endTime: apiSlot.endTime,
      costPence: apiSlot.costPence,
      bookingUrl: apiSlot.bookingUrl,
    };

    await docClient.send(
      new PutCommand({
        TableName: DYNAMODB_STATE_TABLE_NAME,
        Item: stateRecord,
      })
    );
    written++;
  }

  return { written, markedUnavailable };
}

/**
 * Query all existing slots from state table for a given court and date.
 */
async function queryExistingSlots(courtId: CourtId, date: string): Promise<SlotStateRecord[]> {
  const response = await docClient.send(
    new QueryCommand({
      TableName: DYNAMODB_STATE_TABLE_NAME,
      KeyConditionExpression: "courtDate = :courtDate",
      ExpressionAttributeValues: {
        ":courtDate": `${courtId}#${date}`,
      },
    })
  );

  return (response.Items ?? []) as SlotStateRecord[];
}

/**
 * Mark a slot as unavailable in the state table.
 * This triggers a DynamoDB Stream MODIFY event if the slot was previously available.
 */
async function markSlotUnavailable(slot: SlotStateRecord): Promise<void> {
  await docClient.send(
    new UpdateCommand({
      TableName: DYNAMODB_STATE_TABLE_NAME,
      Key: {
        courtDate: slot.courtDate,
        startTime: slot.startTime,
      },
      UpdateExpression: "SET available = :false, updatedAt = :timestamp",
      ExpressionAttributeValues: {
        ":false": false,
        ":timestamp": new Date().toISOString(),
      },
    })
  );
}

/**
 * Calculate TTL for a slot (30 days from the slot date).
 * DynamoDB will automatically delete records after this timestamp.
 */
function getTTL(slotDate: string): number {
  const date = new Date(slotDate);
  date.setDate(date.getDate() + 30); // Keep for 30 days
  return Math.floor(date.getTime() / 1000); // Unix timestamp in seconds
}
