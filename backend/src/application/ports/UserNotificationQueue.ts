import { z } from "zod";
import type { UserId } from "../../domain/shared/UserId";

/**
 * What a message asks the notifier to send (S14 D5). "welcome" is the first-save email. A message with no `kind` is a
 * slot-opened alert, so bodies the stream handler already sends, and any message in the queue during a deploy, keep
 * their bytes and meaning.
 */
export const NotificationKind: z.ZodEnum<{ welcome: "welcome" }> = z.enum(["welcome"]);
export type NotificationKind = z.infer<typeof NotificationKind>;

/**
 * The user-notification message body. It lives next to its port (D22, S02 D7) so S06's producer (the SQS adapter
 * fed by FindSubscribersForOpenedSlots) and consumer (the notifier entrypoint) share one definition. Only a non-empty
 * string is required here: the consumer turns it into a UserId, which is where the UUID format is enforced. Strict,
 * so a producer that starts sending extra fields fails loudly instead of being silently half-read.
 */
export const UserNotificationMessage: z.ZodType<{ userId: string; kind?: NotificationKind | undefined }> = z
  .object({ userId: z.string().min(1), kind: NotificationKind.optional() })
  .strict();
export type UserNotificationMessage = z.infer<typeof UserNotificationMessage>;

export interface UserNotificationQueue {
  /** One message per user. Throws if any message isn't accepted. */
  enqueue(userIds: readonly UserId[]): Promise<void>;
  /** S14 D5: one `kind: "welcome"` message for one user. Throws if it isn't accepted. */
  enqueueWelcome(userId: UserId): Promise<void>;
}
