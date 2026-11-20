import { BetterProvider } from "../src/providers/betterProvider";
import { ClubSparkProvider } from "../src/providers/clubsparkProvider";
import { supportsDateFetching } from "../types/booking-provider";
import type { ProviderVenueConfig } from "../types/booking-provider";
import * as betterClient from "../src/betterClient";
import * as clubsparkClient from "../src/clubsparkClient";

// Mock the client modules
jest.mock("../src/betterClient");
jest.mock("../src/clubsparkClient");

const mockedBetterClient = betterClient as jest.Mocked<typeof betterClient>;
const mockedClubsparkClient = clubsparkClient as jest.Mocked<typeof clubsparkClient>;

describe("BetterProvider", () => {
  let provider: BetterProvider;
  let venue: ProviderVenueConfig;

  beforeEach(() => {
    provider = new BetterProvider();
    venue = {
      id: "highbury-tennis",
      displayName: "Highbury Fields Tennis",
      venueIdentifier: "islington-tennis-centre",
      activityIdentifier: "highbury-tennis",
    };
    jest.clearAllMocks();
  });

  it("has correct name", () => {
    expect(provider.name).toBe("Better");
  });

  it("supports date fetching", () => {
    expect(supportsDateFetching(provider)).toBe(true);
  });

  describe("fetchAvailability", () => {
    it("throws error when activityIdentifier is missing", async () => {
      const venueWithoutActivity = { ...venue, activityIdentifier: undefined };
      await expect(
        provider.fetchAvailability(venueWithoutActivity, "2026-11-12")
      ).rejects.toThrow("Better provider requires activityIdentifier");
    });

    it("fetches and normalizes available slots", async () => {
      const mockSlots = [
        {
          id: "slot-1",
          name: "Tennis Court",
          starts_at: { format_12_hour: "12:00pm", format_24_hour: "12:00" },
          ends_at: { format_12_hour: "01:00pm", format_24_hour: "13:00" },
          price: { formatted_amount: "£12.85", is_estimated: false },
          spaces: 2,
          action_to_show: { status: "BOOK" as const, reason: null },
          duration: "60min",
          composite_key: "abc",
          timestamp: 123,
          booking: null,
          first_bookable_at: {
            utc: "",
            local: "",
            timezone: "Europe/London",
            format_12_hour: "",
            format_24_hour: "",
          },
          category_slug: "highbury-tennis",
          date: "2026-11-12",
          venue_slug: "islington-tennis-centre",
          location: "Multiple",
          allows_anonymous_bookings: false,
          restrictions: { pre_waiver: null, pre_induction: null, criteria: null },
          has_pre_purchase_restrictions: false,
          requires_induction: false,
          restriction_ids: [],
        },
      ];

      mockedBetterClient.fetchSlots.mockResolvedValue(mockSlots);
      mockedBetterClient.isAvailable.mockReturnValue(true);
      mockedBetterClient.buildBookingUrl.mockReturnValue(
        "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-12/by-time"
      );

      const result = await provider.fetchAvailability(venue, "2026-11-12");

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        courtName: "Highbury Fields Tennis",
        date: "2026-11-12",
        startTime: "12:00",
        endTime: "13:00",
        costPence: 1285, // £12.85
        spaces: 2,
        bookingUrl: expect.stringContaining("bookings.better.org.uk"),
      });
    });

    it("filters out unavailable slots", async () => {
      const mockSlots = [
        {
          id: "slot-1",
          name: "Tennis Court",
          starts_at: { format_12_hour: "12:00pm", format_24_hour: "12:00" },
          ends_at: { format_12_hour: "01:00pm", format_24_hour: "13:00" },
          price: { formatted_amount: "£12.85", is_estimated: false },
          spaces: 0,
          action_to_show: { status: "FULL" as const, reason: "Full" },
          duration: "60min",
          composite_key: "abc",
          timestamp: 123,
          booking: null,
          first_bookable_at: {
            utc: "",
            local: "",
            timezone: "Europe/London",
            format_12_hour: "",
            format_24_hour: "",
          },
          category_slug: "highbury-tennis",
          date: "2026-11-12",
          venue_slug: "islington-tennis-centre",
          location: "Multiple",
          allows_anonymous_bookings: false,
          restrictions: { pre_waiver: null, pre_induction: null, criteria: null },
          has_pre_purchase_restrictions: false,
          requires_induction: false,
          restriction_ids: [],
        },
      ];

      mockedBetterClient.fetchSlots.mockResolvedValue(mockSlots);
      mockedBetterClient.isAvailable.mockReturnValue(false);

      const result = await provider.fetchAvailability(venue, "2026-11-12");

      expect(result).toHaveLength(0);
    });
  });

  describe("fetchAvailableDates", () => {
    it("throws error when activityIdentifier is missing", async () => {
      const venueWithoutActivity = { ...venue, activityIdentifier: undefined };
      await expect(
        provider.fetchAvailableDates(venueWithoutActivity)
      ).rejects.toThrow("Better provider requires activityIdentifier");
    });

    it("fetches and returns dates", async () => {
      const mockDates = [
        {
          raw: "2026-11-12",
          day_pretty: "Wednesday",
          date_pretty: "12 Nov",
          full_date_pretty: "Wed 12 Nov",
          today: false,
          year: "2026"
        },
        {
          raw: "2026-11-13",
          day_pretty: "Thursday",
          date_pretty: "13 Nov",
          full_date_pretty: "Thu 13 Nov",
          today: false,
          year: "2026"
        },
      ];

      mockedBetterClient.fetchAvailableDates.mockResolvedValue(mockDates);

      const result = await provider.fetchAvailableDates(venue);

      expect(result).toEqual(["2026-11-12", "2026-11-13"]);
    });
  });
});

