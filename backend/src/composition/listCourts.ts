import { bookingUrlTemplate } from "../adapters/booking-providers/bookingUrlTemplate";
import { ListCourts } from "../application/use-cases/ListCourts";
import { MAX_COURTS, MAX_SUBSCRIPTION_ROWS } from "../config/preferencePolicy";
import type { Court } from "../domain/courts/Court";
import { CourtCatalogue } from "../domain/courts/CourtCatalogue";
import { COURTS } from "../domain/courts/courts";

/** What the list-courts handler needs besides its logger. */
export interface ListCourtsWiring {
  readonly listCourts: ListCourts;
  readonly bookingUrlTemplate: (venue: Court["venue"]) => string;
}

/**
 * The list-courts function's use case and the per-system booking template builder (S12 R17.1). It takes no
 * environment, because the function has none beyond the TennisFunction defaults (S10 R3.1), and it imports no SDK
 * client, so the bundle can't reach DynamoDB, SQS or SES (R2.8).
 *
 * The policy is built here from the same COURTS and config values as savePreferences.ts, rather than imported from
 * it, because that module pulls in the DynamoDB client. listCourts.test.ts checks the two policies agree.
 */
export function buildListCourts(): ListCourtsWiring {
  return {
    listCourts: new ListCourts({
      catalogue: new CourtCatalogue(COURTS),
      maxCourts: MAX_COURTS,
      maxSubscriptionRows: MAX_SUBSCRIPTION_ROWS,
    }),
    bookingUrlTemplate,
  };
}
