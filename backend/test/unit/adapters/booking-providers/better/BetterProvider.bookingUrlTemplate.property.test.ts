// Feature: 10-frontend-app, Property 9: A booking template gives the same URL as bookingUrl
// **Validates: Requirements 2.5, 2.6**
import * as fc from "fast-check";

import {
  bookingUrl,
  bookingUrlTemplate,
} from "../../../../../src/adapters/booking-providers/better/BetterProvider";
import type { Court } from "../../../../../src/domain/courts/Court";
import { COURTS } from "../../../../../src/domain/courts/courts";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { dateString } from "./betterArbitraries";

const RUNS: number = 100;

const catalogueCourt: fc.Arbitrary<Court> = fc.constantFrom(...COURTS);
const londonDate: fc.Arbitrary<LondonDate> = dateString.map((date: string) => LondonDate.parse(date));

describe("S10 R2.6 Property 9: a booking template gives the same URL as bookingUrl", () => {
  // Awaited even though the property is synchronous: fast-check 5's assert reports a failure as a rejected promise,
  // which an un-awaited call loses or turns into a crash of the Jest process.
  it("for every catalogue court and London date, the template with {date} filled in equals bookingUrl", async () => {
    await fc.assert(
      fc.property(catalogueCourt, londonDate, (court: Court, date: LondonDate) => {
        expect(bookingUrlTemplate(court.venue).replace("{date}", date.toString())).toBe(
          bookingUrl(court.venue, date),
        );
      }),
      { numRuns: RUNS },
    );
  });
});
