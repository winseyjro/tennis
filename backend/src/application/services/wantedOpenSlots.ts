import type { CourtId } from "../../domain/courts/CourtId";
import type { Preferences } from "../../domain/preferences/Preferences";
import { LondonDate } from "../../domain/shared/LondonDate";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotRepository } from "../ports/SlotRepository";

/** How many London dates the notifier looks at: today and the next 6, the same week the worker checks. */
export const DAYS_NOTIFIED: number = 7;

/** AP-06 for every court × date of the week from `now`, keeping the slots the preferences want. Shared by the alert
 *  and the welcome email so both apply the same rule (S14 D6). */
export async function wantedOpenSlots(
  preferences: Preferences,
  // Only AP-06: the notifier never writes or closes slots, and this lets S06 pass DynamoSlotRepository once S04
  // adds listOpenForCourtDay, whatever else it implements by then. Any full SlotRepository fits.
  slots: Pick<SlotRepository, "listOpenForCourtDay">,
  now: Date,
): Promise<readonly CourtSlot[]> {
  // The London week from the clock, not from a UTC date, so 00:30 London on a BST day reads the right week (D5).
  const dates: readonly LondonDate[] = LondonDate.today(now).next(DAYS_NOTIFIED);
  // Every court the preferences name, including one the catalogue has since dropped: restore keeps it (D6), and
  // its stored slots are still real. The reads are independent, so they run in parallel (DATA_MODEL.md §7).
  const perCourtDay: readonly (readonly CourtSlot[])[] = await Promise.all(
    preferences.courts.flatMap((courtId: CourtId) =>
      dates.map((date: LondonDate) => slots.listOpenForCourtDay(courtId, date)),
    ),
  );
  // wants applies the court, day and start-hour rules, so this filter agrees with the AP-04 keys (Property 3).
  return perCourtDay.flat().filter((slot: CourtSlot) => preferences.wants(slot.id));
}
