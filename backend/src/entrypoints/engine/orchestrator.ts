// TennisFunction entry for the Orchestrator: wiring only (D8). Composition runs once per cold start, at import, and
// parses COURT_CHECK_QUEUE_URL then, so a missing variable fails the first invocation with its name.
import { buildQueueCourtChecks } from "../../composition/queueCourtChecks";
import { logger } from "../shared/observability";
import { createOrchestratorHandler, type OrchestratorHandler } from "./createOrchestratorHandler";

export const handler: OrchestratorHandler = createOrchestratorHandler({
    queueCourtChecks: buildQueueCourtChecks(),
    logger,
});
