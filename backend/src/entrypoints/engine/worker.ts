// TennisFunction entry for the Worker: wiring only (D8). Composition runs once per cold start, at import, and parses
// COURT_AVAILABILITY_TABLE then, so a missing variable fails the first invocation with its name.
import { buildCheckCourtAvailability, workerClock } from "../../composition/checkCourtAvailability";
import { logger } from "../shared/observability";
import { createWorkerHandler, type WorkerHandler } from "./createWorkerHandler";

export const handler: WorkerHandler = createWorkerHandler({
  checkCourt: buildCheckCourtAvailability(),
  clock: workerClock,
  logger,
});
