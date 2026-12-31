// Feature: 14-welcome-email, Property 2: The welcome lists only slots that haven't started
//
// **Validates: Requirements 5.1**
//
// SendWelcomeEmail runs against the in-memory fakes. The oracle is a plain loop over the generated slot specs: the
// London date and time come from its own Intl formatters and the week from epoch-day arithmetic, not from
// LondonDate, londonTimeOfDay or wantedOpenSlots. Preferences want every hour of every day, so the only filters in
// play are the court, the 7-date week, open and the started-slot rule.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { SendWelcomeEmail, type SendWelcomeResult } from "../../../../src/application/use-cases/SendWelcomeEmail";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import type { Notification } from "../../../../src/domain/notifications/Notification";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemoryNotificationRepository } from "../../../fakes/InMemoryNotificationRepository";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";
import { RecordingEmailSender } from "../../../fakes/RecordingEmailSender";
import { DAY_MS, instantArb } from "../../domain/arbitraries";
import { testCourt } from "../courts";

const USER: UserId = UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d");
const COURT: string = "court-a";

// en-CA formats as YYYY-MM-DD; kept apart from the production helpers' formatters.
const ORACLE_DATE: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const ORACLE_TIME: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function isoDatePlusDays(isoDate: string, days: number): string {
  // Midnight UTC has no 23- or 25-hour days, so this is plain calendar arithmetic.
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

interface SlotSpec {
  readonly date: string;
  readonly startTime: string;
  readonly isOpen: boolean;
}

function idOf(spec: SlotSpec): string {
  return `${COURT}#${spec.date}#${spec.startTime}`;
}

/**
 * Dates from yesterday to 7 days ahead (so both edges of the week are outside it), with start times either uniform or
 * within an hour and a minute of the clock's London time, which puts the "at the current minute" boundary in play.
 */
function slotSpecArb(today: string, nowHour: number, nowMinute: number): fc.Arbitrary<SlotSpec> {
  const uniform: fc.Arbitrary<{ hour: number; minute: number }> = fc.record({
    hour: fc.integer({ min: 0, max: 23 }),
    minute: fc.constantFrom(0, 15, 30, 45, 59),
  });
  const nearNow: fc.Arbitrary<{ hour: number; minute: number }> = fc
    .record({ hourShift: fc.integer({ min: -1, max: 1 }), minuteShift: fc.integer({ min: -1, max: 1 }) })
    .map(({ hourShift, minuteShift }) => ({
      hour: Math.min(23, Math.max(0, nowHour + hourShift)),
      minute: Math.min(59, Math.max(0, nowMinute + minuteShift)),
    }));
  return fc
    .record({
      dayOffset: fc.oneof({ arbitrary: fc.constant(0), weight: 3 }, { arbitrary: fc.integer({ min: -1, max: 7 }), weight: 2 }),
      time: fc.oneof({ arbitrary: uniform, weight: 1 }, { arbitrary: nearNow, weight: 2 }),
      isOpen: fc.boolean(),
    })
    .map(({ dayOffset, time, isOpen }) => ({
      date: isoDatePlusDays(today, dayOffset),
      startTime: `${pad2(time.hour)}:${pad2(time.minute)}`,
      isOpen,
    }));
}

const scenarioArb: fc.Arbitrary<{ now: Date; specs: readonly SlotSpec[] }> = instantArb.chain((now: Date) => {
  const today: string = ORACLE_DATE.format(now);
  const parts: Intl.DateTimeFormatPart[] = ORACLE_TIME.formatToParts(now);
  const nowHour: number = Number(parts.find((p) => p.type === "hour")?.value);
  const nowMinute: number = Number(parts.find((p) => p.type === "minute")?.value);
  return fc
    .uniqueArray(slotSpecArb(today, nowHour, nowMinute), { selector: idOf, maxLength: 25 })
    .map((specs: SlotSpec[]) => ({ now, specs }));
});

function toSlot(spec: SlotSpec): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(COURT), LondonDate.parse(spec.date), spec.startTime),
    isOpen: spec.isOpen,
    spaces: 1,
    costPence: 1000,
    bookingUrl: `https://bookings.example.com/${spec.date}/${spec.startTime.replace(":", "")}`,
  });
}

describe("Property 2: The welcome lists only slots that haven't started", () => {
  it("lists exactly the open slots of the London week whose date is after today or whose time is after now", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ now, specs }) => {
        const today: string = ORACLE_DATE.format(now);
        const parts: Intl.DateTimeFormatPart[] = ORACLE_TIME.formatToParts(now);
        const nowTime: string = `${parts.find((p) => p.type === "hour")?.value}:${parts.find((p) => p.type === "minute")?.value}`;
        const week: string[] = [];
        for (let offset: number = 0; offset < 7; offset += 1) {
          week.push(isoDatePlusDays(today, offset));
        }
        // Plain-loop oracle.
        const expected: string[] = [];
        for (const spec of specs) {
          const inWeek: boolean = week.includes(spec.date);
          const started: boolean = spec.date === today && spec.startTime <= nowTime;
          if (spec.isOpen && inWeek && !started) {
            expected.push(idOf(spec));
          }
        }
        expected.sort();

        const preferences: Preferences = Preferences.restore({
          userId: USER,
          email: "alex@example.com",
          name: "Alex",
          courts: [CourtId.of(COURT)],
          windows: [0, 1, 2, 3, 4, 5, 6].map((day: number) => DayTimeWindow.of({ day, hourStart: 0, hourEnd: 24 })),
          active: true,
        });
        const notifications: InMemoryNotificationRepository = new InMemoryNotificationRepository();
        const sender: RecordingEmailSender = new RecordingEmailSender();
        const composer: EmailComposer = new EmailComposer(
          new CourtCatalogue([testCourt(COURT)]),
          "https://dev.courtping.net",
        );
        const useCase: SendWelcomeEmail = new SendWelcomeEmail(
          new InMemoryPreferencesRepository({ initial: [preferences] }),
          new InMemorySlotRepository({ initial: specs.map(toSlot) }),
          notifications,
          sender,
          composer,
          new FixedClock(now),
          { allowedRecipients: null },
        );

        const result: SendWelcomeResult = await useCase.execute(USER);

        expect(result.outcome).toBe("sent");
        if (result.outcome !== "sent") {
          return;
        }
        expect(result.slotCount).toBe(expected.length);
        const email = sender.sent[0];
        for (const spec of specs) {
          const url: string = toSlot(spec).bookingUrl;
          expect(email?.text.includes(url)).toBe(expected.includes(idOf(spec)));
        }
        const stored: Notification | null = await notifications.latestFor(USER);
        if (expected.length === 0) {
          expect(stored).toBeNull();
        } else {
          expect((stored?.slotIds ?? []).map((id: SlotId) => id.toString()).sort()).toEqual(expected);
        }
      }),
      { numRuns: 100 },
    );
  });
});
