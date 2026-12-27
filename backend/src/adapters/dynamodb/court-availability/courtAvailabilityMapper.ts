import { CourtId } from "../../../domain/courts/CourtId";
import { LondonDate } from "../../../domain/shared/LondonDate";
import { CourtSlot } from "../../../domain/slots/CourtSlot";
import { SlotId } from "../../../domain/slots/SlotId";
import { parseItem } from "../itemErrors";
import { CourtAvailabilityItem } from "./CourtAvailabilityItem";
import { primaryKey } from "./courtAvailabilityKeys";

// DATA_MODEL.md §3.3: an item expires 7 days after its slot date.
const TTL_DAYS: number = 7;

// The item key attributes, named in every error so a bad item can be found in the table.
const KEY_NAMES: readonly string[] = ["courtDate", "startTime"];

/** The stored item for `slot`, written at `at` (AP-02). */
export function toItem(slot: CourtSlot, at: Date): CourtAvailabilityItem {
  return {
    ...primaryKey(slot.id),
    courtId: slot.id.courtId.value,
    date: slot.id.date.toString(),
    available: slot.isOpen,
    spaces: slot.spaces,
    // Pounds in the item, integer pence in the domain (D12). Division by 100 gives the nearest double to the
    // two-decimal value, so 1005 is stored as 10.05.
    cost: slot.costPence / 100,
    bookingUrl: slot.bookingUrl,
    ttl: ttlFor(slot.id.date),
    updatedAt: at.toISOString(),
  };
}

/**
 * The slot a stored item describes. Parses with CourtAvailabilityItem first (rule 3) and throws a ValidationError
 * naming the item key and every failing field.
 */
export function toDomain(item: unknown): CourtSlot {
  const parsed: CourtAvailabilityItem = parseItem(CourtAvailabilityItem, item, "CourtAvailability", KEY_NAMES);
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(parsed.courtId), LondonDate.parse(parsed.date), parsed.startTime),
    isOpen: parsed.available,
    spaces: parsed.spaces,
    // Rounded because pounds × 100 isn't exact in floating point (0.29 × 100 = 28.999…).
    costPence: Math.round(parsed.cost * 100),
    bookingUrl: parsed.bookingUrl,
  });
}

/** Epoch seconds of UTC midnight at the start of `date` + 7 days (D12). TTL deletion takes days, so UTC is fine. */
export function ttlFor(date: LondonDate): number {
  return Date.parse(`${date.plusDays(TTL_DAYS).toString()}T00:00:00.000Z`) / 1000;
}
