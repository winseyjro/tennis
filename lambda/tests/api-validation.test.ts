/**
 * API Validation Tests
 * 
 * These tests make REAL API calls to validate that our court configurations
 * are correct and the venues/activities actually exist.
 * 
 * Run these occasionally to ensure our configuration stays in sync with the APIs.
 * Skip in CI if you don't want external API dependencies.
 */

import { COURT_CONFIGS } from "../src/config";
import * as betterClient from "../src/betterClient";
import * as clubsparkClient from "../src/clubsparkClient";
import { BetterProvider } from "../src/providers/betterProvider";
import { ClubSparkProvider } from "../src/providers/clubsparkProvider";

// These tests hit real APIs - mark as slow
jest.setTimeout(30000);

describe("Better.org.uk API Validation", () => {
  const betterCourts = COURT_CONFIGS.filter(
    (c) => c.provider instanceof BetterProvider
  );

  // Skip if no network or in CI
  const describeOrSkip = process.env.SKIP_API_TESTS ? describe.skip : describe;

  describeOrSkip("Real API calls", () => {
    it("should fetch available dates for all Better courts", async () => {
      for (const court of betterCourts) {
        console.log(`Testing Better court: ${court.displayName}`);

        expect(court.activityIdentifier).toBeDefined();

        try {
          const dates = await betterClient.fetchAvailableDates(
            court.venueIdentifier,
            court.activityIdentifier!
          );

          expect(Array.isArray(dates)).toBe(true);
          expect(dates.length).toBeGreaterThan(0);

          // Dates should have the expected structure
          if (dates.length > 0) {
            expect(dates[0]).toHaveProperty("raw");
            expect(dates[0]).toHaveProperty("full_date_pretty");
            expect(dates[0].raw).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          }

          console.log(
            `  ✓ ${court.displayName}: ${dates.length} dates available`
          );
        } catch (error) {
          throw new Error(
            `Failed to fetch dates for ${court.displayName} (${court.id}): ${error}`
          );
        }
      }
    });

    it("should fetch time slots for all Better courts", async () => {
      for (const court of betterCourts) {
        console.log(`Testing slots for: ${court.displayName}`);

        expect(court.activityIdentifier).toBeDefined();

        // Get available dates first
        const dates = await betterClient.fetchAvailableDates(
          court.venueIdentifier,
          court.activityIdentifier!
        );

        expect(dates.length).toBeGreaterThan(0);

        // Test the first available date
        const testDate = dates[0].raw;

        try {
          const slots = await betterClient.fetchSlots(
            court.venueIdentifier,
            court.activityIdentifier!,
            testDate
          );

          expect(Array.isArray(slots)).toBe(true);

          // Even if all slots are booked, we should get some results
          console.log(`  ✓ ${court.displayName}: ${slots.length} slots returned`);

          // Validate slot structure if we got any
          if (slots.length > 0) {
            const slot = slots[0];
            expect(slot).toHaveProperty("starts_at");
            expect(slot).toHaveProperty("ends_at");
            expect(slot).toHaveProperty("spaces");
            expect(slot).toHaveProperty("price");
            expect(slot).toHaveProperty("action_to_show");
            expect(slot.starts_at).toHaveProperty("format_24_hour");
            expect(slot.starts_at.format_24_hour).toMatch(/^\d{2}:\d{2}$/);
          }
        } catch (error) {
          throw new Error(
            `Failed to fetch slots for ${court.displayName} (${court.id}) on ${testDate}: ${error}`
          );
        }
      }
    });

    it("should successfully use BetterProvider for all Better courts", async () => {
      const provider = new BetterProvider();

      for (const court of betterCourts) {
        console.log(`Testing BetterProvider for: ${court.displayName}`);

        // Get dates first
        const dates = await provider.fetchAvailableDates(court);
        expect(dates.length).toBeGreaterThan(0);

        // Try fetching availability
        const slots = await provider.fetchAvailability(court, dates[0]);
        expect(Array.isArray(slots)).toBe(true);

        console.log(
          `  ✓ ${court.displayName}: ${slots.length} available slots`
        );

        // Validate normalized slot structure
        if (slots.length > 0) {
          const slot = slots[0];
          expect(slot).toHaveProperty("courtName");
          expect(slot).toHaveProperty("date");
          expect(slot).toHaveProperty("startTime");
          expect(slot).toHaveProperty("endTime");
          expect(slot).toHaveProperty("costPence");
          expect(slot).toHaveProperty("spaces");
          expect(slot).toHaveProperty("bookingUrl");
          expect(slot.startTime).toMatch(/^\d{2}:\d{2}$/);
          expect(slot.endTime).toMatch(/^\d{2}:\d{2}$/);
          expect(typeof slot.costPence).toBe("number");
          expect(slot.bookingUrl).toContain("bookings.better.org.uk");
        }
      }
    });
  });
});

