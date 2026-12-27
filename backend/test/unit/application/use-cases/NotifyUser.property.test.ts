// Feature: 03-domain-model, Property 15: An email goes out exactly when the matching set is new
//
// **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7**
//
// NotifyUser runs against the in-memory fakes and a real EmailComposer, all sharing one journal, as in
// NotifyUser.test.ts. The oracle works on plain strings only: the London week comes from Intl in Europe/London plus
// epoch-day arithmetic (not LondonDate.next), and "wanted" is computed from the preferences' literal courts and
// windows with a Date.UTC weekday and the HH of HH:mm (not Preferences.wants or DayTimeWindow.contains).
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import type { OutgoingEmail } from "../../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { NotifyUser, type NotifyUserResult } from "../../../../src/application/use-cases/NotifyUser";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemoryNotificationRepository } from "../../../fakes/InMemoryNotificationRepository";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";
import { RecordingEmailSender } from "../../../fakes/RecordingEmailSender";
import { DAY_MS, instantArb } from "../../domain/arbitraries";
import {
  type GeneratedPreferences,
  hourOfStartTime,
  OFF_CATALOGUE_COURT_ID,
  PREFERENCES_CATALOGUE,
  PREFERENCES_COURT_IDS,
  preferencesArb,
  type WindowLiteral,
  weekdayOfIsoDate,
} from "../../domain/preferences/arbitraries";

const USER_ID = "0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d";
// Another user whose notification lists the same set, which must not stop USER's email (AP-07 is per user).
const OTHER_USER_ID = "5f6e7d8c-9b0a-4c1d-8e2f-3a4b5c6d7e8f";

/** Every court a slot may be on: the preferences' pool plus the off-catalogue one, so the court filter has misses. */
const ALL_COURT_IDS: readonly string[] = [...PREFERENCES_COURT_IDS, OFF_CATALOGUE_COURT_ID];

