import { SqsCourtCheckQueue } from "../adapters/sqs/SqsCourtCheckQueue";
import { QueueCourtChecks } from "../application/use-cases/QueueCourtChecks";
import { loadEnv, OrchestratorEnv } from "../config/env";
import { CourtCatalogue } from "../domain/courts/CourtCatalogue";
import { COURTS } from "../domain/courts/courts";
import { sqsClient } from "./clients";

/**
 * The orchestrator's use case with its production adapters. Without an argument it parses process.env, so a function
 * deployed without COURT_CHECK_QUEUE_URL fails at cold start naming the variable; tests pass an explicit env.
 */
export function buildQueueCourtChecks(env: OrchestratorEnv = loadEnv(OrchestratorEnv)): QueueCourtChecks {
  return new QueueCourtChecks(
    new CourtCatalogue(COURTS),
    new SqsCourtCheckQueue(sqsClient(), env.COURT_CHECK_QUEUE_URL),
  );
}
