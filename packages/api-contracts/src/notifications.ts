import { z } from "zod";

export const NotificationSlot = z
  .object({
    courtId: z.string().min(1).max(64),
    date: z.iso.date(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  })
  .strict();
export type NotificationSlot = z.infer<typeof NotificationSlot>;

// sesMessageId is deliberately absent: it is an internal delivery detail and never leaves the backend (S07 R8.6).
export const NotificationView = z
  .object({
    sentAt: z.iso.datetime(),
    slots: z.array(NotificationSlot).min(1).max(1000),
    slotCount: z.number().int().min(1).max(1000),
    deliveryStatus: z.enum(["sent", "failed", "bounced"]),
  })
  .strict();
export type NotificationView = z.infer<typeof NotificationView>;

export const NotificationsResponse = z
  .object({ items: z.array(NotificationView).max(100), nextCursor: z.string().min(1).max(512).nullable() })
  .strict();
export type NotificationsResponse = z.infer<typeof NotificationsResponse>;

// Not strict: the handler reads only `cursor`, and an unrelated query parameter shouldn't turn a read into a 400.
export const NotificationsQuery = z.object({ cursor: z.string().min(1).max(512).optional() });
export type NotificationsQuery = z.infer<typeof NotificationsQuery>;