// The oracle's London date: en-CA formats as YYYY-MM-DD. Independent of LondonDate's en-GB parts lookup.
const LONDON_ISO_DATE: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function isoDatePlusDays(isoDate: string, days: number): string {
  // Midnight UTC has no 23- or 25-hour days, so this is plain calendar arithmetic.
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface SlotSpec {
  readonly courtId: string;
  readonly date: string;
  readonly startTime: string;
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
}

function idOf(spec: SlotSpec): string {
  return `${spec.courtId}#${spec.date}#${spec.startTime}`;
}

/** Distinct per slot, so the text part can be searched for exactly the slots it lists. */
function urlOf(spec: SlotSpec): string {
  return `https://bookings.example.com/${spec.courtId}/${spec.date}/${spec.startTime.replace(":", "")}`;
}

function isWanted(spec: SlotSpec, generated: GeneratedPreferences, week: readonly string[]): boolean {
  const weekday: number = weekdayOfIsoDate(spec.date);
  const hour: number = hourOfStartTime(spec.startTime);
  return (
    spec.isOpen &&
    generated.courts.includes(spec.courtId) &&
    week.includes(spec.date) &&
    generated.windows.some((w: WindowLiteral) => w.day === weekday && w.hourStart <= hour && hour < w.hourEnd)
  );
}

/**
 * Slots around the London week starting `today`: dates from 2 days before to 2 days after it, mostly steered onto a
 * window's weekday (this week, the week before or the week after) at the window's edge hours, with minutes 00, 30 or
 * 59, open three times in four. That puts both sides of the open, court, date-range, weekday and hour checks in play.
 */
function slotSpecArb(today: string, generated: GeneratedPreferences | null): fc.Arbitrary<SlotSpec> {
  const uniformDayHour: fc.Arbitrary<{ offset: number; hour: number }> = fc.record({
    offset: fc.integer({ min: -2, max: 8 }),
    hour: fc.integer({ min: 0, max: 23 }),
  });
  const dayHour: fc.Arbitrary<{ offset: number; hour: number }> =
    generated === null
      ? uniformDayHour
      : fc.oneof(
          { arbitrary: uniformDayHour, weight: 1 },
          {
            arbitrary: fc
              .record({
                window: fc.constantFrom(...generated.windows),
                weekShift: fc.constantFrom(0, 0, 0, 0, -7, 7),
                edge: fc.constantFrom(0, 1, 2, 3),
              })
              .map(({ window, weekShift, edge }) => {
                const raw: number =
                  [window.hourStart - 1, window.hourStart, window.hourEnd - 1, window.hourEnd][edge] ?? 0;
                return {
                  offset: ((window.day - weekdayOfIsoDate(today) + 7) % 7) + weekShift,
                  hour: Math.min(23, Math.max(0, raw)),
                };
              }),
            weight: 3,
          },
        );
  const court: fc.Arbitrary<string> =
    generated === null
      ? fc.constantFrom(...ALL_COURT_IDS)
      : fc.oneof(
          { arbitrary: fc.constantFrom(...generated.courts), weight: 3 },
          { arbitrary: fc.constantFrom(...ALL_COURT_IDS), weight: 1 },
        );
  return fc
    .record({
      courtId: court,
      dayHour,
      minute: fc.constantFrom(0, 30, 59),
      isOpen: fc.oneof({ arbitrary: fc.constant(true), weight: 3 }, { arbitrary: fc.constant(false), weight: 1 }),
      spaces: fc.integer({ min: 0, max: 4 }),
      costPence: fc.constantFrom(0, 5, 1285),
    })
    .map(
      ({ courtId, dayHour: { offset, hour }, minute, isOpen, spaces, costPence }): SlotSpec => ({
        courtId,
        date: isoDatePlusDays(today, offset),
        startTime: `${pad2(hour)}:${pad2(minute)}`,
        isOpen,
        spaces,
        costPence,
      }),
    );
}

interface LatestSpec {
  /** The latest notification's slot IDs. */
  readonly ids: readonly string[];
  /** How long before the clock it was sent. 0 makes record return false (same sentAt, rule 4). */
  readonly ageMs: number;
  /** Also store an older notification for this user that lists exactly the matching set (AP-07 reads the latest). */
  readonly olderSame: boolean;
}

/**
 * The latest notification, chosen relative to the oracle's matching set M: none, M in another order, a strict
 * subset, a superset, or a strict subset (possibly empty) plus unrelated IDs. The unrelated IDs start at :15, a
 * minute slotSpecArb never uses, so they are never in M.
 */
function latestArb(matching: readonly string[], today: string): fc.Arbitrary<LatestSpec | null> {
  const extras: fc.Arbitrary<string[]> = fc.uniqueArray(
    fc
      .tuple(fc.constantFrom(...ALL_COURT_IDS), fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 23 }))
      .map(([courtId, offset, hour]): string => `${courtId}#${isoDatePlusDays(today, offset)}#${pad2(hour)}:15`),
    { minLength: 1, maxLength: 3 },
  );
  const all = { minLength: matching.length };
  const kinds: fc.Arbitrary<string[]>[] = [
    fc
      .tuple(fc.shuffledSubarray([...matching], { maxLength: Math.max(0, matching.length - 1) }), extras)
      .map(([part, more]) => [...part, ...more]),
  ];
  if (matching.length >= 1) {
    kinds.push(fc.shuffledSubarray([...matching], all));
    kinds.push(fc.shuffledSubarray([...matching], all)); // "same" twice: it is the one skip path, so weight it up
    kinds.push(fc.tuple(fc.shuffledSubarray([...matching], all), extras).map(([part, more]) => [...more, ...part]));
  }
  if (matching.length >= 2) {
    kinds.push(fc.shuffledSubarray([...matching], { minLength: 1, maxLength: matching.length - 1 }));
  }
  const spec: fc.Arbitrary<LatestSpec> = fc.record({
    ids: fc.oneof(...kinds),
    ageMs: fc.oneof(
      { arbitrary: fc.constant(0), weight: 1 },
      { arbitrary: fc.integer({ min: 1, max: 7 * DAY_MS }), weight: 5 },
    ),
    olderSame: fc.boolean(),
  });
  return fc.oneof({ arbitrary: fc.constant(null), weight: 1 }, { arbitrary: spec, weight: 3 });
}

