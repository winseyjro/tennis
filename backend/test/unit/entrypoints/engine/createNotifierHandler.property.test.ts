// Feature: 06-matching-and-notification, Property 6: A notifier batch emails each user at most once, with exactly their matching slots
// **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.11, 7.1**
//
// createNotifierHandler.test.ts pins the named cases. This file runs the handler on the real NotifyUser over the
// in-memory fakes, a recording sender and a fixed clock, as that file does, over any stored state (up to three users
// with missing, paused or active preferences, slots on and off the Notification_Week, prior notifications) and any
// batch of up to 10 SQS records. The oracle is a plain model of the batch: it walks the records in order, keeps each
// user's latest notified set, and computes a user's matching slots from the preferences' literal courts and windows,
// a Date.UTC weekday and the HH of HH:mm (not Preferences.wants), over a London week from Intl (not LondonDate).
//
// The stored-state generators are shared at module level, so Property 7 (task 8.4) can reuse them in a second `it`.
// preferencesArb and slotNearArb come from the S03 shared file. S03's week-steered slot and latest-notification
// generators are local to NotifyUser.property.test.ts, so they are mirrored here rather than moved out of that file.
// Prior notifications are always sent before the clock: one at the clock's instant makes AP-08 resolve false, so a
// fixed clock would let a second message for that user send again, which no real clock does (R6.9's unit test covers
// that case).
import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type { SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import type { OutgoingEmail } from "../../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { NotifyUser, type SkipReason } from "../../../../src/application/use-cases/NotifyUser";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { createNotifierHandler, type NotifierHandler } from "../../../../src/entrypoints/engine/createNotifierHandler";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemoryNotificationRepository } from "../../../fakes/InMemoryNotificationRepository";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { RecordingEmailSender } from "../../../fakes/RecordingEmailSender";
import { DAY_MS, instantArb, uuidArb } from "../../domain/arbitraries";
import {
  type GeneratedPreferences,
  hourOfStartTime,
  OFF_CATALOGUE_COURT_ID,
  PREFERENCES_CATALOGUE,
  PREFERENCES_COURT_IDS,
  preferencesArb,
  type SlotLiteral,
  slotNearArb,
  type WindowLiteral,
  weekdayOfIsoDate,
} from "../../domain/preferences/arbitraries";
import { lambdaContext, loadEventFixture } from "../handlerFixtures";
import type { SendWelcomeEmail } from "../../../../src/application/use-cases/SendWelcomeEmail";
import type { SendSavedEmail } from "../../../../src/application/use-cases/SendSavedEmail";
// Not used by the S06 cases, which send no welcome message (S14 D5).
const NO_WELCOME: Pick<SendWelcomeEmail, "execute"> = {
  execute: () => Promise.reject(new Error("unexpected welcome message")),
};

// Not used by these cases, which send no saved message (S19).
const NO_SAVED: Pick<SendSavedEmail, "execute"> = {
  execute: () => Promise.reject(new Error("unexpected saved message")),
};
const RUNS = 100;
const CONTEXT_NAME: string = "TennisDev-App-Notifier";
const MAX_BATCH: number = 10;
const MAX_USERS: number = 3;
const MAX_SLOTS_PER_USER: number = 6;

/** Every court a slot may be on: the preferences' pool plus the off-catalogue one, so the court filter has misses. */
const ALL_COURT_IDS: readonly string[] = [...PREFERENCES_COURT_IDS, OFF_CATALOGUE_COURT_ID];

// The oracle's London date: en-CA formats as YYYY-MM-DD. Independent of LondonDate's en-GB parts lookup.
const LONDON_ISO_DATE: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const FIXTURE_RECORD: SQSRecord = onlyRecord(loadEventFixture("sqs-user-notification") as SQSEvent);

function onlyRecord(event: SQSEvent): SQSRecord {
  const [record] = event.Records;
  if (record === undefined || event.Records.length !== 1) {
    throw new Error("sqs-user-notification.json must hold one record");
  }
  return record;
}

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

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left: Set<string> = new Set(a);
  const right: Set<string> = new Set(b);
  return left.size === right.size && [...left].every((id: string) => right.has(id));
}

// ---------------------------------------------------------------------------------------------------------------
// Stored state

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

/** Distinct per slot, so an email's text can be searched for exactly the slots it lists. */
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

const slotExtrasArb = fc.record({
  isOpen: fc.oneof({ arbitrary: fc.constant(true), weight: 3 }, { arbitrary: fc.constant(false), weight: 1 }),
  spaces: fc.integer({ min: 0, max: 4 }),
  costPence: fc.constantFrom(0, 5, 1285),
});

