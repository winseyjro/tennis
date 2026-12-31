// Feature: 10-frontend-app, Property 9: A booking template gives the same URL as bookingUrl
// **Validates: Requirements 2.5, 2.6**
import * as fc from "fast-check";

import {
  bookingUrl,
  bookingUrlTemplate,
} from "../../../../../src/adapters/booking-providers/better/BetterProvider";
import type { BetterVenue, Court } from "../../../../../src/domain/courts/Court";
import { COURTS } from "../../../../../src/domain/courts/courts";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { dateString } from "./betterArbitraries";

const RUNS: number = 100;

// S12: only Better courts have a Better template; ClubSpark courts link to their bookingPageUrl (S12 D13).
const BETTER_VENUES: readonly BetterVenue[] = COURTS.flatMap((court: Court): BetterVenue[] =>
  court.venue.system === "better" ? [court.venue] : [],
);
const betterVenue: fc.Arbitrary<BetterVenue> = fc.constantFrom(...BETTER_VENUES);
const londonDate: fc.Arbitrary<LondonDate> = dateString.map((date: string) => LondonDate.parse(date));

describe("S10 R2.6 Property 9: a booking template gives the same URL as bookingUrl", () => {
  // Awaited even though the property is synchronous: fast-check 5's assert reports a failure as a rejected promise,
  // which an un-awaited call loses or turns into a crash of the Jest process.
  it("for every Better catalogue court and London date, the filled-in template equals bookingUrl", async () => {
    await fc.assert(
      fc.property(betterVenue, londonDate, (venue: BetterVenue, date: LondonDate) => {
        expect(bookingUrlTemplate(venue).replace("{date}", date.toString())).toBe(bookingUrl(venue, date));
      }),
      { numRuns: RUNS },
    );
  });
});