interface Scenario {
  readonly now: Date;
  /** null: the user has never saved. */
  readonly generated: GeneratedPreferences | null;
  readonly slots: readonly SlotSpec[];
  readonly latest: LatestSpec | null;
  readonly otherUserSame: boolean;
  // The oracle, from plain values only.
  readonly week: readonly string[];
  /** The IDs of the stored slots the user wants (M), empty unless the preferences are active. */
  readonly matching: readonly string[];
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    now: instantArb,
    // Mostly active, so the slot and notification paths get most of the runs.
    generated: fc.oneof(
      { arbitrary: fc.constant(null), weight: 1 },
      { arbitrary: preferencesArb({ active: false }), weight: 1 },
      { arbitrary: preferencesArb({ active: true }), weight: 5 },
    ),
  })
  .chain(({ now, generated }) => {
    const today: string = LONDON_ISO_DATE.format(now);
    const week: string[] = [0, 1, 2, 3, 4, 5, 6].map((n: number) => isoDatePlusDays(today, n));
    return fc
      .uniqueArray(slotSpecArb(today, generated), { maxLength: 10, selector: idOf })
      .chain((slots: SlotSpec[]) => {
        const matching: string[] =
          generated !== null && generated.active
            ? slots.filter((s: SlotSpec) => isWanted(s, generated, week)).map(idOf)
            : [];
        return fc.record({
          now: fc.constant(now),
          generated: fc.constant(generated),
          slots: fc.constant(slots),
          latest: latestArb(matching, today),
          otherUserSame: fc.boolean(),
          week: fc.constant(week),
          matching: fc.constant(matching),
        });
      });
  });

function notification(userId: UserId, sentAt: Date, ids: readonly string[]): Notification {
  return Notification.create({
    userId,
    sentAt,
    slotIds: ids.map((id: string) => SlotId.parse(id)),
    deliveryStatus: "sent",
    messageId: "earlier-message",
  });
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left: Set<string> = new Set(a);
  const right: Set<string> = new Set(b);
  return left.size === right.size && [...left].every((id: string) => right.has(id));
}

function expectedResult(s: Scenario): NotifyUserResult {
  if (s.generated === null) {
    return { userId: USER_ID, outcome: "skipped", reason: "no-preferences", slotCount: 0 };
  }
  if (!s.generated.active) {
    return { userId: USER_ID, outcome: "skipped", reason: "inactive", slotCount: 0 };
  }
  if (s.matching.length === 0) {
    return { userId: USER_ID, outcome: "skipped", reason: "no-matching-slots", slotCount: 0 };
  }
  if (s.latest !== null && sameSet(s.latest.ids, s.matching)) {
    return { userId: USER_ID, outcome: "skipped", reason: "already-notified", slotCount: s.matching.length };
  }
  // record refuses only a second notification at the same sentAt; the older one is a day earlier still.
  const recorded: boolean = s.latest === null || s.latest.ageMs !== 0;
  return { userId: USER_ID, outcome: "sent", slotCount: s.matching.length, messageId: "msg-1", recorded };
}

function entries(journal: readonly string[], prefix: string): string[] {
  return journal.filter((entry: string) => entry.startsWith(prefix));
}

