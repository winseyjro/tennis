import { z } from "zod";
import type { UserId } from "../../domain/shared/UserId";

/**
 * The user-notification message body. It lives next to its port (D22, S02 D7) so S06's producer (the SQS adapter
 * fed by FindSubscribersForOpenedSlots) and consumer (the notifier entrypoint) share one definition. Only a non-empty
 * string is required here: the consumer turns it into a UserId, which is where the UUID format is enforced. Strict,
 * so a producer that starts sending extra fields fails loudly instead of being silently half-read.
 */
export const UserNotificationMessage: z.ZodType<{ userId: string }> = z.object({ userId: z.string().min(1) }).strict();
export type UserNotificationMessage = z.infer<typeof UserNotificationMessage>;

export interface UserNotificationQueue {
  /** One message per user. Throws if any message isn't accepted. */
  enqueue(userIds: readonly UserId[]): Promise<void>;
}
