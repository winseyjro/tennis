// The DATA_MODEL.md §3.3 example item, shared by the schema and mapper tests. It is the same slot that buildSlot()
// builds with its defaults, written at EXAMPLE_WRITE_TIME.

/** The write time behind the example's updatedAt. */
export const EXAMPLE_WRITE_TIME: Date = new Date("2026-12-24T10:15:03.000Z");

export const EXAMPLE_ITEM: Readonly<Record<string, unknown>> = {
  courtDate: "highbury-tennis#2026-12-27",
  startTime: "10:00",
  courtId: "highbury-tennis",
  date: "2026-12-27",
  available: true,
  spaces: 2,
  cost: 12.85,
  bookingUrl: "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-12-27/by-time",
  // 2027-01-03T00:00:00Z: UTC midnight at the start of the slot date + 7 days (D12).
  ttl: 1798934400,
  updatedAt: "2026-12-24T10:15:03.000Z",
};

/** The example item with one attribute removed. */
export function exampleWithout(attribute: string): Record<string, unknown> {
  const item: Record<string, unknown> = { ...EXAMPLE_ITEM };
  delete item[attribute];
  return item;
}
