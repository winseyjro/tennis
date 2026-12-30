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

import { type OutgoingEmail, PermanentEmailRejection } from "../../../../src/application/ports/EmailSender";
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
          new EmailComposer(PREFERENCES_CATALOGUE, "https://dev.courtping.net"),
          new FixedClock(s.now),
          { allowedRecipients: null },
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
        const email: OutgoingEmail = new EmailComposer(PREFERENCES_CATALOGUE, "https://dev.courtping.net").compose(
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

// ---------------------------------------------------------------------------------------------------------------
// Feature: 13-auth-email-from-domain, Property 3: A rejection is recorded once and not retried for the same set
//
// **Validates: Requirements 4.3, 4.6**
//
// Every scenario has a non-empty matching set M: one slot is built inside a window on a preferred court in the
// London week, and the rest are slotSpecArb's mix. M comes from the same plain-string oracle as Property 15. The
// user may have an earlier notification, sent or failed, whose set always differs from M (a strict subset of M plus
// IDs at :15, a minute no generated slot uses), so the first execute always reaches the send.

interface RejectionScenario {
  readonly now: Date;
  readonly generated: GeneratedPreferences;
  readonly slots: readonly SlotSpec[];
  /** The oracle's matching set M, never empty. */
  readonly matching: readonly string[];
  readonly earlier: {
    readonly ids: readonly string[];
    readonly ageMs: number;
    readonly deliveryStatus: "sent" | "failed";
  } | null;
  /** The redacted message SesEmailSender would put on the rejection. */
  readonly rejectionMessage: string;
}

/** An open slot the preferences want, by construction: a window's weekday in this London week, inside its hours. */
function wantedSlotArb(today: string, generated: GeneratedPreferences): fc.Arbitrary<SlotSpec> {
  return fc
    .record({
      courtId: fc.constantFrom(...generated.courts),
      window: fc.constantFrom(...generated.windows),
      hourStep: fc.nat(),
      minute: fc.constantFrom(0, 30, 59),
      spaces: fc.integer({ min: 0, max: 4 }),
      costPence: fc.constantFrom(0, 5, 1285),
    })
    .map(({ courtId, window, hourStep, minute, spaces, costPence }): SlotSpec => {
      const hour: number = window.hourStart + (hourStep % (window.hourEnd - window.hourStart));
      return {
        courtId,
        date: isoDatePlusDays(today, (window.day - weekdayOfIsoDate(today) + 7) % 7),
        startTime: `${pad2(hour)}:${pad2(minute)}`,
        isOpen: true,
        spaces,
        costPence,
      };
    });
}

const rejectionScenarioArb: fc.Arbitrary<RejectionScenario> = fc
  .record({ now: instantArb, generated: preferencesArb({ active: true }) })
  .chain(({ now, generated }) => {
    const today: string = LONDON_ISO_DATE.format(now);
    const week: string[] = [0, 1, 2, 3, 4, 5, 6].map((n: number) => isoDatePlusDays(today, n));
    return fc
      .tuple(
        wantedSlotArb(today, generated),
        fc.uniqueArray(slotSpecArb(today, generated), { maxLength: 8, selector: idOf }),
      )
      .chain(([wanted, others]: [SlotSpec, SlotSpec[]]) => {
        const slots: SlotSpec[] = [wanted, ...others.filter((s: SlotSpec) => idOf(s) !== idOf(wanted))];
        const matching: string[] = slots.filter((s: SlotSpec) => isWanted(s, generated, week)).map(idOf);
        const extras: fc.Arbitrary<string[]> = fc.uniqueArray(
          fc
            .tuple(fc.constantFrom(...ALL_COURT_IDS), fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 23 }))
            .map(([courtId, offset, hour]): string => `${courtId}#${isoDatePlusDays(today, offset)}#${pad2(hour)}:15`),
          { minLength: 1, maxLength: 3 },
        );
        return fc.record({
          now: fc.constant(now),
          generated: fc.constant(generated),
          slots: fc.constant(slots),
          matching: fc.constant(matching),
          earlier: fc.option(
            fc.record({
              ids: fc
                .tuple(fc.shuffledSubarray(matching, { maxLength: Math.max(0, matching.length - 1) }), extras)
                .map(([part, more]: [string[], string[]]) => [...part, ...more]),
              ageMs: fc.integer({ min: 1, max: 7 * DAY_MS }),
              deliveryStatus: fc.constantFrom<"sent" | "failed">("sent", "failed"),
            }),
            { nil: null },
          ),
          rejectionMessage: fc.string({ maxLength: 80 }).map((text: string) => `MessageRejected: ${text}`),
        });
      });
  });

