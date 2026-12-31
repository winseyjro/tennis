import { DAYS_NOTIFIED, wantedOpenSlots } from "../../../../src/application/services/wantedOpenSlots";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";

const USER: UserId = UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d");
// 00:30 London (BST) on Sunday 2026-10-25: the London date is the 25th although the UTC date is the 24th, so reading
// the date from toISOString would read the wrong week.
const NOW: Date = new Date("2026-10-24T23:30:00.000Z");
const WEEK: readonly string[] = [
  "2026-10-25",
  "2026-10-26",
  "2026-10-27",
  "2026-10-28",
  "2026-10-29",
  "2026-10-30",
  "2026-10-31",
];

// Sunday 10:00–11:59 and Wednesday 18:00–20:59 starts, on court-a and court-b only.
function preferences(courts: readonly string[] = ["court-a", "court-b"]): Preferences {
  return Preferences.restore({
    userId: USER,
    email: "alex@example.com",
    name: "Alex",
    courts: courts.map((id: string) => CourtId.of(id)),
    windows: [
      DayTimeWindow.of({ day: 0, hourStart: 10, hourEnd: 12 }),
      DayTimeWindow.of({ day: 3, hourStart: 18, hourEnd: 21 }),
    ],
    active: true,
  });
}

function slot(court: string, date: string, startTime: string, isOpen: boolean = true): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime),
    isOpen,
    spaces: 1,
    costPence: 1285,
    bookingUrl: `https://bookings.example.com/${court}/${date}`,
  });
}

function ids(slots: readonly CourtSlot[]): string[] {
  return slots.map((s: CourtSlot) => s.id.toString()).sort();
}

describe("S14 R5.2 wantedOpenSlots", () => {
  it("reads 7 days", () => {
    expect(DAYS_NOTIFIED).toBe(7);
  });

  it("reads each court × the 7 London dates from the clock's date, once each", async () => {
    const journal: string[] = [];
    const repo: InMemorySlotRepository = new InMemorySlotRepository({ journal });

    await wantedOpenSlots(preferences(), repo, NOW);

    const expected: string[] = ["court-a", "court-b"].flatMap((court: string) =>
      WEEK.map((date: string) => `list-open ${court} ${date}`),
    );
    expect(journal.sort()).toEqual(expected.sort());
  });

  it("reads nothing for a court the preferences don't name", async () => {
    const journal: string[] = [];
    const repo: InMemorySlotRepository = new InMemorySlotRepository({ journal });

    await wantedOpenSlots(preferences(["court-b"]), repo, NOW);

    expect(journal).toHaveLength(DAYS_NOTIFIED);
    expect(journal.every((line: string) => line.startsWith("list-open court-b "))).toBe(true);
  });

  it("keeps only open slots the preferences want", async () => {
    const wanted: readonly CourtSlot[] = [
      slot("court-a", "2026-10-25", "10:00"),
      slot("court-a", "2026-10-28", "20:00"),
      // 11:30 counts as hour 11, inside Sunday 10–12.
      slot("court-b", "2026-10-25", "11:30"),
    ];
    const unwanted: readonly CourtSlot[] = [
      slot("court-a", "2026-10-25", "11:00", false), // closed
      slot("court-a", "2026-10-25", "12:00"), // hourEnd is exclusive
      slot("court-a", "2026-10-26", "10:00"), // Monday: no window
      slot("court-c", "2026-10-25", "10:00"), // court not in preferences
      slot("court-a", "2026-11-01", "10:00"), // Sunday, but the 8th day, outside the week
    ];
    const repo: InMemorySlotRepository = new InMemorySlotRepository({ initial: [...wanted, ...unwanted] });

    const result: readonly CourtSlot[] = await wantedOpenSlots(preferences(), repo, NOW);

    expect(ids(result)).toEqual(ids(wanted));
  });

  it("returns an empty list when nothing is stored", async () => {
    const result: readonly CourtSlot[] = await wantedOpenSlots(
      preferences(),
      new InMemorySlotRepository(),
      NOW,
    );

    expect(result).toEqual([]);
  });
});
