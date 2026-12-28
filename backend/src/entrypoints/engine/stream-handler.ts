// TennisFunction entry for the Stream_Handler: wiring only (D8). It imports the stream decoder directly: one of the two
// entrypoint → adapter imports the layer rules allow (SOFTWARE_ARCHITECTURE.md §8, S06 R13.2). Composition runs once
// per cold start, at import, and parses COURT_SUBSCRIPTION_TABLE and USER_NOTIFICATION_QUEUE_URL then, so a missing
// variable fails the first invocation with its name.
import { decodeSlotChange } from "../../adapters/dynamodb/streams/decodeSlotChange";
import { buildFindSubscribers } from "../../composition/findSubscribers";
import { logger } from "../shared/observability";
import { createStreamHandler, type StreamHandler } from "./createStreamHandler";
export const handler: StreamHandler = createStreamHandler({
  decode: decodeSlotChange,
  findSubscribers: buildFindSubscribers(),
  logger,
});
