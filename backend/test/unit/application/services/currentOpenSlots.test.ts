// S19 D8: the steps S14 wrote inline in SendWelcomeEmail (AP-06 over the week through wantedOpenSlots, then the D9
// filter that drops slots that have started) live in one function both emails call. SendWelcomeEmail.test.ts keeps its
// own started-slot cases unchanged; these pin the function itself.
import { currentOpenSlots } from "../../../../src/application/services/currentOpenSlots";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";
// 11:30 London (BST) on Monday 2026-06-15. The UTC time is 10:30, so a function that compared start times with the UTC
// time of day would keep the 11:00 slot and fail.
const NOW: Date = new Date("2026-06-15T10:30:00.000Z");
const TODAY: string = "2026-06-15";
const TOMORROW: string = "2026-06-16";
function preferences(courts: readonly string[] = ["court-a"]): Preferences {
  return Preferences.restore({
    userId: UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d"),
    email: "alex@example.com",
    name: "Alex",
    courts: courts.map((court: string) => CourtId.of(court)),
    windows: [0, 1, 2, 3, 4, 5, 6].map((day: number) => DayTimeWindow.of({ day, hourStart: 0, hourEnd: 24 })),
    active: true,
  });
}
function slot(date: string, startTime: string, courtId: string = "court-a", isOpen: boolean = true): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime),
    isOpen,
    spaces: isOpen ? 1 : 0,
    costPence: 1285,
    bookingUrl: `https://bookings.example.com/${courtId}/${date}/${startTime.replace(":", "")}`,
  });
}
function ids(slots: readonly CourtSlot[]): string[] {
  return slots.map((s: CourtSlot) => s.id.toString()).sort();
}
describe("S19 R3.3 / D8 currentOpenSlots drops slots that have started", () => {
  it("drops slots at the current London minute and earlier today, and keeps later today and tomorrow", async () => {
    const started: CourtSlot[] = [slot(TODAY, "00:00"), slot(TODAY, "11:00"), slot(TODAY, "11:29"), slot(TODAY, "11:30")];
    const kept: CourtSlot[] = [slot(TODAY, "11:31"), slot(TODAY, "18:00"), slot(TOMORROW, "09:00")];
    const repository: InMemorySlotRepository = new InMemorySlotRepository({ initial: [...started, ...kept] });
    expect(ids(await currentOpenSlots(preferences(), repository, NOW))).toEqual(ids(kept));
  });
  it("returns an empty list when every matching slot has started", async () => {
    const repository: InMemorySlotRepository = new InMemorySlotRepository({
      initial: [slot(TODAY, "09:00"), slot(TODAY, "11:30")],
    });
    expect(await currentOpenSlots(preferences(), repository, NOW)).toEqual([]);
  });
});
describe("S19 R3.3 / D8 currentOpenSlots applies the wanted-slot rule", () => {
  it("keeps only open slots on the user's courts and inside the user's windows", async () => {
    const onlyMornings: Preferences = Preferences.restore({
      userId: UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d"),
      email: "alex@example.com",
      name: "Alex",
      courts: [CourtId.of("court-a")],
      windows: [0, 1, 2, 3, 4, 5, 6].map((day: number) => DayTimeWindow.of({ day, hourStart: 12, hourEnd: 14 })),
      active: true,
    });
    const wanted: CourtSlot = slot(TOMORROW, "12:00");
    const repository: InMemorySlotRepository = new InMemorySlotRepository({
      initial: [wanted, slot(TOMORROW, "09:00"), slot(TOMORROW, "12:30", "court-b"), slot(TOMORROW, "13:00", "court-a", false)],
    });
    expect(ids(await currentOpenSlots(onlyMornings, repository, NOW))).toEqual(ids([wanted]));
  });
  it("reads only the seven London dates from today, with AP-06 alone", async () => {
    const journal: string[] = [];
    const repository: InMemorySlotRepository = new InMemorySlotRepository({ journal, initial: [] });
    await currentOpenSlots(preferences(), repository, NOW);
    expect(journal).toHaveLength(7);
    expect(journal.every((entry: string) => entry.startsWith("list-open court-a "))).toBe(true);
    expect(journal[0]).toBe(`list-open court-a ${TODAY}`);
    expect(journal[6]).toBe("list-open court-a 2026-06-21");
  });
});
