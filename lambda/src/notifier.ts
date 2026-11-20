/**
 * Notifier Lambda
 * 
 * Triggered by SQS user-notification-queue messages.
 * 
 * Responsibilities:
 * - Load user preferences from users table
 * - Query state table for ALL currently available slots matching user preferences
 * - Compare with user.lastNotifiedSlots for idempotency
 * - Send email if slots changed
 * - Update user.lastNotifiedSlots and user.lastNotifiedAt
 * 
 * Architecture:
 * Stream Handler → SQS (user-notification-queue) → Notifier → SES + DynamoDB (users table)
 */

import { SQSEvent, SQSRecord } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import {
  AWS_REGION,
  DYNAMODB_TABLE_NAME,
  DYNAMODB_STATE_TABLE_NAME,
  SES_DEFAULT_SENDER,
  getCourtConfig,
} from "./config";
import type { UserPreferences } from "../types/better-api";
import type { SlotStateRecord } from "../types/state";
import { slotMatchesDayAndTime, slotMatchesCourt } from "./userStore";

const dynamoClient = new DynamoDBClient({ region: AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const sesClient = new SESClient({ region: AWS_REGION });

export interface NotifierResult {
  processedRecords: number;
  emailsSent: number;
  skippedDuplicates: number;
}

/**
 * Lambda handler for notifier.
 * 
 * Processes SQS messages containing user IDs.
 * For each user, queries available slots and sends email if changed.
 */
export async function handler(event: SQSEvent): Promise<NotifierResult> {
  console.log("Notifier started", {
    recordCount: event.Records.length,
  });

  let processedRecords = 0;
  let emailsSent = 0;
  let skippedDuplicates = 0;

  for (const record of event.Records) {
    try {
      const result = await processRecord(record);
      processedRecords++;
      if (result.emailSent) {
        emailsSent++;
      } else {
        skippedDuplicates++;
      }
    } catch (error) {
      console.error("Failed to process record", {
        messageId: record.messageId,
        error: error instanceof Error ? error.message : String(error),
      });
      // Don't throw - allow other records to process
    }
  }

  console.log("Notifier completed", {
    processedRecords,
    emailsSent,
    skippedDuplicates,
  });

  return {
    processedRecords,
    emailsSent,
    skippedDuplicates,
  };
}

/**
 * Process a single SQS record.
 */
async function processRecord(record: SQSRecord): Promise<{ emailSent: boolean }> {
  const message = JSON.parse(record.body);
  const userId = message.userId as string;

  console.log("Processing user", { userId });

  // Load user preferences
  const user = await getUser(userId);
  if (!user) {
    console.warn("User not found", { userId });
    return { emailSent: false };
  }

  if (!user.active) {
    console.log("User is inactive", { userId });
    return { emailSent: false };
  }

  // Query state table for all available slots matching user preferences
  const availableSlots = await getAvailableSlotsForUser(user);

  console.log("Found available slots", {
    userId,
    slotCount: availableSlots.length,
  });

  // Build slot IDs for comparison (sorted for consistency)
  const currentSlotIds = availableSlots
    .map((slot) => `${slot.courtId}#${slot.date}#${slot.startTime}`)
    .sort();

  // Compare with lastNotifiedSlots for idempotency
  const lastNotifiedSlotIds = (user.lastNotifiedSlots ?? []).sort();
  const slotsChanged = JSON.stringify(currentSlotIds) !== JSON.stringify(lastNotifiedSlotIds);

  if (!slotsChanged) {
    console.log("Slots unchanged, skipping notification", { userId });
    return { emailSent: false };
  }

  // Slots changed - send email
  if (availableSlots.length > 0) {
    await sendNotificationEmail(user, availableSlots);
    console.log("Email sent", { userId, slotCount: availableSlots.length });
  } else {
    console.log("No available slots, skipping email", { userId });
  }

  // Update user.lastNotifiedSlots and user.lastNotifiedAt
  await updateUserNotificationState(userId, currentSlotIds);

  return { emailSent: availableSlots.length > 0 };
}

/**
 * Load user from users table.
 */
async function getUser(userId: string): Promise<UserPreferences | null> {
  const response = await docClient.send(
    new GetCommand({
      TableName: DYNAMODB_TABLE_NAME,
      Key: { userId },
    })
  );

  return (response.Item as UserPreferences) ?? null;
}

/**
 * Query state table for available slots matching user preferences.
 */
async function getAvailableSlotsForUser(user: UserPreferences): Promise<SlotStateRecord[]> {
  const availableSlots: SlotStateRecord[] = [];

  // Determine which courts to query
  const courtsToQuery = user.courts.length > 0 ? user.courts : [];

  // If user wants all courts but has none specified, we'd need to scan the entire table
  // For now, require users to specify courts (avoid expensive scan)
  if (courtsToQuery.length === 0) {
    console.warn("User has no courts specified, cannot query slots", { userId: user.userId });
    return [];
  }

  // Query next 7 days for each court
  const today = new Date();
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(today);
    date.setDate(date.getDate() + i);
    dates.push(date.toISOString().split("T")[0]); // YYYY-MM-DD
  }

  // Query each court+date combination
  for (const courtId of courtsToQuery) {
    for (const date of dates) {
      try {
        const response = await docClient.send(
          new QueryCommand({
            TableName: DYNAMODB_STATE_TABLE_NAME,
            KeyConditionExpression: "courtDate = :courtDate",
            FilterExpression: "available = :true",
            ExpressionAttributeValues: {
              ":courtDate": `${courtId}#${date}`,
              ":true": true,
            },
          })
        );

        const slots = (response.Items ?? []) as SlotStateRecord[];

        // Filter by user's day/time preferences
        for (const slot of slots) {
          if (slotMatchesDayAndTime(slot.date, slot.startTime, user.dayTimeWindows)) {
            availableSlots.push(slot);
          }
        }
      } catch (error) {
        console.error("Failed to query slots", {
          courtId,
          date,
          error: error instanceof Error ? error.message : String(error),
        });
        // Continue with next court/date
      }
    }
  }

  return availableSlots;
}

/**
 * Send notification email to user.
 */
async function sendNotificationEmail(
  user: UserPreferences,
  slots: SlotStateRecord[]
): Promise<void> {
  // Group slots by court for better readability
  const slotsByCourt = slots.reduce((acc, slot) => {
    if (!acc[slot.courtId]) {
      acc[slot.courtId] = [];
    }
    acc[slot.courtId].push(slot);
    return acc;
  }, {} as Record<string, SlotStateRecord[]>);

  // Build plain text body
  let textBody = `Hi ${user.name},\n\nThere are ${slots.length} available tennis court slots matching your preferences:\n\n`;

  // Build HTML body
  let htmlBody = `
    <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          h2 { color: #2c5282; }
          .court-section { margin-bottom: 30px; }
          .court-name { font-size: 18px; font-weight: bold; color: #2c5282; margin-bottom: 10px; }
          .slot { 
            padding: 12px; 
            margin: 8px 0; 
            background-color: #f7fafc; 
            border-left: 4px solid #48bb78; 
            border-radius: 4px;
          }
          .slot-time { font-weight: bold; color: #2d3748; }
          .slot-details { color: #718096; font-size: 14px; }
          .book-button {
            display: inline-block;
            margin-top: 8px;
            padding: 8px 16px;
            background-color: #48bb78;
            color: white !important;
            text-decoration: none;
            border-radius: 4px;
            font-weight: bold;
          }
          .book-button:hover { background-color: #38a169; }
          .footer { margin-top: 30px; padding-top: 20px; border-top: 1px solid #e2e8f0; color: #718096; }
        </style>
      </head>
      <body>
        <h2>🎾 ${slots.length} Tennis Court${slots.length === 1 ? "" : "s"} Available!</h2>
        <p>Hi ${user.name},</p>
        <p>Great news! We found ${slots.length} available tennis court slot${slots.length === 1 ? "" : "s"} matching your preferences:</p>
  `;

  for (const [courtId, courtSlots] of Object.entries(slotsByCourt)) {
    const courtConfig = getCourtConfig(courtId);
    const courtName = courtConfig?.displayName ?? courtId;

    textBody += `${courtName}:\n`;
    htmlBody += `<div class="court-section"><div class="court-name">📍 ${courtName}</div>`;

    // Sort by date, then time
    courtSlots.sort((a, b) => {
      const dateCompare = a.date.localeCompare(b.date);
      if (dateCompare !== 0) return dateCompare;
      return a.startTime.localeCompare(b.startTime);
    });

    for (const slot of courtSlots) {
      const dayName = new Date(slot.date + "T12:00:00Z").toLocaleDateString("en-GB", {
        weekday: "short",
      });

      // Plain text
      textBody += `  ${dayName} ${slot.date} at ${slot.startTime} - £${slot.cost.toFixed(2)} (${slot.spaces} space${slot.spaces === 1 ? "" : "s"})\n`;
      textBody += `  Book: ${slot.bookingUrl}\n\n`;

      // HTML with booking button
      htmlBody += `
        <div class="slot">
          <div class="slot-time">${dayName} ${slot.date} at ${slot.startTime}</div>
          <div class="slot-details">£${slot.cost.toFixed(2)} • ${slot.spaces} space${slot.spaces === 1 ? "" : "s"} available</div>
          <a href="${slot.bookingUrl}" class="book-button">Book Now</a>
        </div>
      `;
    }

    textBody += "\n";
    htmlBody += `</div>`;
  }

  textBody += `Book quickly before they're gone!\n\nBest regards,\nTennis Court Notifier`;

  htmlBody += `
        <div class="footer">
          <p><strong>Book quickly before they're gone!</strong></p>
          <p>Best regards,<br>Tennis Court Notifier</p>
        </div>
      </body>
    </html>
  `;

  // Send email via SES with HTML only (better rendering on iPhone)
  await sesClient.send(
    new SendEmailCommand({
      Source: SES_DEFAULT_SENDER,
      Destination: {
        ToAddresses: [user.email],
      },
      Message: {
        Subject: {
          Data: `🎾 ${slots.length} tennis court${slots.length === 1 ? "" : "s"} available!`,
        },
        Body: {
          Html: {
            Data: htmlBody,
          },
        },
      },
    })
  );
}

/**
 * Update user's lastNotifiedSlots and lastNotifiedAt.
 */
async function updateUserNotificationState(
  userId: string,
  slotIds: string[]
): Promise<void> {
  await docClient.send(
    new UpdateCommand({
      TableName: DYNAMODB_TABLE_NAME,
      Key: { userId },
      UpdateExpression: "SET lastNotifiedSlots = :slots, lastNotifiedAt = :timestamp",
      ExpressionAttributeValues: {
        ":slots": slotIds,
        ":timestamp": new Date().toISOString(),
      },
    })
  );
}
