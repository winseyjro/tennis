// Test builder for CourtSlot, shared by the slot tests so each case states only the fields it is about.
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";

export interface SlotOverrides {
  readonly courtId?: string;
  readonly date?: string;
  readonly startTime?: string;
  readonly isOpen?: boolean;
  readonly spaces?: number;
  readonly costPence?: number;
  readonly bookingUrl?: string;
}

export const DEFAULT_URL: string =
  "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-12-27/by-time";

export function slotId(startTime: string, courtId: string = "highbury-tennis", date: string = "2026-12-27"): SlotId {
  return SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime);
}

export function buildSlot(overrides: SlotOverrides = {}): CourtSlot {
  return CourtSlot.create({
    id: slotId(overrides.startTime ?? "10:00", overrides.courtId, overrides.date),
    isOpen: overrides.isOpen ?? true,
    spaces: overrides.spaces ?? 2,
    costPence: overrides.costPence ?? 1285,
    bookingUrl: overrides.bookingUrl ?? DEFAULT_URL,
  });
}
