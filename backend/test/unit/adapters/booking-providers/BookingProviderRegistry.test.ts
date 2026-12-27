import type { BookingProvider } from "../../../../src/application/ports/BookingProvider";
import { BookingProviderRegistry } from "../../../../src/adapters/booking-providers/BookingProviderRegistry";
import { FakeBookingProvider } from "../../../fakes/FakeBookingProvider";
import { testCourt } from "../../application/courts";
import { HIGHBURY } from "./better/betterFixtures";

describe("BookingProviderRegistry.forCourt (BookingProviders port)", () => {
  it("returns the provider registered for the court's booking system", () => {
    const better: BookingProvider = new FakeBookingProvider();

    expect(new BookingProviderRegistry({ better }).forCourt(HIGHBURY)).toBe(better);
  });

  it("returns the same provider for every court on that system", () => {
    const better: BookingProvider = new FakeBookingProvider();
    const registry: BookingProviderRegistry = new BookingProviderRegistry({ better });

    expect(registry.forCourt(testCourt("court-a"))).toBe(better);
    expect(registry.forCourt(testCourt("court-b"))).toBe(better);
  });
});
