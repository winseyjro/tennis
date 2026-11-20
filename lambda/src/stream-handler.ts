/**
 * Stream Handler Lambda
 * 
 * Triggered by DynamoDB Streams on state table.
 * 
 * Responsibilities:
 * - Detect when a slot changes from unavailable → available
 * - Query users table to find users watching that court/day/time
 * - Send user notification messages to SQS queue
 * 
 * Architecture:
 * DynamoDB Stream (state table) → Stream Handler → SQS (user-notification-queue) → Notifier
 */

import { DynamoDBStreamEvent, DynamoDBRecord } from "aws-lambda";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { AttributeValue } from "@aws-sdk/client-dynamodb";
import { SQSClient, SendMessageBatchCommand } from "@aws-sdk/client-sqs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { AWS_REGION, DYNAMODB_TABLE_NAME, USER_NOTIFICATION_QUEUE_URL } from "./config";
import type { SlotStateRecord } from "../types/state";
import type { UserPreferences } from "../types/better-api";
import type { CourtId } from "../types/court-ids";
import { slotMatchesDayAndTime, slotMatchesCourt } from "./userStore";

const sqsClient = new SQSClient({ region: AWS_REGION });
const dynamoClient = new DynamoDBClient({ region: AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);

export interface StreamHandlerResult {
  recordsProcessed: number;
  availabilityChanges: number;
  usersNotified: number;
}

/**
 * Lambda handler for DynamoDB Stream events.
 * 
 * Filters for MODIFY events where available changed from false → true.
 * Finds affected users and queues notification messages.
 */
export async function handler(event: DynamoDBStreamEvent): Promise<StreamHandlerResult> {
  console.log("Stream handler started", {
    recordCount: event.Records.length,
  });

  let recordsProcessed = 0;
  let availabilityChanges = 0;
  let totalUsersNotified = 0;

  // Find all changes where slot became available
  const becameAvailableSlots: SlotStateRecord[] = [];

  for (const record of event.Records) {
    recordsProcessed++;

    // Only process MODIFY events (not INSERT or REMOVE)
    if (record.eventName !== "MODIFY") {
      continue;
    }

    const oldImage = record.dynamodb?.OldImage;
    const newImage = record.dynamodb?.NewImage;

    if (!oldImage || !newImage) {
      continue;
    }

    // Unmarshall DynamoDB format to plain objects
    const oldSlot = unmarshall(oldImage as Record<string, AttributeValue>) as SlotStateRecord;
    const newSlot = unmarshall(newImage as Record<string, AttributeValue>) as SlotStateRecord;

    // Check if availability changed from false → true
    if (oldSlot.available === false && newSlot.available === true) {
      becameAvailableSlots.push(newSlot);
      availabilityChanges++;
      console.log("Slot became available", {
        courtId: newSlot.courtId,
        date: newSlot.date,
        time: newSlot.startTime,
      });
    }
  }

  // If no slots became available, nothing to do
  if (becameAvailableSlots.length === 0) {
    console.log("No availability changes detected");
    return {
      recordsProcessed,
      availabilityChanges: 0,
      usersNotified: 0,
    };
  }

  // Load all active users (small table, so scan is fine)
  const users = await getActiveUsers();
  console.log(`Loaded ${users.length} active users`);

  // Find users affected by these changes
  const affectedUsers = new Set<string>(); // Set to avoid duplicate notifications

  for (const slot of becameAvailableSlots) {
    for (const user of users) {
      // Check if user is watching this court
      if (!slotMatchesCourt(slot.courtId as CourtId, user.courts)) {
        continue;
      }

      // Check if user wants notifications for this day/time
      if (!slotMatchesDayAndTime(slot.date, slot.startTime, user.dayTimeWindows)) {
        continue;
      }

      // User is affected by this change
      affectedUsers.add(user.userId);
    }
  }

  console.log(`Found ${affectedUsers.size} affected users`);

  // Send notification messages to SQS (batch of 10 max)
  if (affectedUsers.size > 0) {
    const userIds = Array.from(affectedUsers);
    const batches = chunkArray(userIds, 10);

    for (const batch of batches) {
      const entries = batch.map((userId, index) => ({
        Id: `${userId}-${Date.now()}-${index}`,
        MessageBody: JSON.stringify({ userId }),
        MessageAttributes: {
          userId: {
            DataType: "String",
            StringValue: userId,
          },
        },
      }));

      await sqsClient.send(
        new SendMessageBatchCommand({
          QueueUrl: USER_NOTIFICATION_QUEUE_URL,
          Entries: entries,
        })
      );

      totalUsersNotified += batch.length;
    }
  }

  console.log("Stream handler completed", {
    recordsProcessed,
    availabilityChanges,
    usersNotified: totalUsersNotified,
  });

  return {
    recordsProcessed,
    availabilityChanges,
    usersNotified: totalUsersNotified,
  };
}

/**
 * Load all active users from DynamoDB.
 */
async function getActiveUsers(): Promise<UserPreferences[]> {
  const response = await docClient.send(
    new ScanCommand({
      TableName: DYNAMODB_TABLE_NAME,
      FilterExpression: "#active = :true",
      ExpressionAttributeNames: {
        "#active": "active",
      },
      ExpressionAttributeValues: {
        ":true": true,
      },
    })
  );

  return (response.Items ?? []) as UserPreferences[];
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
