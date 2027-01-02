import { S3RawEmailStore } from "../adapters/s3/S3RawEmailStore";
import { SesRawEmailSender } from "../adapters/ses/SesRawEmailSender";
import { type ForwardLogger, ForwardSupportEmail } from "../application/use-cases/ForwardSupportEmail";
import { loadEnv, SupportForwarderEnv } from "../config/env";
import { s3Client, sesClient } from "./clients";
/**
 * The support-inbox use case with its production adapters. Without an env it parses process.env, so a function
 * deployed without one of its three variables fails at cold start naming it (S16 R6.2); tests pass an explicit env.
 */
export function buildForwardSupportEmail(
  logger: ForwardLogger,
  env: SupportForwarderEnv = loadEnv(SupportForwarderEnv),
): ForwardSupportEmail {
  return new ForwardSupportEmail(new S3RawEmailStore(s3Client(), env.INBOUND_BUCKET), new SesRawEmailSender(sesClient()), logger, {
    forwardTo: env.FORWARD_TO,
    forwardingAddress: env.FORWARDING_ADDRESS,
  });
}
