import { BetterApiClient, BetterApiError } from "../../../../../src/adapters/booking-providers/better/BetterApiClient";
import {
  BetterProvider,
  bookingUrl,
  bookingUrlTemplate,
  parsePence,
} from "../../../../../src/adapters/booking-providers/better/BetterProvider";
import type { BetterVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import {
  HIGHBURY,
  HIGHBURY_VENUE,
  fakeFetch,
  forbidLiveFetch,
  loadBetterFixture,
  type FakeFetch,
  type FetchReply,
} from "./betterFixtures";

const RECORDED_DATE: LondonDate = LondonDate.parse("2026-11-12");
const RECORDED_BOOKING_URL: string =
  "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-12/by-time";

forbidLiveFetch();

function providerServing(reply: FetchReply): { provider: BetterProvider; fake: FakeFetch } {
  const fake: FakeFetch = fakeFetch(reply);
  return { provider: new BetterProvider(new BetterApiClient({ fetchImpl: fake.fetchImpl })), fake };
}

/** The parts of a slot a test compares; CourtSlot has methods, so plain objects read better in failures. */
function view(slot: CourtSlot): Record<string, unknown> {
  return {
    id: slot.id.toString(),
    isOpen: slot.isOpen,
    spaces: slot.spaces,
    costPence: slot.costPence,
    bookingUrl: slot.bookingUrl,
  };
}

function entry(startTime: string, status: string, spaces: number, price: string = "£12.85"): Record<string, unknown> {
  return {
    starts_at: { format_24_hour: startTime },
    action_to_show: { status },
    spaces,
    price: { formatted_amount: price },
    date: "2026-11-12",
  };
}

describe("R15.4 / D32 the recorded 422 fixture is the response body only", () => {
  it("has exactly the keys of the live 422 body, and data is an empty string, not a list", () => {
    const fixture: Record<string, unknown> = loadBetterFixture("times-not-viewable-422") as Record<string, unknown>;

    expect(Object.keys(fixture)).toEqual(["message", "data", "errors", "status"]);
    expect(fixture["data"]).toBe("");
    expect(fixture["status"]).toBe(422);
  });
});

describe("R15.4 / D19 the recorded Better fixture holds only the response body", () => {
  it("has only the body's top-level key, data, and 8 entries", () => {
    const fixture: unknown = loadBetterFixture("times-highbury-tennis-2026-11-12");

    expect(Object.keys(fixture as object)).toEqual(["data"]);
    expect((fixture as { data: unknown[] }).data).toHaveLength(8);
  });

  it("names no booking or user in any entry", () => {
    const fixture: { data: Record<string, unknown>[] } = loadBetterFixture("times-highbury-tennis-2026-11-12") as {
      data: Record<string, unknown>[];
    };

    // `booking` is the only per-user field in a times entry (legacy/lambda/types/better-api.ts); it is null when the
    // request was made without a signed-in user's booking.
    for (const item of fixture.data) {
      expect(item["booking"]).toBeNull();
    }
  });
});

describe("R5.7 BetterProvider on the recorded 2026-11-12 fixture", () => {
  it("returns the 6 bookable slots in response order, open, at 1285 pence, with the booking URL", async () => {
    const { provider } = providerServing({ json: loadBetterFixture("times-highbury-tennis-2026-11-12") });

    const slots: readonly CourtSlot[] = await provider.fetchAvailability(HIGHBURY, RECORDED_DATE);

    const bookable: [startTime: string, spaces: number][] = [
      ["13:00", 4],
      ["14:00", 5],
      ["15:00", 4],
      ["18:00", 1],
      ["19:00", 1],
      ["20:00", 1],
    ];
    expect(slots.map(view)).toEqual(
      bookable.map(([startTime, spaces]: [string, number]) => ({
        id: `highbury-tennis#2026-11-12#${startTime}`,
        isOpen: true,
        spaces,
        costPence: 1285,
        bookingUrl: RECORDED_BOOKING_URL,
      })),
    );
  });

  it("includes 13:00 and 18:00 and leaves out the FULL 16:00 (and 17:00)", async () => {
    const { provider } = providerServing({ json: loadBetterFixture("times-highbury-tennis-2026-11-12") });

    const startTimes: string[] = (await provider.fetchAvailability(HIGHBURY, RECORDED_DATE)).map(
      (slot: CourtSlot) => slot.id.startTime,
    );

    expect(startTimes).toEqual(expect.arrayContaining(["13:00", "18:00"]));
    expect(startTimes).not.toContain("16:00");
    expect(startTimes).not.toContain("17:00");
  });

  it("builds each SlotId from the catalogue court and the requested date", async () => {
    const { provider } = providerServing({ json: loadBetterFixture("times-highbury-tennis-2026-11-12") });

    const slots: readonly CourtSlot[] = await provider.fetchAvailability(HIGHBURY, RECORDED_DATE);

    for (const slot of slots) {
      expect(slot.id.courtId.equals(HIGHBURY.id)).toBe(true);
      expect(slot.id.date.equals(RECORDED_DATE)).toBe(true);
    }
  });

  it("asks the client for the court's venue and the requested date", async () => {
    const { provider, fake } = providerServing({ json: loadBetterFixture("times-highbury-tennis-2026-11-12") });

    await provider.fetchAvailability(HIGHBURY, RECORDED_DATE);

    expect(fake.requests).toHaveLength(1);
    const url: URL = new URL(fake.requests[0]?.url ?? "");
    expect(url.pathname).toBe("/api/activities/venue/islington-tennis-centre/activity/highbury-tennis/v2/times");
    expect(url.searchParams.get("date")).toBe("2026-11-12");
  });
});

describe("R5.2 BetterProvider keeps only BOOK entries with spaces > 0", () => {
  it("drops BOOK with 0 spaces and every status other than BOOK, whatever their spaces", async () => {
    const { provider } = providerServing({
      json: {
        data: [
          entry("07:00", "BOOK", 0),
          entry("08:00", "FULL", 0),
          entry("09:00", "FULL", 2),
          entry("10:00", "LOGIN", 3),
          entry("11:00", "REBOOK", 1),
          entry("12:00", "book", 2),
          entry("13:00", "BOOK", 2, "£9.00"),
        ],
      },
    });

    const slots: readonly CourtSlot[] = await provider.fetchAvailability(HIGHBURY, RECORDED_DATE);

    expect(slots.map(view)).toEqual([
      {
        id: "highbury-tennis#2026-11-12#13:00",
        isOpen: true,
        spaces: 2,
        costPence: 900,
        bookingUrl: RECORDED_BOOKING_URL,
      },
    ]);
  });

  it("does not parse the price of an entry it drops, so an odd FULL price can't fail the court", async () => {
    const { provider } = providerServing({ json: loadBetterFixture("times-odd-price-full") });

    const slots: readonly CourtSlot[] = await provider.fetchAvailability(HIGHBURY, RECORDED_DATE);

    expect(slots.map((slot: CourtSlot) => [slot.id.startTime, slot.costPence])).toEqual([["13:00", 1285]]);
  });
});

describe("R5.3 BetterProvider returns zero slots for an empty data list", () => {
  it("returns []", async () => {
    const { provider } = providerServing({ json: loadBetterFixture("times-empty") });

    await expect(provider.fetchAvailability(HIGHBURY, RECORDED_DATE)).resolves.toEqual([]);
  });
});

describe("R5.8 / D32 BetterProvider returns zero slots for an unreleased date", () => {
  it("returns [] for the recorded 422 date error", async () => {
    const { provider } = providerServing({ status: 422, json: loadBetterFixture("times-not-viewable-422") });

    await expect(provider.fetchAvailability(HIGHBURY, RECORDED_DATE)).resolves.toEqual([]);
  });

  it("lets a 422 without a date error propagate as BetterApiError", async () => {
    const { provider } = providerServing({ status: 422, text: '{"message":"nope"}' });

    await expect(provider.fetchAvailability(HIGHBURY, RECORDED_DATE)).rejects.toThrow(BetterApiError);
  });
});

describe("R5.4 / R5.5 / R5.6 BetterProvider errors", () => {
  it("throws ValidationError naming the price for an odd price on a bookable entry", async () => {
    const { provider } = providerServing({ json: loadBetterFixture("times-odd-price-book") });

    await expect(provider.fetchAvailability(HIGHBURY, RECORDED_DATE)).rejects.toThrow(ValidationError);
    await expect(provider.fetchAvailability(HIGHBURY, RECORDED_DATE)).rejects.toThrow("£12.8");
  });

  it("lets the client's BetterApiError propagate", async () => {
    const { provider } = providerServing({ status: 502, text: "" });

    await expect(provider.fetchAvailability(HIGHBURY, RECORDED_DATE)).rejects.toThrow(BetterApiError);
  });
});

// S12 widens Court.venue to a union, so a wiring mistake could hand Better a ClubSpark court; it fails loudly instead.
describe("S12 BetterProvider rejects a court that isn't on Better", () => {
  const CLUBSPARK_COURT: Court = {
    id: CourtId.of("brockwell-park-tennis"),
    displayName: "Brockwell Park Tennis",
    venue: {
      system: "clubspark",
      venueIdentifier: "brockwellpark",
      advancedBookingDays: 7,
      releaseMinute: 1200,
      bookingPageUrl:
        "https://www.lta.org.uk/play/book-a-tennis-court/courts/brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/",
    },
    daysAhead: 7,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };

  it("throws ValidationError naming the court, without calling Better", async () => {
    const { provider, fake } = providerServing({ json: loadBetterFixture("times-highbury-tennis-2026-11-12") });

    await expect(provider.fetchAvailability(CLUBSPARK_COURT, RECORDED_DATE)).rejects.toThrow(ValidationError);
    await expect(provider.fetchAvailability(CLUBSPARK_COURT, RECORDED_DATE)).rejects.toThrow("brockwell-park-tennis");
    expect(fake.requests).toHaveLength(0);
  });
});

describe("R5.6 parsePence", () => {
  it.each<[string, number]>([
    ["£12.85", 1285],
    ["£0.00", 0],
    ["£5.50", 550],
    ["£100.00", 10000],
    // × 100 alone gives 28.999… and 1005.000…1; the result must still be exact integer pence (D12).
    ["£0.29", 29],
    ["£10.05", 1005],
  ])("reads %s as %i pence", (formatted: string, pence: number) => {
    expect(parsePence(formatted)).toBe(pence);
  });

  it.each([
    "12.85",
    "£12.8",
    "£12",
    "£12.",
    "£12.850",
    "£.85",
    "£ 12.85",
    " £12.85",
    "£12.85 ",
    "£-1.00",
    "£1,200.00",
    "€12.85",
    "Free",
    "",
  ])("rejects %p with ValidationError", (formatted: string) => {
    expect(() => parsePence(formatted)).toThrow(ValidationError);
  });

  it("names the value it rejected", () => {
    expect(() => parsePence("Members only")).toThrow("Members only");
  });
});

describe("S06 R1.3 BetterProvider treats entries that can't be booked yet as not open", () => {
  /** An entry Better lists before it can be booked. The 12:00 entry below has no status key instead (R1.2). */
  function notBookableYet(startTime: string, spaces: number, price: string = "£12.85"): Record<string, unknown> {
    return { ...entry(startTime, "BOOK", spaces, price), action_to_show: { status: null } };
  }

  it("gives only the BOOK slots with spaces from a body mixing BOOK, FULL, BOOK with 0 spaces and null", async () => {
    const { provider } = providerServing({
      json: {
        data: [
          notBookableYet("07:00", 4),
          entry("08:00", "BOOK", 2),
          entry("09:00", "FULL", 0),
          notBookableYet("10:00", 0, "Members only"),
          entry("11:00", "BOOK", 0),
          { ...entry("12:00", "BOOK", 3), action_to_show: {} },
          entry("13:00", "BOOK", 1, "£9.00"),
          notBookableYet("14:00", 2),
        ],
      },
    });

    const slots: readonly CourtSlot[] = await provider.fetchAvailability(HIGHBURY, RECORDED_DATE);

    expect(slots.map(view)).toEqual([
      {
        id: "highbury-tennis#2026-11-12#08:00",
        isOpen: true,
        spaces: 2,
        costPence: 1285,
        bookingUrl: RECORDED_BOOKING_URL,
      },
      {
        id: "highbury-tennis#2026-11-12#13:00",
        isOpen: true,
        spaces: 1,
        costPence: 900,
        bookingUrl: RECORDED_BOOKING_URL,
      },
    ]);
  });
});

describe("R5.2 bookingUrl", () => {
  it("is the Better by-time page for the venue and date", () => {
    expect(bookingUrl(HIGHBURY_VENUE, RECORDED_DATE)).toBe(RECORDED_BOOKING_URL);
  });

  it("uses the venue's slugs and the date's YYYY-MM-DD", () => {
    const venue: BetterVenue = { system: "better", venueSlug: "some-centre", activitySlug: "some-tennis" };

    expect(bookingUrl(venue, LondonDate.parse("2027-01-02"))).toBe(
      "https://bookings.better.org.uk/location/some-centre/some-tennis/2027-01-02/by-time",
    );
  });
});

describe("S10 R2.5 bookingUrlTemplate", () => {
  it("is Highbury's by-time page with {date} in place of the date", () => {
    expect(bookingUrlTemplate(HIGHBURY_VENUE)).toBe(
      "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/{date}/by-time",
    );
  });
});
