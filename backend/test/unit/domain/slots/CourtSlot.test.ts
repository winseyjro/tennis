import { ValidationError } from "../../../../src/domain/shared/errors";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { buildSlot, DEFAULT_URL, slotId } from "./buildSlot";

describe("CourtSlot.create keeps valid props", () => {
  it("exposes every prop it was given", () => {
    const slot: CourtSlot = CourtSlot.create({
      id: slotId("13:00"),
      isOpen: true,
      spaces: 5,
      costPence: 1285,
      bookingUrl: DEFAULT_URL,
    });
    expect(slot.id.toString()).toBe("highbury-tennis#2026-12-27#13:00");
    expect(slot.isOpen).toBe(true);
    expect(slot.spaces).toBe(5);
    expect(slot.costPence).toBe(1285);
    expect(slot.bookingUrl).toBe(DEFAULT_URL);
  });

  // Zero is the boundary: a closed slot has no spaces, and a free slot costs nothing.
  it("accepts zero spaces and zero cost", () => {
    const slot: CourtSlot = buildSlot({ isOpen: false, spaces: 0, costPence: 0 });
    expect(slot.spaces).toBe(0);
    expect(slot.costPence).toBe(0);
  });
});

describe("R3.5 CourtSlot.create rejects invalid props", () => {
  // The start time reaches a CourtSlot only through its SlotId, so SlotId.of is where a bad one is rejected.
  it("cannot be given a start time outside 00:00–23:59, because SlotId.of rejects it first", () => {
    expect(() => buildSlot({ startTime: "24:00" })).toThrow(ValidationError);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects spaces %p", (spaces: number) => {
    expect(() => buildSlot({ spaces })).toThrow(ValidationError);
  });

  // Integer pence keeps hasSameStateAs exact (D12); 1285.5 would mean a price was converted badly upstream.
  it.each([-1, 1285.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects costPence %p", (costPence: number) => {
    expect(() => buildSlot({ costPence })).toThrow(ValidationError);
  });

  it.each([
    "http://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-12-27/by-time",
    "bookings.better.org.uk/location/islington-tennis-centre",
    "not a url",
    "",
  ])("rejects bookingUrl %j", (bookingUrl: string) => {
    expect(() => buildSlot({ bookingUrl })).toThrow(ValidationError);
  });
});

describe("R6.4 CourtSlot.hasSameStateAs compares isOpen, spaces and costPence", () => {
  const slot: CourtSlot = buildSlot();

  it("is true for a slot with the same state", () => {
    expect(slot.hasSameStateAs(buildSlot())).toBe(true);
  });

  // bookingUrl is derived from court and date, so a change to it isn't a change in availability.
  it("ignores bookingUrl", () => {
    expect(slot.hasSameStateAs(buildSlot({ bookingUrl: "https://example.org/other" }))).toBe(true);
  });

  it.each([
    ["isOpen", { isOpen: false }],
    ["spaces", { spaces: 3 }],
    ["costPence", { costPence: 1300 }],
  ] as const)("is false when %s differs", (_field: string, overrides: Parameters<typeof buildSlot>[0]) => {
    expect(slot.hasSameStateAs(buildSlot(overrides))).toBe(false);
  });
});

// S03 criteria are prefixed "S03" because the S02 cases above use S02's requirement numbers.
// AP-03 changes only `available` in the stored item, so close() must keep every other field for the domain value and
// the stored item to describe the same state (D14).
describe("S03 R10.6 CourtSlot.close keeps the slot's fields and sets isOpen false", () => {
  const otherUrl: string = "https://example.org/book/highbury";
  const open: CourtSlot = buildSlot({ startTime: "18:30", spaces: 3, costPence: 950, bookingUrl: otherUrl });

  it("returns the same SlotId, spaces, costPence and bookingUrl with isOpen false", () => {
    const closed: CourtSlot = open.close();
    expect(closed.id.equals(open.id)).toBe(true);
    expect(closed.spaces).toBe(3);
    expect(closed.costPence).toBe(950);
    expect(closed.bookingUrl).toBe(otherUrl);
    expect(closed.isOpen).toBe(false);
  });

  it("leaves the original slot open", () => {
    open.close();
    expect(open.isOpen).toBe(true);
    expect(open.spaces).toBe(3);
  });

  it("returns a new instance", () => {
    expect(open.close()).not.toBe(open);
  });

  it("keeps a closed slot closed", () => {
    const alreadyClosed: CourtSlot = buildSlot({ isOpen: false, spaces: 0 });
    expect(alreadyClosed.close().isOpen).toBe(false);
    expect(alreadyClosed.close().spaces).toBe(0);
  });
});