/**
 * S03 Property 15's slot generator: dates from 2 days before to 8 days after `today`, mostly steered onto a window's
 * weekday (this week, the week before or the week after) at the window's edge hours, with minutes 00, 30 or 59.
 */
function weekSlotArb(today: string, generated: GeneratedPreferences | null): fc.Arbitrary<SlotSpec> {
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
    .record({ courtId: court, dayHour, minute: fc.constantFrom(0, 30, 59), extras: slotExtrasArb })
    .map(
      ({ courtId, dayHour: { offset, hour }, minute, extras }): SlotSpec => ({
        courtId,
        date: isoDatePlusDays(today, offset),
        startTime: `${pad2(hour)}:${pad2(minute)}`,
        isOpen: extras.isOpen,
        spaces: extras.spaces,
        costPence: extras.costPence,
      }),
    );
}

/** Mostly week-steered slots; a few from the shared slotNearArb, whose dates fall anywhere in 2000–2100. */
function slotSpecArb(today: string, generated: GeneratedPreferences | null): fc.Arbitrary<SlotSpec> {
  if (generated === null) {
    return weekSlotArb(today, null);
  }
  const anywhere: fc.Arbitrary<SlotSpec> = fc
    .tuple(slotNearArb(generated), slotExtrasArb)
    .map(([slot, extras]: [SlotLiteral, { isOpen: boolean; spaces: number; costPence: number }]) => ({
      courtId: slot.courtId,
      date: slot.date,
      startTime: slot.startTime,
      isOpen: extras.isOpen,
      spaces: extras.spaces,
      costPence: extras.costPence,
    }));
  return fc.oneof({ arbitrary: weekSlotArb(today, generated), weight: 4 }, { arbitrary: anywhere, weight: 1 });
}

interface LatestSpec {
  /** The latest notification's slot IDs. */
  readonly ids: readonly string[];
  /** How long before the clock it was sent: at least 1 ms (see the header). */
  readonly ageMs: number;
  /** Also store an older notification for this user that lists exactly the matching set (AP-07 reads the latest). */
  readonly olderSame: boolean;
}

/**
 * S03 Property 15's latest-notification generator, relative to the user's matching set M: none, M in another order,
 * a strict subset, a superset, or a strict subset (possibly empty) plus unrelated IDs at :15.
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
    ageMs: fc.integer({ min: 1, max: 7 * DAY_MS }),
    olderSame: fc.boolean(),
  });
  return fc.oneof({ arbitrary: fc.constant(null), weight: 1 }, { arbitrary: spec, weight: 3 });
}

interface UserPlan {
  readonly userId: string;
  /** Distinct per user, so a recipient names one user and a log line can be searched for every address. */
  readonly email: string;
  /** null: the user has never saved. */
  readonly generated: GeneratedPreferences | null;
}

interface StoredState {
  readonly now: Date;
  /** The oracle's Notification_Week: London today and the next 6 dates. */
  readonly week: readonly string[];
  readonly users: readonly UserPlan[];
  /** Every stored slot, unique by ID, shared by all users. */
  readonly slots: readonly SlotSpec[];
  /** Per user (by index): the IDs of the stored slots they want, empty unless their preferences are active. */
  readonly matching: readonly (readonly string[])[];
  /** Per user (by index): the latest prior notification, if any. */
  readonly latest: readonly (LatestSpec | null)[];
}

function matchingFor(user: UserPlan, slots: readonly SlotSpec[], week: readonly string[]): string[] {
  const generated: GeneratedPreferences | null = user.generated;
  if (generated === null || !generated.active) {
    return [];
  }
  return slots.filter((spec: SlotSpec) => isWanted(spec, generated, week)).map(idOf);
}

