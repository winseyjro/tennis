import { z } from "zod";

/**
 * One stored NotificationHistory item (DATA_MODEL.md §3.4). This file is the only place its attribute names live
 * (SOFTWARE_ARCHITECTURE.md §6.1).
 */
export interface NotificationHistoryItem {
  /** Partition key, the user's Cognito `sub`. */
  userId: string;
  /** Sort key, exactly `Date.toISOString()` form, so string order is time order for years 1970–9999 (D18). */
  sentAt: string;
  /** SlotId strings, sorted, at least one. */
  slotIds: string[];
  /** Always the length of slotIds. */
  slotCount: number;
  deliveryStatus: "sent" | "failed" | "bounced";
  /** Absent when the send failed. */
  sesMessageId?: string;
  /** Epoch seconds, 90 days after sentAt (D8). */
  ttl: number;
}

/**
 * Only the exact form toISOString writes, because sentAt is the sort key: "…09Z" and "…09.000Z" would be two keys
 * for one instant, and an offset form would sort out of time order.
 */
function isIsoInstant(value: string): boolean {
  const at: Date = new Date(value);
  return !Number.isNaN(at.getTime()) && at.toISOString() === value;
}

/**
 * Parsed on every read (rule 3). Strict, so a legacy-shaped item (`lastNotifiedSlots`) or a hand edit fails loudly
 * instead of being read with fields dropped. User IDs and slot IDs are checked by the domain factories in the mapper.
 */
export const NotificationHistoryItem: z.ZodType<NotificationHistoryItem> = z
  .object({
    userId: z.string(),
    sentAt: z.string().refine(isIsoInstant, "must be an ISO 8601 UTC instant in toISOString form"),
    slotIds: z.array(z.string()).min(1, "must list at least one slot"),
    slotCount: z.number().int().positive(),
    deliveryStatus: z.enum(["sent", "failed", "bounced"]),
    sesMessageId: z.string().optional(),
    ttl: z.number().int().nonnegative(),
  })
  .strict()
  // Zod still runs this when a field check above failed, so a non-array slotIds is left to its own issue.
  .refine(
    (item: { slotIds: unknown; slotCount: unknown }): boolean =>
      !Array.isArray(item.slotIds) || item.slotCount === item.slotIds.length,
    { path: ["slotCount"], message: "must equal the number of slotIds" },
  );
