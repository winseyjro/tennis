/**
 * State differ - tracks court availability state and detects changes.
 * 
 * Compares current availability against previous state stored in DynamoDB
 * to determine what's new, changed, or removed.
 */

import {
  DynamoDBClient,
  QueryCommand,
  BatchWriteItemCommand,
  WriteRequest,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { AWS_REGION, DYNAMODB_STATE_TABLE_NAME } from "./config";
import type { NormalizedSlot } from "../types/booking-provider";
import type { CourtConfig } from "./config";
import type {
  SlotStateRecord,
  SlotWithChange,
  StateComparisonResult,
  SlotChangeType,
} from "../types/state";
import {
  createCourtDateKey,
  slotToStateRecord,
  sameTimeWindow,
  slotDetailsChanged,
  SlotChangeType as ChangeType,
} from "../types/state";

const dynamodb = new DynamoDBClient({ region: AWS_REGION });

// ---------------------------------------------------------------------------
// State Retrieval
// ---------------------------------------------------------------------------

/**
 * Fetches previous state for a specific court and date.
 */
export async function getPreviousState(
  courtId: string,
  date: string
): Promise<SlotStateRecord[]> {
  const courtDate = createCourtDateKey(courtId, date);

  try {
    const result = await dynamodb.send(
      new QueryCommand({
        TableName: DYNAMODB_STATE_TABLE_NAME,
        KeyConditionExpression: "courtDate = :courtDate",
        ExpressionAttributeValues: marshall({
          ":courtDate": courtDate,
        }),
      })
    );

    if (!result.Items || result.Items.length === 0) {
      return [];
    }

    return result.Items.map((item) => unmarshall(item) as SlotStateRecord);
  } catch (err) {
    console.error(`Failed to fetch previous state for ${courtDate}:`, err);
    return []; // Treat as no previous state on error
  }
}

// ---------------------------------------------------------------------------
// State Comparison
// ---------------------------------------------------------------------------

/**
 * Compares current slots against previous state and annotates changes.
 */
export function compareWithPreviousState(
  currentSlots: NormalizedSlot[],
  previousState: SlotStateRecord[]
): SlotWithChange[] {
  const slotsWithChanges: SlotWithChange[] = [];

  // Check each current slot against previous state
  for (const slot of currentSlots) {
    const previousSlot = previousState.find((prev) =>
      sameTimeWindow(slot, prev)
    );

    let changeType: SlotChangeType;
    let previousStateRecord: SlotStateRecord | undefined;

    if (!previousSlot) {
      // Slot is newly available
      changeType = ChangeType.NEW;
    } else if (slotDetailsChanged(slot, previousSlot)) {
      // Slot exists but details changed
      changeType = ChangeType.CHANGED;
      previousStateRecord = previousSlot;
    } else {
      // Slot unchanged
      changeType = ChangeType.UNCHANGED;
    }

    slotsWithChanges.push({
      ...slot,
      changeType,
      previousState: previousStateRecord,
    });
  }

  // Check for removed slots (in previous state but not in current)
  for (const prevSlot of previousState) {
    const stillExists = currentSlots.some((current) =>
      sameTimeWindow(current, prevSlot)
    );

    if (!stillExists) {
      // Slot was removed - convert previous state to SlotWithChange
      // Add dummy courtName and date for SlotWithChange compatibility
      slotsWithChanges.push({
        courtName: "", // Not used in stateDiffer context
        date: "", // Not used in stateDiffer context
        startTime: prevSlot.startTime,
        endTime: prevSlot.endTime ?? "",
        spaces: prevSlot.spaces,
        costPence: prevSlot.costPence ?? 0,
        bookingUrl: prevSlot.bookingUrl ?? "",
        changeType: ChangeType.REMOVED,
        previousState: prevSlot,
      });
    }
  }

  return slotsWithChanges;
}

/**
 * Categorizes slots by change type for easier processing.
 */
export function categorizeChanges(
  slots: SlotWithChange[]
): StateComparisonResult {
  const changedSlots: SlotWithChange[] = [];
  const unchangedSlots: SlotWithChange[] = [];
  const removedSlots: SlotWithChange[] = [];

  for (const slot of slots) {
    switch (slot.changeType) {
      case ChangeType.NEW:
      case ChangeType.CHANGED:
        changedSlots.push(slot);
        break;
      case ChangeType.REMOVED:
        removedSlots.push(slot);
        break;
      case ChangeType.UNCHANGED:
        unchangedSlots.push(slot);
        break;
    }
  }

  return {
    changedSlots,
    unchangedSlots,
    removedSlots,
    allSlots: slots,
  };
}

// ---------------------------------------------------------------------------
// State Update
// ---------------------------------------------------------------------------

/**
 * Saves current state to DynamoDB for future comparisons.
 * Only saves NEW and CHANGED slots (not REMOVED or UNCHANGED).
 */
export async function saveCurrentState(
  courtId: string,
  date: string,
  slots: SlotWithChange[],
  checkRunId: string
): Promise<void> {
  // Only save slots that currently exist (not REMOVED)
  const slotsToSave = slots.filter(
    (s) => s.changeType !== ChangeType.REMOVED
  );

  if (slotsToSave.length === 0) {
    console.log(`  No slots to save state for ${courtId} on ${date}`);
    return;
  }

  // DynamoDB BatchWriteItem limit: 25 items per request
  const BATCH_SIZE = 25;
  const batches: SlotWithChange[][] = [];

  for (let i = 0; i < slotsToSave.length; i += BATCH_SIZE) {
    batches.push(slotsToSave.slice(i, i + BATCH_SIZE));
  }

  for (const [index, batch] of batches.entries()) {
    const writeRequests: WriteRequest[] = batch.map((slot) => {
      const stateRecord = slotToStateRecord(slot, courtId, date, checkRunId);
      return {
        PutRequest: {
          Item: marshall(stateRecord),
        },
      };
    });

    try {
      await dynamodb.send(
        new BatchWriteItemCommand({
          RequestItems: {
            [DYNAMODB_STATE_TABLE_NAME]: writeRequests,
          },
        })
      );
      console.log(
        `  Saved state batch ${index + 1}/${batches.length} for ${courtId} on ${date} (${batch.length} slots)`
      );
    } catch (err) {
      console.error(`Failed to save state batch for ${courtId}:`, err);
      // Continue with other batches even if one fails
    }
  }
}

// ---------------------------------------------------------------------------
// High-Level API
// ---------------------------------------------------------------------------

/**
 * Checks a court/date against previous state and returns annotated slots.
 * Also saves the new state for next time.
 */
export async function checkAndUpdateState(
  court: CourtConfig,
  date: string,
  currentSlots: NormalizedSlot[],
  checkRunId: string
): Promise<SlotWithChange[]> {
  // 1. Fetch previous state
  const previousState = await getPreviousState(court.id, date);
  console.log(
    `  Previous state: ${previousState.length} slots for ${court.id} on ${date}`
  );

  // 2. Compare and annotate changes
  const slotsWithChanges = compareWithPreviousState(
    currentSlots,
    previousState
  );

  const newCount = slotsWithChanges.filter((s) => s.changeType === ChangeType.NEW).length;
  const changedCount = slotsWithChanges.filter((s) => s.changeType === ChangeType.CHANGED).length;
  const unchangedCount = slotsWithChanges.filter((s) => s.changeType === ChangeType.UNCHANGED).length;
  const removedCount = slotsWithChanges.filter((s) => s.changeType === ChangeType.REMOVED).length;

  console.log(
    `  Changes: ${newCount} new, ${changedCount} changed, ${unchangedCount} unchanged, ${removedCount} removed`
  );

  // 3. Save new state
  await saveCurrentState(court.id, date, slotsWithChanges, checkRunId);

  return slotsWithChanges;
}