function uniqueById(specs: readonly SlotSpec[]): SlotSpec[] {
  const seen: Set<string> = new Set<string>();
  return specs.filter((spec: SlotSpec) => {
    const id: string = idOf(spec);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

// Mostly active, so the slot and notification paths get most of the runs.
const userPreferencesArb: fc.Arbitrary<GeneratedPreferences | null> = fc.oneof(
  { arbitrary: fc.constant(null), weight: 1 },
  { arbitrary: preferencesArb({ active: false }), weight: 1 },
  { arbitrary: preferencesArb({ active: true }), weight: 5 },
);

/** One to three users, each with their own preferences and slots steered at them, in one shared store. */
const storedStateArb: fc.Arbitrary<StoredState> = fc
  .record({ now: instantArb, userIds: fc.uniqueArray(uuidArb, { minLength: 1, maxLength: MAX_USERS }) })
  .chain(({ now, userIds }) =>
    fc.tuple(...userIds.map(() => userPreferencesArb)).chain((generated: (GeneratedPreferences | null)[]) => {
      const today: string = LONDON_ISO_DATE.format(now);
      const week: string[] = [0, 1, 2, 3, 4, 5, 6].map((n: number) => isoDatePlusDays(today, n));
      const users: UserPlan[] = userIds.map(
        (userId: string, i: number): UserPlan => ({
          userId,
          email: `player${i}@example.com`,
          generated: generated[i] ?? null,
        }),
      );
      return fc
        .tuple(
          ...users.map((user: UserPlan) =>
            fc.array(slotSpecArb(today, user.generated), { maxLength: MAX_SLOTS_PER_USER }),
          ),
        )
        .chain((perUser: SlotSpec[][]) => {
          const slots: SlotSpec[] = uniqueById(perUser.flat());
          const matching: string[][] = users.map((user: UserPlan) => matchingFor(user, slots, week));
          return fc
            .tuple(...matching.map((ids: string[]) => latestArb(ids, today)))
            .map((latest: (LatestSpec | null)[]): StoredState => ({ now, week, users, slots, matching, latest }));
        });
    }),
  );

function userAt(state: StoredState, index: number): UserPlan {
  const user: UserPlan | undefined = state.users[index];
  if (user === undefined) throw new Error(`no user ${index}`);
  return user;
}

function matchingAt(state: StoredState, index: number): readonly string[] {
  return state.matching[index] ?? [];
}

// ---------------------------------------------------------------------------------------------------------------
// Batches

/** A message for one of the state's users (by index), whose send, if it gets that far, may be made to reject. */
interface MessagePlan {
  readonly kind: "message";
  readonly user: number;
  readonly failSend: boolean;
}

/** A body the notifier must refuse before NotifyUser runs. */
interface BadBodyPlan {
  readonly kind: "bad";
  readonly body: string;
}

type RecordPlan = MessagePlan | BadBodyPlan;

/** Not JSON, failing the strict schema, or holding an ID UserId.of refuses; several name a real user's ID. */
function badBodyArb(userIds: readonly string[]): fc.Arbitrary<BadBodyPlan> {
  const someUser: fc.Arbitrary<string> = fc.constantFrom(...userIds);
  const body: fc.Arbitrary<string> = fc.oneof(
    someUser.map((id: string) => `userId=${id}`),
    fc.constantFrom("{}", "null", "[]", '{"userId":42}', '{"userId":""}', '{"userId":"NOT-A-UUID"}'),
    someUser.map((id: string) => JSON.stringify({ userId: id, extra: 1 })),
    someUser.map((id: string) => JSON.stringify({ userId: `A${id.slice(1).toUpperCase()}` })),
    someUser.map((id: string) => JSON.stringify({ userId: `${id}\n` })),
  );
  return body.map((value: string): BadBodyPlan => ({ kind: "bad", body: value }));
}

function messageArb(userCount: number, failSend: fc.Arbitrary<boolean>): fc.Arbitrary<MessagePlan> {
  return fc
    .record({ user: fc.integer({ min: 0, max: userCount - 1 }), failSend })
    .map(({ user, failSend: fail }): MessagePlan => ({ kind: "message", user, failSend: fail }));
}

/**
 * Most batches hold up to 10 records, mostly messages (with repeated users, since there are at most three) and a
 * quarter of sends made to reject; about one in four is failure-heavy (1–3 records, every send rejecting), so
 * batches where every record fails, and Powertools throws, come up too.
 */
function batchArb(state: StoredState): fc.Arbitrary<RecordPlan[]> {
  const userIds: string[] = state.users.map((user: UserPlan) => user.userId);
  const normal: fc.Arbitrary<RecordPlan> = fc.oneof(
    {
      arbitrary: messageArb(
        state.users.length,
        fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 }),
      ),
      weight: 4,
    },
    { arbitrary: badBodyArb(userIds), weight: 1 },
  );
  const heavy: fc.Arbitrary<RecordPlan> = fc.oneof(
    messageArb(state.users.length, fc.constant(true)),
    badBodyArb(userIds),
  );
  return fc.oneof(
    { arbitrary: fc.array(normal, { minLength: 1, maxLength: MAX_BATCH }), weight: 3 },
    { arbitrary: fc.array(heavy, { minLength: 1, maxLength: 3 }), weight: 1 },
  );
}

function messageIdOf(index: number): string {
  return `m-${index}`;
}

/** The batch as SQS delivers it: the fixture's record with each plan's message ID and body. */
function eventFor(state: StoredState, records: readonly RecordPlan[]): SQSEvent {
  return {
    Records: records.map(
      (plan: RecordPlan, index: number): SQSRecord => ({
        ...FIXTURE_RECORD,
        messageId: messageIdOf(index),
        body: plan.kind === "bad" ? plan.body : JSON.stringify({ userId: userAt(state, plan.user).userId }),
      }),
    ),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The handler under test

/** What SesEmailSender throws, carrying the recipient as an own property, which the Logger would copy (D17). */
const SEND_REJECTION_MESSAGE: string =
  "MessageRejected: Email address is not verified. The following identities failed the check in region EU-WEST-2: <address>";

function sendRejection(to: string): Error {
  const error: Error = new Error(SEND_REJECTION_MESSAGE);
  error.name = "EmailSendError";
  return Object.assign(error, { recipient: to });
}

/** Rejects the send calls whose zero-based position is in `failing`; every call is journalled. */
class ScriptedSender extends RecordingEmailSender {
  private calls: number = 0;

  constructor(
    journal: string[],
    private readonly failing: ReadonlySet<number>,
  ) {
    super({ journal });
  }

  override send(email: OutgoingEmail): Promise<string> {
    if (this.failing.has(this.calls)) this.failNext(sendRejection(email.to));
    this.calls += 1;
    return super.send(email);
  }
}

interface Harness {
  /** Shared by every fake, so the order of calls across ports and records is visible. */
  readonly journal: string[];
  readonly sender: ScriptedSender;
  readonly notifications: InMemoryNotificationRepository;
  readonly logger: RecordingLogSink;
  readonly handler: NotifierHandler;
  /** Per user (by index): the stored preferences, re-owned for that user with their email. */
  readonly preferences: readonly (Preferences | null)[];
  /** Per user (by index): the seeded latest notification. */
  readonly seededLatest: readonly (Notification | null)[];
  readonly slotsById: ReadonlyMap<string, CourtSlot>;
}

function notification(userId: UserId, sentAt: Date, ids: readonly string[]): Notification {
  return Notification.create({
    userId,
    sentAt,
    slotIds: ids.map((id: string) => SlotId.parse(id)),
    deliveryStatus: "sent",
    messageId: "earlier-message",
  });
}

/** The real NotifyUser on fakes seeded with `state`; the sends at the positions in `failingSends` reject. */
function harnessFor(state: StoredState, failingSends: ReadonlySet<number> = new Set<number>()): Harness {
  const journal: string[] = [];
  // preferencesArb draws a random user; restore re-owns the same values for this user (D6: no catalogue check).
  const preferences: (Preferences | null)[] = state.users.map((user: UserPlan): Preferences | null =>
    user.generated === null
      ? null
      : Preferences.restore({
        userId: UserId.of(user.userId),
        email: user.email,
        name: user.generated.preferences.name,
        courts: user.generated.preferences.courts,
        windows: user.generated.preferences.windows,
        active: user.generated.preferences.active,
      }),
  );
  const slots: CourtSlot[] = state.slots.map(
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
  const seededLatest: (Notification | null)[] = state.users.map((user: UserPlan, i: number) => {
    const spec: LatestSpec | null = state.latest[i] ?? null;
    if (spec === null) return null;
    const id: UserId = UserId.of(user.userId);
    const latest: Notification = notification(id, new Date(state.now.getTime() - spec.ageMs), spec.ids);
    seeded.push(latest);
    if (spec.olderSame && matchingAt(state, i).length > 0) {
      seeded.push(notification(id, new Date(latest.sentAt.getTime() - DAY_MS), matchingAt(state, i)));
    }
    return latest;
  });

  const notifications: InMemoryNotificationRepository = new InMemoryNotificationRepository({
    journal,
    initial: seeded,
  });
  const sender: ScriptedSender = new ScriptedSender(journal, failingSends);
  const logger: RecordingLogSink = new RecordingLogSink();
  const notifyUser: NotifyUser = new NotifyUser(
    new InMemoryPreferencesRepository({
      journal,
      initial: preferences.filter((p: Preferences | null): p is Preferences => p !== null),
    }),
    new InMemorySlotRepository({ journal, initial: slots }),
    notifications,
    sender,
    new EmailComposer(PREFERENCES_CATALOGUE, "https://dev.courtping.net"),
    new FixedClock(state.now),
    { allowedRecipients: null },
  );
  return {
    journal,
    sender,
    notifications,
    logger,
    handler: createNotifierHandler({ notifyUser, sendWelcomeEmail: NO_WELCOME, sendSavedEmail: NO_SAVED, logger }),
    preferences,
    seededLatest,
    slotsById: new Map(slots.map((slot: CourtSlot) => [slot.id.toString(), slot])),
  };
}

const FULL_FAILURE = "FullBatchFailureError";

/** The reported message IDs, or FULL_FAILURE when Powertools threw because every record failed. */
async function runBatch(h: Harness, event: SQSEvent): Promise<string[] | typeof FULL_FAILURE> {
  try {
    const response: SQSBatchResponse = await h.handler(event, lambdaContext(CONTEXT_NAME));
    return response.batchItemFailures.map((failure) => failure.itemIdentifier);
  } catch (error: unknown) {
    if (error instanceof FullBatchFailureError) return FULL_FAILURE;
    throw error;
  }
}

/** The journal with each run of consecutive AP-06 reads sorted: they run in parallel, so their order is free. */
function withSortedReads(journal: readonly string[]): string[] {
  const out: string[] = [];
  let reads: string[] = [];
  for (const entry of [...journal, ""]) {
    if (entry.startsWith("list-open ")) {
      reads.push(entry);
      continue;
    }
    out.push(...reads.sort(), ...(entry === "" ? [] : [entry]));
    reads = [];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The model

interface SentOutcome {
  readonly kind: "sent";
  readonly user: number;
  readonly messageId: string;
}

type Outcome =
  | { readonly kind: "bad" }
  | { readonly kind: "skipped"; readonly user: number; readonly reason: SkipReason; readonly slotCount: number }
  | SentOutcome
  | { readonly kind: "rejected"; readonly user: number };

function sentOutcomes(model: Model): SentOutcome[] {
  return model.outcomes.filter((outcome: Outcome): outcome is SentOutcome => outcome.kind === "sent");
}

interface Model {
  /** Per record, in batch order. */
  readonly outcomes: readonly Outcome[];
  /** Zero-based positions, among all send calls, of the sends made to reject. */
  readonly failingSends: ReadonlySet<number>;
  /** How many `already-notified` skips came from a send earlier in the same batch (R7.1). */
  readonly repeatSkips: number;
}

/** The batch walked in order (R6.11): each user's latest notified set moves only when a send resolves (R6.7, R6.8). */
function modelOf(state: StoredState, records: readonly RecordPlan[]): Model {
  const latest: (readonly string[] | null)[] = state.users.map(
    (_user: UserPlan, i: number) => state.latest[i]?.ids ?? null,
  );
  const sentInBatch: Set<number> = new Set<number>();
  const failingSends: Set<number> = new Set<number>();
  const outcomes: Outcome[] = [];
  let sendCalls: number = 0;
  let accepted: number = 0;
  let repeatSkips: number = 0;
  for (const plan of records) {
    if (plan.kind === "bad") {
      outcomes.push({ kind: "bad" });
      continue;
    }
    const generated: GeneratedPreferences | null = userAt(state, plan.user).generated;
    const matching: readonly string[] = matchingAt(state, plan.user);
    const previous: readonly string[] | null = latest[plan.user] ?? null;
    if (generated === null) {
      outcomes.push({ kind: "skipped", user: plan.user, reason: "no-preferences", slotCount: 0 });
    } else if (!generated.active) {
      outcomes.push({ kind: "skipped", user: plan.user, reason: "inactive", slotCount: 0 });
    } else if (matching.length === 0) {
      outcomes.push({ kind: "skipped", user: plan.user, reason: "no-matching-slots", slotCount: 0 });
    } else if (previous !== null && sameSet(previous, matching)) {
      outcomes.push({ kind: "skipped", user: plan.user, reason: "already-notified", slotCount: matching.length });
      if (sentInBatch.has(plan.user)) repeatSkips += 1;
    } else {
      const call: number = sendCalls;
      sendCalls += 1;
      if (plan.failSend) {
        failingSends.add(call);
        outcomes.push({ kind: "rejected", user: plan.user });
      } else {
        accepted += 1;
        latest[plan.user] = matching;
        sentInBatch.add(plan.user);
        outcomes.push({ kind: "sent", user: plan.user, messageId: `msg-${accepted}` });
      }
    }
  }
  return { outcomes, failingSends, repeatSkips };
}

/** The port calls of each record's run, AP-06 reads sorted, in batch order; a bad body makes none (R6.1). */
function expectedJournal(state: StoredState, records: readonly RecordPlan[], model: Model): string[] {
  const journal: string[] = [];
  records.forEach((plan: RecordPlan, index: number) => {
    const outcome: Outcome | undefined = model.outcomes[index];
    if (plan.kind === "bad" || outcome === undefined || outcome.kind === "bad") return;
    const user: UserPlan = userAt(state, plan.user);
    // R6.2: AP-05 first, and nothing else for a missing or paused user.
    journal.push(`get preferences ${user.userId}`);
    if (user.generated === null || !user.generated.active) return;
    // R6.3: every court of the preferences for each date of the week.
    const reads: string[] = user.generated.courts.flatMap((courtId: string) =>
      state.week.map((date: string) => `list-open ${courtId} ${date}`),
    );
    journal.push(...reads.sort());
    // R6.5: no AP-07 when nothing matches.
    if (outcome.kind === "skipped" && outcome.reason === "no-matching-slots") return;
    journal.push(`latestFor ${user.userId}`);
    // R6.6: no send and no AP-08 for the same set.
    if (outcome.kind === "skipped") return;
    // S13 R5.3: the daily cap's AP-11 read, only once AP-07 has passed. A user here has at most three notifications
    // (two seeded, one from this batch), so the cap itself never skips.
    journal.push(`listFor ${user.userId}`);
    journal.push(`send ${user.email}`);
    // R6.7, R6.8: AP-08 after, and only after, a send that resolved.
    if (outcome.kind === "sent") journal.push(`record ${user.userId} ${state.now.toISOString()}`);
  });
  return journal;
}

/** One line per record (R6.1, R6.7, R6.8), with exactly the design's attributes. */
function expectedLines(state: StoredState, model: Model): LogEntry[] {
  return model.outcomes.map((outcome: Outcome, index: number): LogEntry => {
    if (outcome.kind === "bad") {
      return {
        level: "error",
        message: "notification failed",
        attributes: {
          messageId: messageIdOf(index),
          error: { name: "ValidationError", message: expect.any(String) as unknown },
        },
      };
    }
    const userId: string = userAt(state, outcome.user).userId;
    switch (outcome.kind) {
      case "skipped":
        return {
          level: "info",
          message: "notification skipped",
          attributes: { userId, reason: outcome.reason, slotCount: outcome.slotCount },
        };
      case "sent":
        return {
          level: "info",
          message: "user notified",
          attributes: { userId, slotCount: matchingAt(state, outcome.user).length, sesMessageId: outcome.messageId },
        };
      case "rejected":
        return {
          level: "error",
          message: "notification failed",
          attributes: {
            messageId: messageIdOf(index),
            userId,
            error: { name: "EmailSendError", message: SEND_REJECTION_MESSAGE },
          },
        };
    }
  });
}

function isFailure(outcome: Outcome): boolean {
  return outcome.kind === "bad" || outcome.kind === "rejected";
}

/** Property 7's batches: up to 10 valid messages (users repeat, since there are at most three), every send succeeding. */
function validBatchArb(state: StoredState): fc.Arbitrary<RecordPlan[]> {
  return fc.array(messageArb(state.users.length, fc.constant(false)), { minLength: 1, maxLength: MAX_BATCH });
}

/**
 * The second run's line for each record: `already-notified` with the matching count for a user the first run emailed,
 * and the first run's own skip line for every other user. A first run of valid messages whose sends succeed has only
 * `sent` and `skipped` outcomes.
 */
function repeatedRunLines(state: StoredState, firstRun: Model): LogEntry[] {
  const emailed: Set<number> = new Set<number>(sentOutcomes(firstRun).map((outcome: SentOutcome) => outcome.user));
  return firstRun.outcomes.map((outcome: Outcome): LogEntry => {
    if (outcome.kind !== "sent" && outcome.kind !== "skipped") {
      throw new Error(`a valid batch with succeeding sends has no ${outcome.kind} outcome`);
    }
    const userId: string = userAt(state, outcome.user).userId;
    // A `sent` outcome's user is in `emailed`, so only skips reach the second branch.
    const attributes: { userId: string; reason: SkipReason; slotCount: number } =
      outcome.kind === "sent" || emailed.has(outcome.user)
        ? { userId, reason: "already-notified", slotCount: matchingAt(state, outcome.user).length }
        : { userId, reason: outcome.reason, slotCount: outcome.slotCount };
    return { level: "info", message: "notification skipped", attributes };
  });
}

// ---------------------------------------------------------------------------------------------------------------

describe("Feature: 06-matching-and-notification, Property 6: A notifier batch emails each user at most once, with exactly their matching slots", () => {
  it("R6.1–R6.8, R6.11, R7.1 processes records in order, emails exactly the users with a new matching set, and reports exactly what failed", async () => {
    // Each branch must come up, or the property says less than it seems.
    const reasons: Map<SkipReason, number> = new Map<SkipReason, number>();
    let sent: number = 0;
    let rejected: number = 0;
    let badBodies: number = 0;
    let repeatSkips: number = 0;
    let fullFailures: number = 0;
    let mixedBatches: number = 0;
    await fc.assert(
      fc.asyncProperty(
        storedStateArb.chain((state: StoredState) =>
          batchArb(state).map((records: RecordPlan[]) => ({ state, records })),
        ),
        async ({ state, records }: { state: StoredState; records: RecordPlan[] }) => {
          const model: Model = modelOf(state, records);
          const h: Harness = harnessFor(state, model.failingSends);

          const result: string[] | typeof FULL_FAILURE = await runBatch(h, eventFor(state, records));
          // Copied before the checks below call latestFor, which journals too.
          const journal: string[] = [...h.journal];

          // R6.8, R6.1: exactly the records with a bad body or a rejected send, in batch order.
          const failed: string[] = [];
          model.outcomes.forEach((outcome: Outcome, index: number) => {
            if (isFailure(outcome)) failed.push(messageIdOf(index));
          });
          if (failed.length === records.length) {
            expect(result).toBe(FULL_FAILURE);
            fullFailures += 1;
          } else {
            expect(result).toEqual(failed);
            if (failed.length > 0) mixedBatches += 1;
          }

          // R6.1–R6.3, R6.5–R6.8, R6.11: every port call of every run, runs one after another in batch order.
          expect(withSortedReads(journal)).toEqual(expectedJournal(state, records, model));

          // R7.1: at most one accepted send per user, and R6.4: each email lists exactly the user's matching slots.
          const recipients: string[] = h.sender.sent.map((email: OutgoingEmail) => email.to);
          expect(new Set(recipients).size).toBe(recipients.length);
          const sends: SentOutcome[] = sentOutcomes(model);
          const composer: EmailComposer = new EmailComposer(PREFERENCES_CATALOGUE, "https://dev.courtping.net");
          expect(h.sender.sent).toEqual(
            sends.map((outcome: SentOutcome): OutgoingEmail => {
              const slots: CourtSlot[] = matchingAt(state, outcome.user).map((id: string): CourtSlot => {
                const slot: CourtSlot | undefined = h.slotsById.get(id);
                if (slot === undefined) throw new Error(`no stored slot ${id}`);
                return slot;
              });
              return composer.compose(h.preferences[outcome.user] as Preferences, slots);
            }),
          );
          // Independent of the composer: the text links every matching stored slot and no other.
          h.sender.sent.forEach((email: OutgoingEmail, i: number) => {
            const outcome: SentOutcome | undefined = sends[i];
            const matching: readonly string[] = outcome === undefined ? [] : matchingAt(state, outcome.user);
            for (const spec of state.slots) {
              expect(email.text.includes(urlOf(spec))).toBe(matching.includes(idOf(spec)));
            }
          });

          // R6.7, R6.8: the stored latest is the sent set, sorted, or the seeded one when nothing went out.
          for (const [i, user] of state.users.entries()) {
            const sentTo: SentOutcome | undefined = sends.find((outcome: SentOutcome) => outcome.user === i);
            const stored: Notification | null = await h.notifications.latestFor(UserId.of(user.userId));
            if (sentTo === undefined) {
              expect(stored).toBe(h.seededLatest[i] ?? null);
            } else {
              expect(stored?.slotIds.map((id: SlotId) => id.toString())).toEqual(
                [...matchingAt(state, i)].sort(codeUnitOrder),
              );
              expect(stored?.sentAt.toISOString()).toBe(state.now.toISOString());
              expect(stored?.deliveryStatus).toBe("sent");
              expect(stored?.messageId).toBe(sentTo.messageId);
            }
          }

          // One line per record with exactly its attributes; toStrictEqual also fails on an Error in place of the
          // plain { name, message }. No line holds an email address, including the rejection's own `recipient`.
          expect(h.logger.entries).toStrictEqual(expectedLines(state, model));
          expect(JSON.stringify(h.logger.entries)).not.toContain("@");

          for (const outcome of model.outcomes) {
            if (outcome.kind === "skipped") reasons.set(outcome.reason, (reasons.get(outcome.reason) ?? 0) + 1);
            if (outcome.kind === "sent") sent += 1;
            if (outcome.kind === "rejected") rejected += 1;
            if (outcome.kind === "bad") badBodies += 1;
          }
          repeatSkips += model.repeatSkips;
        },
      ),
      { numRuns: RUNS },
    );
    for (const reason of ["no-preferences", "inactive", "no-matching-slots", "already-notified"] as const) {
      // Keyed by the reason, so a failure names the branch that never came up.
      expect({ [reason]: (reasons.get(reason) ?? 0) > 0 }).toEqual({ [reason]: true });
    }
    expect(sent).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
    expect(badBodies).toBeGreaterThan(0);
    expect(repeatSkips).toBeGreaterThan(0);
    expect(fullFailures).toBeGreaterThan(0);
    expect(mixedBatches).toBeGreaterThan(0);
  });

  // Feature: 06-matching-and-notification, Property 7: Processing the same messages again sends nothing new
  // **Validates: Requirements 6.10**
  //
  // The same event through the same harness twice: same clock, same stored preferences and slots, and the first
  // run's notifications left in place. Property 6 checks the first run against modelOf; this one takes the first
  // run's per-record outcomes from modelOf and checks only what the second run adds.
  it("R6.10 a repeated batch of valid messages sends no email, records no notification and reports no failure", async () => {
    // The second run's two kinds of skip must both come up: one the first run's email caused, and one carried over.
    const carried: Map<SkipReason, number> = new Map<SkipReason, number>();
    let emailedRepeats: number = 0;
    await fc.assert(
      fc.asyncProperty(
        storedStateArb.chain((state: StoredState) =>
          validBatchArb(state).map((records: RecordPlan[]) => ({ state, records })),
        ),
        async ({ state, records }: { state: StoredState; records: RecordPlan[] }) => {
          const firstRun: Model = modelOf(state, records);
          const h: Harness = harnessFor(state);
          const event: SQSEvent = eventFor(state, records);

          expect(await runBatch(h, event)).toEqual([]);
          const sentBefore: number = h.sender.sent.length;
          const journalBefore: number = h.journal.length;
          const linesBefore: number = h.logger.entries.length;
          const latestBefore: (Notification | null)[] = [];
          for (const user of state.users) {
            latestBefore.push(await h.notifications.latestFor(UserId.of(user.userId)));
          }
          // The latestFor reads above journal too; the second run's entries start after them.
          const secondRunStart: number = h.journal.length;
          expect(secondRunStart).toBe(journalBefore + state.users.length);

          // R6.10: no failure reported.
          expect(await runBatch(h, event)).toEqual([]);
          const secondRun: string[] = h.journal.slice(secondRunStart);

          // No send call at all (not merely none accepted), and no AP-08 write.
          expect(h.sender.sent.length).toBe(sentBefore);
          expect(secondRun.filter((entry: string) => entry.startsWith("send ") || entry.startsWith("record "))).toEqual(
            [],
          );
          for (const [i, user] of state.users.entries()) {
            expect(await h.notifications.latestFor(UserId.of(user.userId))).toBe(latestBefore[i] ?? null);
          }

          // Every record of the second run logs `notification skipped`, with exactly these attributes.
          expect(h.logger.entries.slice(linesBefore)).toStrictEqual(repeatedRunLines(state, firstRun));

          const emailed: Set<number> = new Set<number>(sentOutcomes(firstRun).map((outcome: SentOutcome) => outcome.user));
          for (const outcome of firstRun.outcomes) {
            if (outcome.kind === "sent" || outcome.kind === "skipped") {
              if (emailed.has(outcome.user)) emailedRepeats += 1;
              else if (outcome.kind === "skipped") carried.set(outcome.reason, (carried.get(outcome.reason) ?? 0) + 1);
            }
          }
        },
      ),
      { numRuns: RUNS },
    );
    expect(emailedRepeats).toBeGreaterThan(0);
    for (const reason of ["no-preferences", "inactive", "no-matching-slots", "already-notified"] as const) {
      expect({ [reason]: (carried.get(reason) ?? 0) > 0 }).toEqual({ [reason]: true });
    }
  });
});
