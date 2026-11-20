import { formatAvailabilitySummary } from "../src/checker";
import type { CourtAvailability } from "../src/checker";
import type { CourtConfig } from "../src/config";
import type { NormalizedSlot } from "../types/booking-provider";
import { BetterProvider } from "../src/providers";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCourtConfig(): CourtConfig {
  return {
    id: "highbury-tennis",
    displayName: "Highbury Fields Tennis",
    venueIdentifier: "islington-tennis-centre",
    activityIdentifier: "highbury-tennis",
    provider: new BetterProvider(),
  };
}

function makeNormalizedSlot(overrides: Partial<NormalizedSlot> = {}): NormalizedSlot {
  return {
    courtName: "Highbury Fields Tennis",
    date: "2026-11-12",
    startTime: "09:00",
    endTime: "10:00",
    costPence: 1285, // £12.85
    spaces: 3,
    bookingUrl: "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-12/by-time",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// formatAvailabilitySummary
// ---------------------------------------------------------------------------

describe("formatAvailabilitySummary", () => {
  it("formats a single slot correctly", () => {
    const item: CourtAvailability = {
      court: makeCourtConfig(),
      date: "2026-11-12",
      datePretty: "Thu 12 Nov",
      dayOfWeek: "thursday",
      slots: [
        makeNormalizedSlot({
          startTime: "09:00",
          endTime: "10:00",
          spaces: 3,
          costPence: 1285, // £12.85
        }),
      ],
      bookingUrl:
        "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-12/by-time",
    };

    const result = formatAvailabilitySummary(item);

    expect(result).toContain("🎾 Highbury Fields Tennis");
    expect(result).toContain("📅 Thu 12 Nov");
    expect(result).toContain("09:00–10:00");
    expect(result).toContain("3 spaces");
    expect(result).toContain("£12.85");
    expect(result).toContain(
      "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-12/by-time"
    );
  });

  it("formats multiple slots correctly", () => {
    const item: CourtAvailability = {
      court: {
        ...makeCourtConfig(),
        id: "tufnell-park-tennis",
        displayName: "Tufnell Park Tennis",
        activityIdentifier: "tufnell-park-tennis",
      },
      date: "2026-11-15",
      datePretty: "Sat 15 Nov",
      dayOfWeek: "saturday",
      slots: [
        makeNormalizedSlot({
          startTime: "08:00",
          endTime: "09:00",
          spaces: 2,
          costPence: 1000, // £10.00
        }),
        makeNormalizedSlot({
          startTime: "10:00",
          endTime: "11:00",
          spaces: 1,
          costPence: 1000, // £10.00
        }),
      ],
      bookingUrl:
        "https://bookings.better.org.uk/location/islington-tennis-centre/tufnell-park-tennis/2026-11-15/by-time",
    };

    const result = formatAvailabilitySummary(item);

    expect(result).toContain("🎾 Tufnell Park Tennis");
    expect(result).toContain("📅 Sat 15 Nov");
    expect(result).toContain("08:00–09:00");
    expect(result).toContain("2 spaces");
    expect(result).toContain("10:00–11:00");
    expect(result).toContain("1 space");
    expect(result).toContain("£10.00");
  });

  it("uses singular form for 1 space", () => {
    const item: CourtAvailability = {
      court: makeCourtConfig(),
      date: "2026-11-12",
      datePretty: "Thu 12 Nov",
      dayOfWeek: "thursday",
      slots: [
        makeNormalizedSlot({
          spaces: 1,
        }),
      ],
      bookingUrl: "https://example.com",
    };

    const result = formatAvailabilitySummary(item);
    expect(result).toContain("1 space");
    expect(result).not.toContain("1 spaces");
  });

  it("uses plural form for multiple spaces", () => {
    const item: CourtAvailability = {
      court: makeCourtConfig(),
      date: "2026-11-12",
      datePretty: "Thu 12 Nov",
      dayOfWeek: "thursday",
      slots: [
        makeNormalizedSlot({
          spaces: 5,
        }),
      ],
      bookingUrl: "https://example.com",
    };

    const result = formatAvailabilitySummary(item);
    expect(result).toContain("5 spaces");
  });

  it("formats free slots correctly", () => {
    const item: CourtAvailability = {
      court: makeCourtConfig(),
      date: "2026-11-12",
      datePretty: "Thu 12 Nov",
      dayOfWeek: "thursday",
      slots: [
        makeNormalizedSlot({
          costPence: 0,
        }),
      ],
      bookingUrl: "https://example.com",
    };

    const result = formatAvailabilitySummary(item);
    expect(result).toContain("Free");
  });
});
