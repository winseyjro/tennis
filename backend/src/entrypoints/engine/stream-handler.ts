// TennisFunction entry for the Stream_Handler: wiring only (D8). The stream handler needs no use case, so it wires
// the stream decoder directly: the one entrypoint → adapter import the layer rules allow (SOFTWARE_ARCHITECTURE.md §8).
// It reads no environment variable.
import { decodeSlotChange } from "../../adapters/dynamodb/streams/decodeSlotChange";
import { logger } from "../shared/observability";
import { createStreamHandler, type StreamHandler } from "./createStreamHandler";

export const handler: StreamHandler = createStreamHandler({
  decode: decodeSlotChange,
  logger,
});
