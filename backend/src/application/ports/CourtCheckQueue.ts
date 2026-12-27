import { z } from "zod";
import type { CourtId } from "../../domain/courts/CourtId";

/**
 * The court-check message body. It lives next to its port (D7) so the producer (SqsCourtCheckQueue) and the
 * consumer (the worker entrypoint) share one definition without the entrypoint importing an adapter. Strict, so a
 * producer that starts sending extra fields fails loudly instead of being silently half-read.
 */
export const CourtCheckMessage: z.ZodType<{ courtId: string }> = z.object({ courtId: z.string().min(1) }).strict();
export type CourtCheckMessage = z.infer<typeof CourtCheckMessage>;

export interface CourtCheckQueue {
  /** One message per court. Throws if any message isn't accepted. */
  enqueue(courtIds: readonly CourtId[]): Promise<void>;
}
