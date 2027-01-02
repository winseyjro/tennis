// TennisFunction entry for the Subscription_Sync: wiring only (R14.2). It imports the stream decoder directly, as
// stream-handler.ts imports decodeSlotChange: the other entrypoint → adapter import the layer rules allow (D20,
// SOFTWARE_ARCHITECTURE.md §8). Composition runs once per cold start, at import, and parses
// COURT_SUBSCRIPTION_TABLE and USER_NOTIFICATION_QUEUE_URL then, so a missing variable fails the first invocation with its name.
import { decodePreferencesChange } from "../../adapters/dynamodb/streams/decodePreferencesChange";
import { buildQueueSavedEmail, buildQueueWelcome, buildSyncSubscriptions, subscriptionSyncClock } from "../../composition/syncSubscriptions";
import { logger } from "../shared/observability";
import { createSubscriptionSyncHandler, type SubscriptionSyncHandler } from "./createSubscriptionSyncHandler";

export const handler: SubscriptionSyncHandler = createSubscriptionSyncHandler({
  decode: decodePreferencesChange,
  syncSubscriptions: buildSyncSubscriptions(),
  queueWelcome: buildQueueWelcome(),
  queueSaved: buildQueueSavedEmail(),
  clock: subscriptionSyncClock,
  logger,
});
