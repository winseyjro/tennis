/**
 * Types for court availability state tracking and change detection.
 */

import type { NormalizedSlot } from "./booking-provider";
import type { CourtConfig } from "../src/config";

// ---------------------------------------------------------------------------
// Change Detection Types
// ---------------------------------------------------------------------------

/**
 * Type of change detected in a slot's availability.
 */
export enum SlotChangeType {
  /** Slot wasn't available in previous check */
  NEW = "new",
  /** Slot exists but details changed (spaces, cost, etc.) */
  CHANGED = "changed",
  /** Slot was available before but is no longer */
  REMOVED = "removed",
  /** Slot exists and unchanged */
  UNCHANGED = "unchanged",
}

/**
 * Extended slot with change tracking information.
 */
export interface SlotWithChange extends NormalizedSlot {
  /** Type of change detected */
  changeType: SlotChangeType;
  /** Previous state (if CHANGED or REMOVED) */
  previousState?: SlotStateRecord;
}

// ---------------------------------------------------------------------------
// DynamoDB State Record
// ---------------------------------------------------------------------------

/**
 * Court availability state stored in DynamoDB.
 * 
 * Table: tennis-court-availability-state
 * PK: courtDate (e.g., "battersea-park-tennis#2026-11-15")
 * SK: startTime (e.g., "09:00")
 */
export interface SlotStateRecord {
  /** Partition key: courtId#date */
  courtDate: string;
  /** Sort key: start time HH:mm */
  startTime: string;
  /** Whether this slot is available for booking */
  available: boolean;
  /** Number of available spaces */
  spaces: number;
  /** Cost in pounds (decimal) */
  cost: number;
  /** Court ID (denormalized for easier querying) */
  courtId: string;
  /** Date in YYYY-MM-DD format (denormalized for easier querying) */
  date: string;
  /** TTL for automatic cleanup (Unix timestamp in seconds) */
  ttl: number;
  /** Last update timestamp (ISO 8601) */
  updatedAt: string;

  // Legacy fields (kept for backward compatibility with stateDiffer)
  /** End time HH:mm */
  endTime?: string;
  /** Cost in pence */
  costPence?: number;
  /** Booking URL */
  bookingUrl?: string;
  /** Last time this slot was seen (ISO timestamp) */
  lastSeen?: string;
  /** Check run ID for debugging */
  checkRunId?: string;
}

// ---------------------------------------------------------------------------
// State Comparison Result
// ---------------------------------------------------------------------------

/**
 * Result of comparing current slots against previous state.
 */
export interface StateComparisonResult {
  /** Slots that are new or changed */
  changedSlots: SlotWithChange[];
  /** Slots that are unchanged */
  unchangedSlots: SlotWithChange[];
  /** Slots that were removed (previously available, now gone) */
  removedSlots: SlotWithChange[];
  /** All slots with change annotations */
  allSlots: SlotWithChange[];
}

// ---------------------------------------------------------------------------
// Helper Functions
// ---------------------------------------------------------------------------

/**
 * Creates a partition key for state table.
 */
export function createCourtDateKey(courtId: string, date: string): string {
  return `${courtId}#${date}`;
}

/**
 * Parses a courtDate key back into components.
 */
export function parseCourtDateKey(courtDate: string): { courtId: string; date: string } {
  const [courtId, date] = courtDate.split("#");
  return { courtId, date };
}

/**
 * Creates a TTL timestamp (Unix seconds) for a given number of days from now.
 */
export function createTTL(daysFromNow: number): number {
  const now = Date.now();
  const ttlMs = now + daysFromNow * 24 * 60 * 60 * 1000;
  return Math.floor(ttlMs / 1000);
}

/**
 * Converts a NormalizedSlot to a SlotStateRecord.
 */
export function slotToStateRecord(
  slot: NormalizedSlot,
  courtId: string,
  date: string,
  checkRunId: string
): SlotStateRecord {
  return {
    courtDate: createCourtDateKey(courtId, date),
    startTime: slot.startTime,
    available: true, // Provider only returns available slots
    spaces: slot.spaces,
    cost: slot.costPence / 100, // Convert pence to pounds
    courtId,
    date,
    ttl: createTTL(7), // Keep state for 7 days
    updatedAt: new Date().toISOString(),
    // Legacy fields for backward compatibility
    endTime: slot.endTime,
    costPence: slot.costPence,
    bookingUrl: slot.bookingUrl,
    lastSeen: new Date().toISOString(),
    checkRunId,
  };
}

/**
 * Checks if two slots have the same time window.
 */
export function sameTimeWindow(
  a: { startTime: string; endTime?: string },
  b: { startTime: string; endTime?: string }
): boolean {
  return a.startTime === b.startTime && (a.endTime ?? "") === (b.endTime ?? "");
}

/**
 * Checks if slot details changed (spaces or cost).
 */
export function slotDetailsChanged(
  current: NormalizedSlot,
  previous: SlotStateRecord
): boolean {
  return (
    current.spaces !== previous.spaces ||
    current.costPence !== previous.costPence
  );
}