describe("ClubSpark API Validation", () => {
  const clubsparkCourts = COURT_CONFIGS.filter(
    (c) => c.provider instanceof ClubSparkProvider
  );

  // Skip if no network or in CI
  const describeOrSkip = process.env.SKIP_API_TESTS ? describe.skip : describe;

  describeOrSkip("Real API calls", () => {
    it("should fetch venue sessions for all ClubSpark courts", async () => {
      const today = new Date().toISOString().split("T")[0];
      const tomorrow = new Date(Date.now() + 86400000).toISOString().split("T")[0];

      for (const court of clubsparkCourts) {
        console.log(`Testing ClubSpark venue: ${court.displayName}`);

        try {
          const response = await clubsparkClient.fetchVenueSessions(
            court.venueIdentifier,
            today,
            tomorrow
          );

          expect(response).toHaveProperty("Resources");
          expect(response).toHaveProperty("TimeZone");
          expect(Array.isArray(response.Resources)).toBe(true);
          expect(response.Resources.length).toBeGreaterThan(0);

          // Check that we have courts with days
          const courtsWithSessions = response.Resources.filter(
            (r) => r.Days && r.Days.length > 0
          );

          console.log(
            `  ✓ ${court.displayName}: ${response.Resources.length} resources, ` +
            `${courtsWithSessions.length} with sessions`
          );

          // Validate resource structure
          if (response.Resources.length > 0) {
            const resource = response.Resources[0];
            expect(resource).toHaveProperty("ID");
            expect(resource).toHaveProperty("Name");
            expect(resource).toHaveProperty("Days");
            expect(resource).toHaveProperty("Surface");
            expect(resource).toHaveProperty("Category");
          }
        } catch (error) {
          throw new Error(
            `Failed to fetch sessions for ${court.displayName} (${court.id}): ${error}`
          );
        }
      }
    });

    it("should successfully use ClubSparkProvider for all ClubSpark courts", async () => {
      const provider = new ClubSparkProvider();
      const today = new Date().toISOString().split("T")[0];

      for (const court of clubsparkCourts) {
        console.log(`Testing ClubSparkProvider for: ${court.displayName}`);

        try {
          const slots = await provider.fetchAvailability(court, today);
          expect(Array.isArray(slots)).toBe(true);

          console.log(
            `  ✓ ${court.displayName}: ${slots.length} available slots`
          );

          // Validate normalized slot structure
          if (slots.length > 0) {
            const slot = slots[0];
            expect(slot).toHaveProperty("courtName");
            expect(slot).toHaveProperty("date");
            expect(slot).toHaveProperty("startTime");
            expect(slot).toHaveProperty("endTime");
            expect(slot).toHaveProperty("costPence");
            expect(slot).toHaveProperty("spaces");
            expect(slot).toHaveProperty("bookingUrl");
            expect(slot.startTime).toMatch(/^\d{2}:\d{2}$/);
            expect(slot.endTime).toMatch(/^\d{2}:\d{2}$/);
            expect(typeof slot.costPence).toBe("number");
            expect(slot.bookingUrl).toContain("clubspark.lta.org.uk");
            expect(slot.courtName).toContain(court.displayName);
          }
        } catch (error) {
          throw new Error(
            `Failed to fetch availability for ${court.displayName} (${court.id}): ${error}`
          );
        }
      }
    });
  });
});

describe("Court Configuration Validation", () => {
  it("all court IDs should be unique", () => {
    const ids = COURT_CONFIGS.map((c) => c.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it("all court display names should be unique", () => {
    const names = COURT_CONFIGS.map((c) => c.displayName);
    const uniqueNames = new Set(names);
    expect(uniqueNames.size).toBe(names.length);
  });

  it("all Better courts should have activityIdentifier", () => {
    const betterCourts = COURT_CONFIGS.filter(
      (c) => c.provider instanceof BetterProvider
    );

    for (const court of betterCourts) {
      expect(court.activityIdentifier).toBeDefined();
      expect(typeof court.activityIdentifier).toBe("string");
      expect(court.activityIdentifier!.length).toBeGreaterThan(0);
    }
  });

  it("all ClubSpark courts should have valid venueIdentifier format", () => {
    const clubsparkCourts = COURT_CONFIGS.filter(
      (c) => c.provider instanceof ClubSparkProvider
    );

    for (const court of clubsparkCourts) {
      expect(court.venueIdentifier).toBeDefined();
      expect(typeof court.venueIdentifier).toBe("string");
      expect(court.venueIdentifier.length).toBeGreaterThan(0);
      // ClubSpark venue identifiers can be PascalCase or lowercase
      expect(court.venueIdentifier).toMatch(/^[A-Za-z]+$/);
    }
  });
});