describe("ClubSparkProvider", () => {
  let provider: ClubSparkProvider;
  let venue: ProviderVenueConfig;

  beforeEach(() => {
    provider = new ClubSparkProvider();
    venue = {
      id: "battersea-park-tennis",
      displayName: "Battersea Park Tennis",
      venueIdentifier: "BatterseaParkTennisCourts",
    };
    jest.clearAllMocks();
  });

  it("has correct name", () => {
    expect(provider.name).toBe("ClubSpark");
  });

  it("does not support date fetching", () => {
    expect(supportsDateFetching(provider)).toBe(false);
  });

  describe("fetchAvailability", () => {
    it("fetches and normalizes available sessions", async () => {
      const mockResponse = {
        TimeZone: "Europe/London",
        EarliestStartTime: 420,
        LatestEndTime: 1320,
        MinimumInterval: 60,
        HideResourceProperties: false,
        ResourceGroups: [],
        Resources: [
          {
            ID: "r1",
            ResourceGroupID: "g1",
            Name: "Court 1",
            Number: 0,
            Location: 0,
            Lighting: 1,
            Surface: 2,
            Size: 0,
            Category: 1,
            Days: [
              {
                Date: "2026-11-12T00:00:00",
                Sessions: [
                  {
                    ID: "s1",
                    Category: 0 as const,
                    SubCategory: 0,
                    Name: "Default",
                    StartTime: 720, // 12:00
                    EndTime: 780, // 13:00
                    Interval: 60,
                    IsCompletedEarly: false,
                    MaxSinglesSlots: 4,
                    MaxDoublesSlots: 2,
                    Capacity: 1,
                    Recurrence: false,
                    CostFrom: 0,
                    CourtCost: 850, // £8.50
                    LightingCost: 0,
                    MemberPrice: 0,
                    GuestPrice: 0,
                  },
                ],
              },
            ],
          },
        ],
      };

      mockedClubsparkClient.fetchVenueSessions.mockResolvedValue(mockResponse);
      mockedClubsparkClient.getSessionsForDate.mockReturnValue([
        {
          courtName: "Court 1",
          session: mockResponse.Resources[0].Days[0].Sessions[0],
        },
      ]);
      mockedClubsparkClient.filterAvailableSessions.mockReturnValue([
        {
          courtName: "Court 1",
          session: mockResponse.Resources[0].Days[0].Sessions[0] as any,
        },
      ]);
      mockedClubsparkClient.buildBookingUrl.mockReturnValue(
        "https://clubspark.lta.org.uk/BatterseaParkTennisCourts/Booking/BookByDate#?date=2026-11-12"
      );

      const result = await provider.fetchAvailability(venue, "2026-11-12");

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        courtName: "Battersea Park Tennis - Court 1",
        date: "2026-11-12",
        startTime: "12:00",
        endTime: "13:00",
        costPence: 850,
        spaces: 1,
        bookingUrl: expect.stringContaining("clubspark.lta.org.uk"),
      });
    });

    it("filters out unavailable sessions", async () => {
      const mockResponse = {
        TimeZone: "Europe/London",
        EarliestStartTime: 420,
        LatestEndTime: 1320,
        MinimumInterval: 60,
        HideResourceProperties: false,
        ResourceGroups: [],
        Resources: [],
      };

      mockedClubsparkClient.fetchVenueSessions.mockResolvedValue(mockResponse);
      mockedClubsparkClient.getSessionsForDate.mockReturnValue([]);
      mockedClubsparkClient.filterAvailableSessions.mockReturnValue([]);

      const result = await provider.fetchAvailability(venue, "2026-11-12");

      expect(result).toHaveLength(0);
    });
  });
});
