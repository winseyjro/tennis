// TennisFunction entry for the support-inbox Forwarder: wiring only (D8). Composition runs once per cold start, at
// import, and parses INBOUND_BUCKET, FORWARD_TO and FORWARDING_ADDRESS then, so a missing variable fails with its name.
import { buildForwardSupportEmail } from "../../composition/forwardSupportEmail";
import { logger } from "../shared/observability";
import { createForwardSupportEmailHandler, type ForwardSupportEmailHandler } from "./createForwardSupportEmailHandler";
export const handler: ForwardSupportEmailHandler = createForwardSupportEmailHandler({
  forwardSupportEmail: buildForwardSupportEmail(logger),
  logger,
});
