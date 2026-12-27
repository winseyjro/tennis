import { BookingProviderRegistry } from "../adapters/booking-providers/BookingProviderRegistry";
import { BetterApiClient } from "../adapters/booking-providers/better/BetterApiClient";
import { BetterProvider } from "../adapters/booking-providers/better/BetterProvider";
import { systemClock } from "../adapters/clock/systemClock";
import { DynamoSlotRepository } from "../adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoTable } from "../adapters/dynamodb/DynamoTable";
import type { Clock } from "../application/ports/Clock";
import { CheckCourtAvailability } from "../application/use-cases/CheckCourtAvailability";
import { loadEnv, WorkerEnv } from "../config/env";
import { CourtCatalogue } from "../domain/courts/CourtCatalogue";
import { COURTS } from "../domain/courts/courts";
import { documentClient } from "./clients";

/**
 * The one clock for the worker: the use case's write times and the handler's message ages read the same source. It
 * is exported from here because worker.ts may import only its factory, this module and the logger (S05 D15).
 */
export const workerClock: Clock = systemClock;

/**
 * The worker's use case with its production adapters. Without an argument it parses process.env, so a function
 * deployed without COURT_AVAILABILITY_TABLE fails at cold start naming the variable; tests pass an explicit env.
 */
export function buildCheckCourtAvailability(env: WorkerEnv = loadEnv(WorkerEnv)): CheckCourtAvailability {
  return new CheckCourtAvailability(
    new CourtCatalogue(COURTS),
    new BookingProviderRegistry({ better: new BetterProvider(new BetterApiClient()) }),
    new DynamoSlotRepository(new DynamoTable(documentClient(), env.COURT_AVAILABILITY_TABLE)),
    workerClock,
  );
}
