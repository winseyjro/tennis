import type { Preferences } from "../../domain/preferences/Preferences";
import { LondonDate } from "../../domain/shared/LondonDate";
import { londonTimeOfDay } from "../../domain/shared/LondonTime";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { SlotRepository } from "../ports/SlotRepository";
import { wantedOpenSlots } from "./wantedOpenSlots";

/**
 * The open slots the user wants that haven't started: the welcome and saved emails list these (S14 D9, S19 D8). Only
 * AP-06 is read, so neither email can write or close a slot.
 */
export async function currentOpenSlots(
  preferences: Preferences,
  slots: Pick<SlotRepository, "listOpenForCourtDay">,
  now: Date,
): Promise<readonly CourtSlot[]> {
  const wanted: readonly CourtSlot[] = await wantedOpenSlots(preferences, slots, now);
  // D9: stored slots stay open after their start, and these emails can go out at any hour, so drop slots that have
  // begun. The London date and time are compared as strings, which is correct for fixed-width values.
  const today: LondonDate = LondonDate.today(now);
  const time: string = londonTimeOfDay(now);
  return wanted.filter((slot: CourtSlot) => !(slot.id.date.equals(today) && slot.id.startTime <= time));
}
