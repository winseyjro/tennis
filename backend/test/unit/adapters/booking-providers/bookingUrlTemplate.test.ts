// The booking template GET /courts sends per court (S10 R2.5), chosen by booking system (S12 R17.1, design D13, Q8).
import {
  bookingUrlTemplate as betterBookingUrlTemplate,
} from "../../../../src/adapters/booking-providers/better/BetterProvider";
import { bookingUrlTemplate } from "../../../../src/adapters/booking-providers/bookingUrlTemplate";
import type { Court } from "../../../../src/domain/courts/Court";
import { COURTS } from "../../../../src/domain/courts/courts";
import { BROCKWELL } from "./clubspark/clubsparkFixtures";

describe("S12 R17.1 bookingUrlTemplate picks the template by booking system", () => {
  it("gives every Better catalogue court Better's template, with {date}", () => {
    const better: Court[] = COURTS.filter((court: Court) => court.venue.system === "better");
    expect(better).toHaveLength(10);
    for (const court of better) {
      if (court.venue.system !== "better") throw new Error("filtered to Better courts");
      expect(bookingUrlTemplate(court.venue)).toBe(betterBookingUrlTemplate(court.venue));
      expect(bookingUrlTemplate(court.venue)).toContain("{date}");
    }
  });

  it("S17 R3.5 gives each New_Court Better's by-time booking link template", () => {
    const newIds: string[] = COURTS.slice(3).map((court: Court) => court.id.value);
    expect(newIds).toHaveLength(7);
    for (const court of COURTS.slice(3)) {
      if (court.venue.system !== "better") throw new Error("New_Courts are Better courts");
      expect(bookingUrlTemplate(court.venue)).toBe(
        `https://bookings.better.org.uk/location/${court.venue.venueSlug}/${court.venue.activitySlug}/{date}/by-time`,
      );
    }
  });
  // LTA Play's venue page has no known date parameter, so the template is the page itself (Q8 option 1).
  it("gives every ClubSpark catalogue court its bookingPageUrl, without {date}", () => {
    const clubSpark: Court[] = [BROCKWELL]; // the ClubSpark courts are withheld from COURTS
    expect(clubSpark).toHaveLength(1);
    for (const court of clubSpark) {
      if (court.venue.system !== "clubspark") throw new Error("filtered to ClubSpark courts");
      expect(bookingUrlTemplate(court.venue)).toBe(court.venue.bookingPageUrl);
      expect(bookingUrlTemplate(court.venue)).not.toContain("{date}");
    }
  });
});