describe("Feature: 03-domain-model, Property 15: An email goes out exactly when the matching set is new", () => {
  it("R18.1–R18.7 sends exactly when active preferences have a non-empty matching set that differs from the latest", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (s: Scenario) => {
        const user: UserId = UserId.of(USER_ID);
        const other: UserId = UserId.of(OTHER_USER_ID);
        // preferencesArb draws a random user; restore re-owns the same values for USER (D6: no catalogue check).
        const preferences: Preferences | null =
          s.generated === null
            ? null
            : Preferences.restore({
                userId: user,
                email: s.generated.preferences.email,
                name: s.generated.preferences.name,
                courts: s.generated.preferences.courts,
                windows: s.generated.preferences.windows,
                active: s.generated.preferences.active,
              });
        const slots: CourtSlot[] = s.slots.map(
          (spec: SlotSpec): CourtSlot =>
            CourtSlot.create({
              id: SlotId.parse(idOf(spec)),
              isOpen: spec.isOpen,
              spaces: spec.spaces,
              costPence: spec.costPence,
              bookingUrl: urlOf(spec),
            }),
        );
        const latest: Notification | null =
          s.latest === null ? null : notification(user, new Date(s.now.getTime() - s.latest.ageMs), s.latest.ids);
        const seeded: Notification[] = latest === null ? [] : [latest];
        if (latest !== null && s.latest?.olderSame === true && s.matching.length > 0) {
          seeded.push(notification(user, new Date(latest.sentAt.getTime() - DAY_MS), s.matching));
        }
        if (s.otherUserSame && s.matching.length > 0) {
          seeded.push(notification(other, s.now, s.matching));
        }

        const journal: string[] = [];
        const notifications = new InMemoryNotificationRepository({ journal, initial: seeded });
        const sender = new RecordingEmailSender({ journal });
        const useCase = new NotifyUser(
          new InMemoryPreferencesRepository({ journal, initial: preferences === null ? [] : [preferences] }),
          new InMemorySlotRepository({ journal, initial: slots }),
          notifications,
          sender,
          new EmailComposer(PREFERENCES_CATALOGUE),
          new FixedClock(s.now),
        );

        const result: NotifyUserResult = await useCase.execute(user);
        // Copied before the checks below call latestFor, which journals too.
        const calls: string[] = [...journal];

        const expected: NotifyUserResult = expectedResult(s);
        expect(result).toEqual(expected);

        // R18.1, R18.2: a missing or paused user costs one read and nothing else.
        if (s.generated === null || !s.generated.active) {
          expect(calls).toEqual([`get preferences ${USER_ID}`]);
        } else {
          // R18.3: every court × the 7 London dates, once each (parallel, so compared sorted).
          const reads: string[] = s.generated.courts
            .flatMap((courtId: string) => s.week.map((date: string) => `list-open ${courtId} ${date}`))
            .sort();
          expect(entries(calls, "list-open ").sort()).toEqual(reads);
        }

        const sends: string[] = entries(calls, "send ");
        const records: string[] = entries(calls, "record ");
        if (expected.outcome === "skipped") {
          expect(sends).toEqual([]);
          expect(records).toEqual([]);
          expect(sender.sent).toEqual([]);
          return;
        }

        // R18.7: exactly one send, after the reads and AP-07, and the record after it, last.
        expect(sends).toEqual([`send ${preferences?.email ?? ""}`]);
        expect(records).toEqual([`record ${USER_ID} ${s.now.toISOString()}`]);
        const sendAt: number = calls.indexOf(sends[0] ?? "");
        const lastRead: number = Math.max(...calls.map((e: string, i: number) => (e.startsWith("list-open ") ? i : -1)));
        expect(calls.indexOf(`latestFor ${USER_ID}`)).toBeGreaterThan(lastRead);
        expect(sendAt).toBeGreaterThan(calls.indexOf(`latestFor ${USER_ID}`));
        expect(calls.indexOf(records[0] ?? "")).toBe(calls.length - 1);

        // The email is the composer's for exactly M, and its text lists M's slots and no other stored slot.
        const matchingSlots: CourtSlot[] = slots.filter((slot: CourtSlot) => s.matching.includes(slot.id.toString()));
        const email: OutgoingEmail = new EmailComposer(PREFERENCES_CATALOGUE).compose(
          preferences as Preferences,
          matchingSlots,
        );
        expect(sender.sent).toEqual([email]);
        for (const spec of s.slots) {
          expect(email.text.includes(urlOf(spec))).toBe(s.matching.includes(idOf(spec)));
        }

        const stored: Notification | null = await notifications.latestFor(user);
        if (expected.recorded) {
          expect(stored?.slotIds.map((id: SlotId) => id.toString())).toEqual([...s.matching].sort(codeUnitOrder));
          expect(stored?.sentAt.toISOString()).toBe(s.now.toISOString());
          expect(stored?.deliveryStatus).toBe("sent");
          expect(stored?.messageId).toBe("msg-1");
        } else {
          // Same sentAt as the latest: attribute_not_exists refused it and the stored one is unchanged (rule 4).
          expect(stored).toBe(latest);
        }
      }),
      { numRuns: 100 },
    );
  });
});
