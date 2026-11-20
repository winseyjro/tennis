import axios from "axios";
import {
  isAvailable,
  filterByTimeRange,
  buildBookingUrl,
} from "../src/betterClient";
import type { BetterSlot } from "../types/better-api";

// ---------------------------------------------------------------------------
// Helpers — minimal slot factories
// ---------------------------------------------------------------------------

function makeSlot(overrides: Partial<BetterSlot> = {}): BetterSlot {
  return {
    starts_at: { format_12_hour: "09:00am", format_24_hour: "09:00" },
    ends_at: { format_12_hour: "10:00am", format_24_hour: "10:00" },
    duration: "60min",
    price: { is_estimated: true, formatted_amount: "£12.85" },
    composite_key: "abc123",
    timestamp: 1700000000,
    booking: null,
    action_to_show: { status: "BOOK", reason: null },
    first_bookable_at: {
      utc: "2026-11-06T22:00:00+00:00",
      local: "2026-11-06T22:00:00+00:00",
      timezone: "Europe/London",
      format_12_hour: "10:00pm",
      format_24_hour: "22:00",
    },
    category_slug: "highbury-tennis",
    date: "2026-11-12",
    venue_slug: "islington-tennis-centre",
    location: "Multiple",
    spaces: 3,
    name: "Highbury Fields Tennis",
    allows_anonymous_bookings: false,
    restrictions: { pre_waiver: null, pre_induction: null, criteria: null },
    has_pre_purchase_restrictions: false,
    requires_induction: false,
    restriction_ids: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// isAvailable
// ---------------------------------------------------------------------------

describe("isAvailable", () => {
  it("returns true when status is BOOK and spaces > 0", () => {
    const slot = makeSlot({ action_to_show: { status: "BOOK", reason: null }, spaces: 2 });
    expect(isAvailable(slot)).toBe(true);
  });

  it("returns false when status is FULL", () => {
    const slot = makeSlot({
      action_to_show: { status: "FULL", reason: "Session is full" },
      spaces: 0,
    });
    expect(isAvailable(slot)).toBe(false);
  });

  it("returns false when spaces is 0 even if status is BOOK", () => {
    const slot = makeSlot({ action_to_show: { status: "BOOK", reason: null }, spaces: 0 });
    expect(isAvailable(slot)).toBe(false);
  });

  it("returns false when status is LOGIN", () => {
    const slot = makeSlot({
      action_to_show: { status: "LOGIN", reason: null },
      spaces: 5,
    });
    expect(isAvailable(slot)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// filterByTimeRange
// ---------------------------------------------------------------------------

describe("filterByTimeRange", () => {
  const slots: BetterSlot[] = [
    makeSlot({ starts_at: { format_12_hour: "06:00am", format_24_hour: "06:00" } }),
    makeSlot({ starts_at: { format_12_hour: "07:00am", format_24_hour: "07:00" } }),
    makeSlot({ starts_at: { format_12_hour: "12:00pm", format_24_hour: "12:00" } }),
    makeSlot({ starts_at: { format_12_hour: "10:00pm", format_24_hour: "22:00" } }),
    makeSlot({ starts_at: { format_12_hour: "11:00pm", format_24_hour: "23:00" } }),
  ];

  it("includes slots exactly on the boundary hours", () => {
    const result = filterByTimeRange(slots, 7, 22);
    const hours = result.map((s) => s.starts_at.format_24_hour);
    expect(hours).toContain("07:00");
    expect(hours).toContain("22:00");
  });

  it("excludes slots outside the window", () => {
    const result = filterByTimeRange(slots, 7, 22);
    const hours = result.map((s) => s.starts_at.format_24_hour);
    expect(hours).not.toContain("06:00");
    expect(hours).not.toContain("23:00");
  });

  it("returns all slots when window covers full day", () => {
    expect(filterByTimeRange(slots, 0, 23)).toHaveLength(slots.length);
  });

  it("returns empty array when no slots fall in window", () => {
    expect(filterByTimeRange(slots, 14, 15)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// buildBookingUrl
// ---------------------------------------------------------------------------

describe("buildBookingUrl", () => {
  it("builds the correct bookings URL", () => {
    const url = buildBookingUrl(
      "islington-tennis-centre",
      "highbury-tennis",
      "2026-11-16"
    );
    expect(url).toBe(
      "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-11-16/by-time"
    );
  });
});
