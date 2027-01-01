// The fixed inputs for R21.7. The test composes them in the Jest process and in child processes started with another
// time zone and default locale (printFixtureEmail.ts), and compares the results. The slots are chosen so that a
// locale- or zone-dependent implementation gets a different answer: a Sunday 00:00 start, a Saturday 23:30 start
// (a weekday taken from an instant moves a day at UTC+14 or UTC−11), a slot on the 2026-10-25 clock change, and
// prices that a locale would format with other digits or separators.
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";

export type FixtureEmail = ReturnType<EmailComposer["compose"]>;

function court(id: string, displayName: string): Court {
  return {
    id: CourtId.of(id),
    displayName,
    venue: { system: "better", venueSlug: "test-venue", activitySlug: id },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };
}

function slot(courtId: string, date: string, startTime: string, costPence: number, spaces: number): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime),
    isOpen: true,
    spaces,
    costPence,
    bookingUrl: `https://bookings.example/${courtId}?ref=email&cost=${costPence}`,
  });
}

/** Composes the R21.7 email. Deterministic: no clock, no randomness, so any difference comes from the environment. */
export function composeFixtureEmail(): FixtureEmail {
  const catalogue: CourtCatalogue = new CourtCatalogue([
    court("highbury-tennis", "Highbury Fields"),
    court("tennis-court-outdoor", "Islington Tennis Centre Outdoor"),
  ]);
  const recipient: Preferences = Preferences.restore({
    userId: UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"),
    email: "alex@example.com",
    name: "Alex",
    courts: [CourtId.of("highbury-tennis")],
    windows: [DayTimeWindow.of({ day: 0, hourStart: 0, hourEnd: 24 })],
    active: true,
  });
  return new EmailComposer(catalogue, "https://dev.courtping.net").compose(recipient, [
    slot("highbury-tennis", "2026-12-27", "00:00", 1285, 1),
    slot("highbury-tennis", "2027-01-02", "23:30", 123456, 2),
    slot("tennis-court-outdoor", "2026-10-25", "01:30", 5, 3),
    slot("removed-court", "2026-12-28", "12:00", 0, 1),
  ]);
}
