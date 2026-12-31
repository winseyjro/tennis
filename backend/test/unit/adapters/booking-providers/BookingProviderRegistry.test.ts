import type { BookingProvider } from "../../../../src/application/ports/BookingProvider";
import { BookingProviderRegistry } from "../../../../src/adapters/booking-providers/BookingProviderRegistry";
import type { Court } from "../../../../src/domain/courts/Court";
import { FakeBookingProvider } from "../../../fakes/FakeBookingProvider";
import { testCourt } from "../../application/courts";
import { HIGHBURY } from "./better/betterFixtures";
import { BROCKWELL } from "./clubspark/clubsparkFixtures";

describe("BookingProviderRegistry.forCourt (BookingProviders port)", () => {
  it("returns the provider registered for the court's booking system", () => {
    const better: BookingProvider = new FakeBookingProvider();
    const clubspark: BookingProvider = new FakeBookingProvider();
    expect(new BookingProviderRegistry({ better, clubspark }).forCourt(HIGHBURY)).toBe(better);
  });

  it("returns the same provider for every court on that system", () => {
    const better: BookingProvider = new FakeBookingProvider();
    const clubspark: BookingProvider = new FakeBookingProvider();
    const registry: BookingProviderRegistry = new BookingProviderRegistry({ better, clubspark });
    expect(registry.forCourt(testCourt("court-a"))).toBe(better);
    expect(registry.forCourt(testCourt("court-b"))).toBe(better);
  });

  it("S12 returns the ClubSpark provider for every ClubSpark catalogue court", () => {
    const better: BookingProvider = new FakeBookingProvider();
    const clubspark: BookingProvider = new FakeBookingProvider();
    const registry: BookingProviderRegistry = new BookingProviderRegistry({ better, clubspark });
    const clubSparkCourts: Court[] = [BROCKWELL]; // the ClubSpark courts are withheld from COURTS
    expect(clubSparkCourts).toHaveLength(1);
    for (const court of clubSparkCourts) expect(registry.forCourt(court)).toBe(clubspark);
  });
});