describe("Feature: 13-auth-email-from-domain, Property 3: A rejection is recorded once and not retried for the same set", () => {
  it("S13 R4.3/R4.6 after a permanent rejection, a second execute for the same set skips already-notified and sends nothing", async () => {
    await fc.assert(
      fc.asyncProperty(rejectionScenarioArb, async (s: RejectionScenario) => {
        // The construction guarantees a wanted slot; if the oracle disagrees, the generator is wrong.
        expect(s.matching.length).toBeGreaterThan(0);

        const user: UserId = UserId.of(USER_ID);
        const preferences: Preferences = Preferences.restore({
          userId: user,
          email: s.generated.preferences.email,
          name: s.generated.preferences.name,
          courts: s.generated.preferences.courts,
          windows: s.generated.preferences.windows,
          active: true,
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
        const seeded: Notification[] = [];
        if (s.earlier !== null) {
          seeded.push(
            Notification.create({
              userId: user,
              sentAt: new Date(s.now.getTime() - s.earlier.ageMs),
              slotIds: s.earlier.ids.map((id: string) => SlotId.parse(id)),
              deliveryStatus: s.earlier.deliveryStatus,
              messageId: s.earlier.deliveryStatus === "sent" ? "earlier-message" : undefined,
            }),
          );
        }

        const journal: string[] = [];
        const notifications = new InMemoryNotificationRepository({ journal, initial: seeded });
        const sender = new RecordingEmailSender({ journal });
        const useCase = new NotifyUser(
          new InMemoryPreferencesRepository({ journal, initial: [preferences] }),
          new InMemorySlotRepository({ journal, initial: slots }),
          notifications,
          sender,
          new EmailComposer(PREFERENCES_CATALOGUE, "https://dev.courtping.net"),
          new FixedClock(s.now),
          { allowedRecipients: null },
        );

        sender.failNext(new PermanentEmailRejection(s.rejectionMessage));
        const first: NotifyUserResult = await useCase.execute(user);
        expect(first).toEqual({
          userId: USER_ID,
          outcome: "failed",
          reason: "rejected",
          slotCount: s.matching.length,
          error: s.rejectionMessage,
          recorded: true,
        });

        // The second message for the same user and set, as SQS or the next poll would deliver it.
        const second: NotifyUserResult = await useCase.execute(user);
        expect(second).toEqual({
          userId: USER_ID,
          outcome: "skipped",
          reason: "already-notified",
          slotCount: s.matching.length,
        });

        // Recorded once, attempted once across both runs, and nothing accepted.
        expect(entries(journal, "send ")).toEqual([`send ${preferences.email}`]);
        expect(entries(journal, "record ")).toEqual([`record ${USER_ID} ${s.now.toISOString()}`]);
        expect(sender.sent).toEqual([]);
        const stored: Notification | null = await notifications.latestFor(user);
        expect(stored?.deliveryStatus).toBe("failed");
        expect(stored?.messageId).toBeUndefined();
        expect(stored?.sentAt.toISOString()).toBe(s.now.toISOString());
        expect(stored?.slotIds.map((id: SlotId) => id.toString())).toEqual([...s.matching].sort(codeUnitOrder));
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Feature: 13-auth-email-from-domain, Property 1: The cap is never exceeded within a window
//
// **Validates: Requirements 5.1, 5.2**
//
// Every scenario has a non-empty matching set M (one wanted slot by construction, as in Property 3), and a history of
// sent and failed notifications whose sets are only IDs at :15, a minute no generated slot uses, so AP-07 never skips
// and every run reaches the cap check. The generator steers towards the edges: mostly 20 to 24 notifications, a
// spread whose largest age is 1 ms inside the window, exactly 24 hours or well outside, and histories that are all
// sent or about one failed in sixteen, so a single failed among the newest 20 comes up often. The oracle is a plain
// loop over the newest 20 by age; it uses neither DAILY_EMAIL_CAP nor DAILY_CAP_WINDOW_MS, so a wrong constant fails
// here as well as in NotifyUser.test.ts's pin.

// Q9's answer (S13 D13), written out rather than imported so the oracle stays independent of the code under test.
const CAP: number = 20;

interface HistoryEntry {
  /** How long before the clock it was sent; unique per scenario, so no two share a sentAt. */
  readonly ageMs: number;
  readonly deliveryStatus: "sent" | "failed";
  readonly ids: readonly string[];
}

interface CapScenario {
  readonly now: Date;
  readonly generated: GeneratedPreferences;
  readonly slots: readonly SlotSpec[];
  readonly matching: readonly string[];
  readonly history: readonly HistoryEntry[];
}

const capScenarioArb: fc.Arbitrary<CapScenario> = fc
  .record({ now: instantArb, generated: preferencesArb({ active: true }) })
  .chain(({ now, generated }) => {
    const today: string = LONDON_ISO_DATE.format(now);
    const week: string[] = [0, 1, 2, 3, 4, 5, 6].map((n: number) => isoDatePlusDays(today, n));
    const historyIds: fc.Arbitrary<string[]> = fc.uniqueArray(
      fc
        .tuple(fc.constantFrom(...ALL_COURT_IDS), fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 23 }))
        .map(([courtId, offset, hour]): string => `${courtId}#${isoDatePlusDays(today, offset)}#${pad2(hour)}:15`),
      { minLength: 1, maxLength: 3 },
    );
    const history: fc.Arbitrary<HistoryEntry[]> = fc
      .record({
        // The largest age the history may have: 1 ms inside the window, exactly its edge, or well past it.
        maxAgeMs: fc.constantFrom(DAY_MS - 1, DAY_MS - 1, DAY_MS, 3 * DAY_MS),
        allSent: fc.boolean(),
        count: fc.oneof(
          { arbitrary: fc.integer({ min: CAP, max: CAP + 4 }), weight: 3 },
          { arbitrary: fc.integer({ min: 0, max: CAP - 1 }), weight: 1 },
        ),
      })
      .chain(({ maxAgeMs, allSent, count }) =>
        fc.uniqueArray(
          fc.record({
            // The edge itself half the time, so at most one entry sits exactly at maxAgeMs.
            ageMs: fc.oneof(fc.integer({ min: 0, max: maxAgeMs }), fc.constant(maxAgeMs)),
            deliveryStatus: allSent
              ? fc.constant<"sent" | "failed">("sent")
              : fc.oneof(
                { arbitrary: fc.constant<"sent" | "failed">("sent"), weight: 15 },
                { arbitrary: fc.constant<"sent" | "failed">("failed"), weight: 1 },
              ),
            ids: historyIds,
          }),
          { minLength: count, maxLength: count, selector: (e: HistoryEntry) => e.ageMs },
        ),
      );
    return fc
      .tuple(
        wantedSlotArb(today, generated),
        fc.uniqueArray(slotSpecArb(today, generated), { maxLength: 8, selector: idOf }),
      )
      .chain(([wanted, others]: [SlotSpec, SlotSpec[]]) => {
        const slots: SlotSpec[] = [wanted, ...others.filter((s: SlotSpec) => idOf(s) !== idOf(wanted))];
        return fc.record({
          now: fc.constant(now),
          generated: fc.constant(generated),
          slots: fc.constant(slots),
          matching: fc.constant(slots.filter((s: SlotSpec) => isWanted(s, generated, week)).map(idOf)),
          history,
        });
      });
  });

/** The oracle: capped exactly when the 20 newest exist and every one is sent less than 24 hours before now. */
function capReached(history: readonly HistoryEntry[]): boolean {
  const newestFirst: HistoryEntry[] = [...history].sort((a: HistoryEntry, b: HistoryEntry) => a.ageMs - b.ageMs);
  if (newestFirst.length < CAP) {
    return false;
  }
  for (let i = 0; i < CAP; i += 1) {
    const entry: HistoryEntry = newestFirst[i] as HistoryEntry;
    if (entry.deliveryStatus !== "sent" || entry.ageMs >= DAY_MS) {
      return false;
    }
  }
  return true;
}

describe("Feature: 13-auth-email-from-domain, Property 1: The cap is never exceeded within a window", () => {
  it("S13 R5.1/R5.2 doesn't send when the 20 newest are all sent inside 24 hours, and otherwise the cap doesn't stop the send", async () => {
    await fc.assert(
      fc.asyncProperty(capScenarioArb, async (s: CapScenario) => {
        expect(s.matching.length).toBeGreaterThan(0);

        const user: UserId = UserId.of(USER_ID);
        const preferences: Preferences = Preferences.restore({
          userId: user,
          email: s.generated.preferences.email,
          name: s.generated.preferences.name,
          courts: s.generated.preferences.courts,
          windows: s.generated.preferences.windows,
          active: true,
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
        const seeded: Notification[] = s.history.map(
          (entry: HistoryEntry): Notification =>
            Notification.create({
              userId: user,
              sentAt: new Date(s.now.getTime() - entry.ageMs),
              slotIds: entry.ids.map((id: string) => SlotId.parse(id)),
              deliveryStatus: entry.deliveryStatus,
              messageId: entry.deliveryStatus === "sent" ? "earlier-message" : undefined,
            }),
        );

        const journal: string[] = [];
        const sender = new RecordingEmailSender({ journal });
        const useCase = new NotifyUser(
          new InMemoryPreferencesRepository({ journal, initial: [preferences] }),
          new InMemorySlotRepository({ journal, initial: slots }),
          new InMemoryNotificationRepository({ journal, initial: seeded }),
          sender,
          new EmailComposer(PREFERENCES_CATALOGUE, "https://dev.courtping.net"),
          new FixedClock(s.now),
          { allowedRecipients: null },
        );

        const result: NotifyUserResult = await useCase.execute(user);

        if (capReached(s.history)) {
          // R5.1: skipped, with nothing sent or recorded.
          expect(result).toEqual({
            userId: USER_ID,
            outcome: "skipped",
            reason: "daily-cap",
            slotCount: s.matching.length,
          });
          expect(entries(journal, "send ")).toEqual([]);
          expect(entries(journal, "record ")).toEqual([]);
          expect(sender.sent).toEqual([]);
        } else {
          // R5.2: the cap doesn't stop it, so the one email goes out as before S13.
          expect(result.outcome).toBe("sent");
          expect(entries(journal, "send ")).toEqual([`send ${preferences.email}`]);
          expect(sender.sent).toHaveLength(1);
        }
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Feature: 13-auth-email-from-domain, Property 2: The guard never lets an unlisted address through
//
// **Validates: Requirements 6.4**
//
// Every scenario has active preferences, a non-empty matching set M (one wanted slot by construction, as in
// Property 3) and no notifications, so without the guard the run would always send. The preferences' email is a
// base address with each letter's case drawn at random; the allow-list is 1 to 4 lower-case addresses from the same
// bases and their near misses (another domain, a prefixed local part), with the email's own lower case added half
// the time. The oracle is a plain loop over the list.

const GUARD_BASE_ADDRESSES: readonly string[] = [
  "alex@example.com",
  "winseyjro@googlemail.com",
  "sam.o'neil+tennis@example.co.uk",
  "a@b",
];

/** A base address and its near misses, all lower case. */
function guardCandidates(base: string): string[] {
  const [local, domain] = base.split("@") as [string, string];
  return [base, `x${local}@${domain}`, `${local}@${domain}.org`, `${local}@other.example`];
}

const GUARD_LIST_POOL: readonly string[] = GUARD_BASE_ADDRESSES.flatMap(guardCandidates);

/** `base` with each character upper- or lower-cased by `upper` in turn. */
function withCase(base: string, upper: readonly boolean[]): string {
  return [...base].map((ch: string, i: number) => (upper[i % upper.length] === true ? ch.toUpperCase() : ch)).join("");
}

interface GuardScenario {
  readonly now: Date;
  readonly generated: GeneratedPreferences;
  readonly slots: readonly SlotSpec[];
  readonly matching: readonly string[];
  /** The stored preferences' email, in mixed case. */
  readonly email: string;
  /** The guard's addresses, lower case, never empty. */
  readonly allowList: readonly string[];
}

const guardScenarioArb: fc.Arbitrary<GuardScenario> = fc
  .record({
    now: instantArb,
    generated: preferencesArb({ active: true }),
    email: fc
      .tuple(fc.constantFrom(...GUARD_BASE_ADDRESSES), fc.array(fc.boolean(), { minLength: 1, maxLength: 40 }))
      .map(([base, upper]: [string, boolean[]]) => withCase(base, upper)),
  })
  .chain(({ now, generated, email }) => {
    const today: string = LONDON_ISO_DATE.format(now);
    const week: string[] = [0, 1, 2, 3, 4, 5, 6].map((n: number) => isoDatePlusDays(today, n));
    return fc
      .tuple(
        wantedSlotArb(today, generated),
        fc.uniqueArray(slotSpecArb(today, generated), { maxLength: 8, selector: idOf }),
        fc.uniqueArray(fc.constantFrom(...GUARD_LIST_POOL), { minLength: 1, maxLength: 4 }),
        fc.boolean(),
        fc.nat(),
      )
      .map(([wanted, others, list, includeOwn, at]): GuardScenario => {
        const slots: SlotSpec[] = [wanted, ...others.filter((s: SlotSpec) => idOf(s) !== idOf(wanted))];
        const own: string = email.toLowerCase();
        const allowList: string[] = list.filter((entry: string) => entry !== own);
        // The own address goes in at a random place half the time, and always when nothing else is left, since
        // NotifierEnv never yields an empty list.
        if (includeOwn || allowList.length === 0) {
          allowList.splice(at % (allowList.length + 1), 0, own);
        }
        return {
          now,
          generated,
          slots,
          matching: slots.filter((s: SlotSpec) => isWanted(s, generated, week)).map(idOf),
          email,
          allowList,
        };
      });
  });

/** The oracle: listed exactly when some entry equals the email in lower case. */
function guardAllows(email: string, allowList: readonly string[]): boolean {
  const lower: string = email.toLowerCase();
  for (const entry of allowList) {
    if (entry === lower) {
      return true;
    }
  }
  return false;
}

describe("Feature: 13-auth-email-from-domain, Property 2: The guard never lets an unlisted address through", () => {
  it("S13 R6.4 reads no slots and sends nothing unless the email, in lower case, is in the allow-list", async () => {
    await fc.assert(
      fc.asyncProperty(guardScenarioArb, async (s: GuardScenario) => {
        expect(s.matching.length).toBeGreaterThan(0);
        expect(s.allowList.length).toBeGreaterThan(0);

        const user: UserId = UserId.of(USER_ID);
        const preferences: Preferences = Preferences.restore({
          userId: user,
          email: s.email,
          name: s.generated.preferences.name,
          courts: s.generated.preferences.courts,
          windows: s.generated.preferences.windows,
          active: true,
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

        const journal: string[] = [];
        const sender = new RecordingEmailSender({ journal });
        const useCase = new NotifyUser(
          new InMemoryPreferencesRepository({ journal, initial: [preferences] }),
          new InMemorySlotRepository({ journal, initial: slots }),
          new InMemoryNotificationRepository({ journal, initial: [] }),
          sender,
          new EmailComposer(PREFERENCES_CATALOGUE, "https://dev.courtping.net"),
          new FixedClock(s.now),
          { allowedRecipients: new Set(s.allowList) },
        );

        const result: NotifyUserResult = await useCase.execute(user);

        if (guardAllows(s.email, s.allowList)) {
          // Listed: the guard doesn't stop it, so the one email goes out as before S13.
          expect(result.outcome).toBe("sent");
          expect(entries(journal, "list-open ").length).toBeGreaterThan(0);
          expect(entries(journal, "send ")).toEqual([`send ${s.email}`]);
          expect(sender.sent).toHaveLength(1);
        } else {
          // Not listed: one preferences read and nothing else, so no slot read and no send.
          expect(result).toEqual({
            userId: USER_ID,
            outcome: "skipped",
            reason: "recipient-not-allowed",
            slotCount: 0,
          });
          expect(journal).toEqual([`get preferences ${USER_ID}`]);
          expect(sender.sent).toEqual([]);
        }
      }),
      { numRuns: 100 },
    );
  });
});
