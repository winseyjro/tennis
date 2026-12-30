import { type OutgoingEmail, PermanentEmailRejection } from "../../../../src/application/ports/EmailSender";
import type { Page, PageRequest } from "../../../../src/application/ports/Page";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { DAILY_EMAIL_CAP, NotifyUser, type NotifyUserResult } from "../../../../src/application/use-cases/NotifyUser";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { Notification } from "../../../../src/domain/notifications/Notification";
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
import { testCourt } from "../courts";

const ALEX: UserId = UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d");
const SAM: UserId = UserId.of("5f6e7d8c-9b0a-4c1d-8e2f-3a4b5c6d7e8f");
const EMAIL: string = "alex@example.com";

// 00:30 London (BST) on Sunday 2026-10-25, a clock-change day: the London date is the 25th although the UTC date is
// the 24th, so a use case that took the date from toISOString would read the wrong week.
const NOW: Date = new Date("2026-10-24T23:30:00.000Z");
const WEEK_FROM_NOW: readonly string[] = [
  "2026-10-25",
  "2026-10-26",
  "2026-10-27",
  "2026-10-28",
  "2026-10-29",
  "2026-10-30",
  "2026-10-31",
];

// court-c is in the catalogue but not in Alex's preferences, so its slots show the court filter.
const CATALOGUE: CourtCatalogue = new CourtCatalogue([testCourt("court-a"), testCourt("court-b"), testCourt("court-c")]);

// Sunday 10:00–11:59 and Wednesday 18:00–20:59 starts on court-a and court-b. Built with restore, because NotifyUser
// reads stored preferences and never applies the catalogue or caps (D6).
function preferencesFor(
  userId: UserId,
  overrides: { active?: boolean; courts?: readonly string[]; email?: string } = {},
): Preferences {
  return Preferences.restore({
    userId,
    email: overrides.email ?? (userId.equals(ALEX) ? EMAIL : "sam@example.com"),
    name: "Alex",
    courts: (overrides.courts ?? ["court-a", "court-b"]).map((id: string) => CourtId.of(id)),
    windows: [
      DayTimeWindow.of({ day: 0, hourStart: 10, hourEnd: 12 }),
      DayTimeWindow.of({ day: 3, hourStart: 18, hourEnd: 21 }),
    ],
    active: overrides.active ?? true,
  });
}

function slotId(court: string, date: string, startTime: string): SlotId {
  return SlotId.of(CourtId.of(court), LondonDate.parse(date), startTime);
}

function slot(court: string, date: string, startTime: string, isOpen: boolean = true): CourtSlot {
  return CourtSlot.create({
    id: slotId(court, date, startTime),
    isOpen,
    spaces: 1,
    costPence: 1285,
    bookingUrl: `https://bookings.example.com/${court}/${date}`,
  });
}

// The open slots in the London week that Alex wants (expected matching set M), as plain literal IDs.
const WANTED_IDS: readonly string[] = [
  "court-a#2026-10-25#10:00",
  "court-a#2026-10-28#20:00",
  // 11:30 counts as hour 11, inside Sunday 10–12 (D4).
  "court-b#2026-10-25#11:30",
];
const WANTED: readonly CourtSlot[] = [
  slot("court-a", "2026-10-25", "10:00"),
  slot("court-a", "2026-10-28", "20:00"),
  slot("court-b", "2026-10-25", "11:30"),
];
// Stored slots NotifyUser must leave out of M, each for one reason.
const UNWANTED: readonly CourtSlot[] = [
  slot("court-a", "2026-10-25", "11:00", false), // closed (AP-06 reads open slots only)
  slot("court-a", "2026-10-25", "12:00"), // hourEnd is exclusive (D3)
  slot("court-a", "2026-10-26", "10:00"), // Monday: no window that day
  slot("court-c", "2026-10-25", "10:00"), // court not in the preferences
  slot("court-a", "2026-11-01", "10:00"), // a wanted Sunday, but the 8th London date
  slot("court-a", "2026-10-18", "10:00"), // a wanted Sunday, but before today
];

function notification(userId: UserId, sentAt: string, ids: readonly string[]): Notification {
  return Notification.create({
    userId,
    sentAt: new Date(sentAt),
    slotIds: ids.map((id: string) => SlotId.parse(id)),
    deliveryStatus: "sent",
    messageId: "earlier-message",
  });
}

interface HarnessOptions {
  /** Pass the journal a supplied repository writes to, so its calls are ordered with the other fakes'. */
  readonly journal?: string[];
  readonly preferences?: readonly Preferences[];
  readonly slots?: readonly CourtSlot[];
  readonly notifications?: readonly Notification[];
  readonly now?: Date;
  readonly preferencesRepository?: InMemoryPreferencesRepository;
  readonly slotRepository?: InMemorySlotRepository;
  readonly notificationRepository?: InMemoryNotificationRepository;
  /** The dev recipient guard's lower-case addresses (S13 D14); omitted, null: no guard. */
  readonly allowedRecipients?: ReadonlySet<string> | null;
}

interface Harness {
  /** Shared by every fake, so call order across ports is visible (R18.7 send before record). */
  readonly journal: string[];
  readonly slots: InMemorySlotRepository;
  readonly notifications: InMemoryNotificationRepository;
  readonly sender: RecordingEmailSender;
  readonly useCase: NotifyUser;
}

function harness(options: HarnessOptions = {}): Harness {
  const journal: string[] = options.journal ?? [];
  const preferences: InMemoryPreferencesRepository =
    options.preferencesRepository ??
    new InMemoryPreferencesRepository({ journal, initial: options.preferences ?? [preferencesFor(ALEX)] });
  const slots: InMemorySlotRepository =
    options.slotRepository ?? new InMemorySlotRepository({ journal, initial: options.slots ?? [...WANTED, ...UNWANTED] });
  const notifications: InMemoryNotificationRepository =
    options.notificationRepository ??
    new InMemoryNotificationRepository({ journal, initial: options.notifications ?? [] });
  const sender: RecordingEmailSender = new RecordingEmailSender({ journal });
  // The real composer: NotifyUser must send exactly what it composes (R18.7), and it is pure.
  const composer: EmailComposer = new EmailComposer(CATALOGUE, "https://dev.courtping.net");
  const useCase: NotifyUser = new NotifyUser(
    preferences,
    slots,
    notifications,
    sender,
    composer,
    new FixedClock(options.now ?? NOW),
    { allowedRecipients: options.allowedRecipients ?? null },
  );
  return { journal, slots, notifications, sender, useCase };
}

function entriesStartingWith(journal: readonly string[], prefix: string): string[] {
  return journal.filter((entry: string) => entry.startsWith(prefix));
}

/** The AP-06 reads, sorted: they run in parallel (D17), so their order isn't part of the contract. */
function openReads(journal: readonly string[]): string[] {
  return entriesStartingWith(journal, "list-open ").sort();
}

function expectedOpenReads(courts: readonly string[], dates: readonly string[]): string[] {
  return courts.flatMap((court: string) => dates.map((date: string) => `list-open ${court} ${date}`)).sort();
}

/** Nothing was sent (no send call at all) and nothing was recorded. */
function expectNoSendOrRecord(h: Harness): void {
  expect(h.sender.sent).toEqual([]);
  expect(entriesStartingWith(h.journal, "send ")).toEqual([]);
  expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
}

function idStrings(ids: readonly SlotId[]): string[] {
  return ids.map((id: SlotId) => id.toString());
}

describe("R18.1 / AP-05 NotifyUser skips a user with no stored preferences", () => {
  it("returns skipped no-preferences after one read, and reads no slot, sends nothing and records nothing", async () => {
    const h: Harness = harness({ preferences: [preferencesFor(SAM)] });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "no-preferences", slotCount: 0 });
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSendOrRecord(h);
  });
});

describe("R18.2 / AP-05 NotifyUser skips a user whose preferences are inactive", () => {
  it("returns skipped inactive and reads no slot, even though open slots match the paused windows", async () => {
    const h: Harness = harness({ preferences: [preferencesFor(ALEX).pause()] });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "inactive", slotCount: 0 });
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSendOrRecord(h);
  });
});

describe("R18.3 / AP-06 NotifyUser reads open slots for every court × the 7 London dates from clock.now()", () => {
  it("reads each of the preferences' courts for each date of the week, once, and uses no other slot pattern", async () => {
    const h: Harness = harness();

    await h.useCase.execute(ALEX);

    expect(openReads(h.journal)).toEqual(expectedOpenReads(["court-a", "court-b"], WEEK_FROM_NOW));
    // AP-06 only: no AP-01 read, no write and no close from the notifier.
    expect(entriesStartingWith(h.journal, "list ")).toEqual([]);
    expect(entriesStartingWith(h.journal, "save ")).toEqual([]);
    expect(entriesStartingWith(h.journal, "close ")).toEqual([]);
  });

  interface ClockCase {
    readonly title: string;
    readonly now: string;
    readonly dates: readonly string[];
  }
  const clockCases: readonly ClockCase[] = [
    {
      title: "00:30 London (BST) on the autumn change Sunday 2026-10-25, 23:30 UTC the day before",
      now: "2026-10-24T23:30:00.000Z",
      dates: WEEK_FROM_NOW,
    },
    {
      // London is on GMT until 01:00 UTC on the 29th, so 23:30 UTC on the 28th is still Saturday the 28th in London.
      title: "23:30 London (GMT) on Saturday 2026-03-28, 23:30 UTC the day before the spring change",
      now: "2026-03-28T23:30:00.000Z",
      dates: ["2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02", "2026-04-03"],
    },
    {
      title: "00:30 London (GMT) on the spring change Sunday 2027-03-28",
      now: "2027-03-28T00:30:00.000Z",
      dates: ["2027-03-28", "2027-03-29", "2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02", "2027-04-03"],
    },
    {
      title: "00:30 London (BST) on the autumn change Sunday 2027-10-31, 23:30 UTC the day before",
      now: "2027-10-30T23:30:00.000Z",
      dates: ["2027-10-31", "2027-11-01", "2027-11-02", "2027-11-03", "2027-11-04", "2027-11-05", "2027-11-06"],
    },
  ];

  it.each(clockCases)("starts the week on the London date at $title", async (c: ClockCase) => {
    const h: Harness = harness({ now: new Date(c.now), slots: [] });

    await h.useCase.execute(ALEX);

    expect(openReads(h.journal)).toEqual(expectedOpenReads(["court-a", "court-b"], c.dates));
  });

  it("reads a stored court the catalogue no longer has, since restore keeps it and the slots may still exist (D6)", async () => {
    const h: Harness = harness({ preferences: [preferencesFor(ALEX, { courts: ["court-a", "removed-court"] })] });

    await h.useCase.execute(ALEX);

    expect(openReads(h.journal)).toEqual(expectedOpenReads(["court-a", "removed-court"], WEEK_FROM_NOW));
  });
});

describe("R18.4 NotifyUser matches exactly the open slots the preferences want", () => {
  it("sends the wanted open slots only: not closed, outside a window, on another court or outside the week", async () => {
    const h: Harness = harness();

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result.outcome).toBe("sent");
    expect(result.slotCount).toBe(3);
    const recorded: Notification | null = await h.notifications.latestFor(ALEX);
    expect(idStrings(recorded?.slotIds ?? [])).toEqual(WANTED_IDS);
  });
});

describe("R18.5 NotifyUser skips when no open slot matches", () => {
  it("returns skipped no-matching-slots with only unwanted or closed slots stored, and sends and records nothing", async () => {
    const h: Harness = harness({ slots: UNWANTED });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "no-matching-slots", slotCount: 0 });
    expectNoSendOrRecord(h);
  });

  it("returns skipped no-matching-slots with no slots stored at all", async () => {
    const h: Harness = harness({ slots: [] });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "no-matching-slots", slotCount: 0 });
    expectNoSendOrRecord(h);
  });
});

describe("R18.6 / AP-07 NotifyUser skips when the latest notification covers the same slots", () => {
  it("returns skipped already-notified when the latest lists the matching set in another order", async () => {
    const h: Harness = harness({
      notifications: [notification(ALEX, "2026-10-24T20:00:00.000Z", [...WANTED_IDS].reverse())],
    });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    // slotCount is the matching set's size, so the handler can log what would have been sent.
    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "already-notified", slotCount: 3 });
    expect(entriesStartingWith(h.journal, "latestFor ")).toEqual([`latestFor ${ALEX.value}`]);
    expectNoSendOrRecord(h);
  });

  it("compares with the latest only: an older notification with a different set doesn't cause a send", async () => {
    const h: Harness = harness({
      notifications: [
        notification(ALEX, "2026-10-23T08:00:00.000Z", ["court-a#2026-10-25#10:00"]),
        notification(ALEX, "2026-10-24T20:00:00.000Z", WANTED_IDS),
      ],
    });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result.outcome).toBe("skipped");
    expectNoSendOrRecord(h);
  });

  interface ChangedCase {
    readonly title: string;
    readonly notifications: readonly Notification[];
  }
  const changedCases: readonly ChangedCase[] = [
    {
      title: "the latest lists one slot fewer than the matching set",
      notifications: [notification(ALEX, "2026-10-24T20:00:00.000Z", WANTED_IDS.slice(0, 2))],
    },
    {
      title: "the latest lists a slot that is no longer open",
      notifications: [
        notification(ALEX, "2026-10-24T20:00:00.000Z", [...WANTED_IDS, "court-b#2026-10-28#18:00"]),
      ],
    },
    {
      title: "an older notification matches but the latest doesn't",
      notifications: [
        notification(ALEX, "2026-10-23T08:00:00.000Z", WANTED_IDS),
        notification(ALEX, "2026-10-24T20:00:00.000Z", ["court-a#2026-10-25#10:00"]),
      ],
    },
    {
      title: "only another user has been notified of the same set",
      notifications: [notification(SAM, "2026-10-24T20:00:00.000Z", WANTED_IDS)],
    },
  ];

  it.each(changedCases)("sends when $title", async (c: ChangedCase) => {
    const h: Harness = harness({ notifications: c.notifications });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result.outcome).toBe("sent");
    expect(h.sender.sent).toHaveLength(1);
  });
});

describe("R18.7 / AP-08 NotifyUser sends the composed email, then records it", () => {
  it("sends exactly the email EmailComposer composes for the preferences and the matching slots", async () => {
    const h: Harness = harness();

    await h.useCase.execute(ALEX);

    // The composer sorts and groups the slots itself, so the expected email doesn't depend on the read order.
    const expected: OutgoingEmail = new EmailComposer(CATALOGUE, "https://dev.courtping.net").compose(preferencesFor(ALEX), WANTED);
    expect(h.sender.sent).toEqual([expected]);
    expect(h.sender.sent[0]?.to).toBe(EMAIL);
  });

  it("calls the ports in order: preferences, open slots, latest, send, then record last", async () => {
    const h: Harness = harness();

    await h.useCase.execute(ALEX);

    const { journal } = h;
    const sendAt: number = journal.indexOf(`send ${EMAIL}`);
    const recordAt: number = journal.indexOf(`record ${ALEX.value} ${NOW.toISOString()}`);
    const latestAt: number = journal.indexOf(`latestFor ${ALEX.value}`);
    expect(journal[0]).toBe(`get preferences ${ALEX.value}`);
    expect(latestAt).toBeGreaterThan(0);
    expect(sendAt).toBeGreaterThan(latestAt);
    // Send before record: a failed send must leave no history, so the retry sends again (DATA_MODEL.md AP-08).
    expect(recordAt).toBeGreaterThan(sendAt);
    expect(recordAt).toBe(journal.length - 1);
    // Every slot read finishes being issued before anything is sent.
    const lastRead: number = Math.max(
      ...journal.map((entry: string, i: number) => (entry.startsWith("list-open ") ? i : -1)),
    );
    expect(lastRead).toBeGreaterThan(0);
    expect(lastRead).toBeLessThan(sendAt);
    expect(entriesStartingWith(journal, "send ")).toHaveLength(1);
    expect(entriesStartingWith(journal, "record ")).toHaveLength(1);
  });

  it("records a Notification with the sorted matching IDs, sentAt = clock.now(), status sent and the message ID", async () => {
    const h: Harness = harness();

    await h.useCase.execute(ALEX);

    const recorded: Notification | null = await h.notifications.latestFor(ALEX);
    expect(recorded).not.toBeNull();
    expect(recorded?.userId.value).toBe(ALEX.value);
    expect(idStrings(recorded?.slotIds ?? [])).toEqual(WANTED_IDS);
    expect(recorded?.slotCount).toBe(3);
    expect(recorded?.sentAt.toISOString()).toBe("2026-10-24T23:30:00.000Z");
    expect(recorded?.deliveryStatus).toBe("sent");
    expect(recorded?.messageId).toBe("msg-1");
  });
});

describe("R18.8 NotifyUser reports a record that returned false", () => {
  it("returns sent with recorded false when the user already has a notification at clock.now()", async () => {
    // A different set at the same instant: the send happens, then attribute_not_exists(sentAt) refuses the record.
    const earlier: Notification = notification(ALEX, NOW.toISOString(), ["court-a#2026-10-25#10:00"]);
    const h: Harness = harness({ notifications: [earlier] });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({
      userId: ALEX.value,
      outcome: "sent",
      slotCount: 3,
      messageId: "msg-1",
      recorded: false,
    });
    expect(h.sender.sent).toHaveLength(1);
    // The stored notification is the earlier one, unchanged (rule 4).
    await expect(h.notifications.latestFor(ALEX)).resolves.toBe(earlier);
  });
});

describe("R18.9 NotifyUser rejects with any port's error", () => {
  it("propagates a send failure as the same object and records nothing", async () => {
    const failure: Error = new Error("SES rejected the email");
    const h: Harness = harness();
    h.sender.failNext(failure);

    await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);

    expect(entriesStartingWith(h.journal, "send ")).toHaveLength(1);
    expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
    await expect(h.notifications.latestFor(ALEX)).resolves.toBeNull();
  });

  it("propagates a record failure after a successful send as the same object (a retry may repeat the email)", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    class FailingRecord extends InMemoryNotificationRepository {
      override record(): Promise<boolean> {
        return Promise.reject(failure);
      }
    }
    const h: Harness = harness({ notificationRepository: new FailingRecord() });

    await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);

    expect(h.sender.sent).toHaveLength(1);
  });

  it("propagates a preferences read failure as the same object, before any slot read", async () => {
    const failure: Error = new Error("UserPreferences unavailable");
    class FailingGet extends InMemoryPreferencesRepository {
      override get(): Promise<Preferences | null> {
        return Promise.reject(failure);
      }
    }
    const h: Harness = harness({ preferencesRepository: new FailingGet() });

    await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);

    expect(openReads(h.journal)).toEqual([]);
    expectNoSendOrRecord(h);
  });

  it("propagates an open-slot read failure on one court-day as the same object, and sends nothing", async () => {
    const failure: Error = new Error("CourtAvailability unavailable");
    class FailingOneDay extends InMemorySlotRepository {
      override listOpenForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
        if (courtId.value === "court-b" && date.toString() === "2026-10-28") {
          return Promise.reject(failure);
        }
        return super.listOpenForCourtDay(courtId, date);
      }
    }
    const h: Harness = harness({ slotRepository: new FailingOneDay({ initial: [...WANTED, ...UNWANTED] }) });

    await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);

    expectNoSendOrRecord(h);
  });

  it("propagates a latest-notification read failure as the same object, and sends nothing", async () => {
    const failure: Error = new Error("NotificationHistory unavailable");
    class FailingLatest extends InMemoryNotificationRepository {
      override latestFor(): Promise<Notification | null> {
        return Promise.reject(failure);
      }
    }
    const h: Harness = harness({ notificationRepository: new FailingLatest() });

    await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);

    expectNoSendOrRecord(h);
  });
});

// What SesEmailSender throws for MessageRejected: the redacted "<name>: <message>" (S06 D18).
const REJECTION_MESSAGE: string =
  "MessageRejected: Email address is not verified. The following identities failed the check in region EU-WEST-2: " +
  "<address>";

function failedNotification(userId: UserId, sentAt: string, ids: readonly string[]): Notification {
  return Notification.create({
    userId,
    sentAt: new Date(sentAt),
    slotIds: ids.map((id: string) => SlotId.parse(id)),
    deliveryStatus: "failed",
    messageId: undefined,
  });
}

describe("S13 R4.3 NotifyUser records a permanent rejection as a failed notification", () => {
  it("records failed with no message ID, sentAt clock.now() and the matched slot IDs, and returns failed", async () => {
    const h: Harness = harness();
    h.sender.failNext(new PermanentEmailRejection(REJECTION_MESSAGE));

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({
      userId: ALEX.value,
      outcome: "failed",
      reason: "rejected",
      slotCount: 3,
      error: REJECTION_MESSAGE,
      recorded: true,
    });
    // One send attempt, then one record, last. Checked before latestFor below, which journals too.
    expect(entriesStartingWith(h.journal, "send ")).toEqual([`send ${EMAIL}`]);
    expect(entriesStartingWith(h.journal, "record ")).toEqual([`record ${ALEX.value} ${NOW.toISOString()}`]);
    expect(h.journal[h.journal.length - 1]).toBe(`record ${ALEX.value} ${NOW.toISOString()}`);
    expect(h.sender.sent).toEqual([]);
    const stored: Notification | null = await h.notifications.latestFor(ALEX);
    expect(stored?.deliveryStatus).toBe("failed");
    expect(stored?.messageId).toBeUndefined();
    expect(stored?.sentAt.toISOString()).toBe(NOW.toISOString());
    expect(idStrings(stored?.slotIds ?? [])).toEqual(WANTED_IDS);
  });

  it("returns failed with recorded false when the user already has a notification at clock.now()", async () => {
    const earlier: Notification = notification(ALEX, NOW.toISOString(), ["court-a#2026-10-25#10:00"]);
    const h: Harness = harness({ notifications: [earlier] });
    h.sender.failNext(new PermanentEmailRejection(REJECTION_MESSAGE));

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({
      userId: ALEX.value,
      outcome: "failed",
      reason: "rejected",
      slotCount: 3,
      error: REJECTION_MESSAGE,
      recorded: false,
    });
    await expect(h.notifications.latestFor(ALEX)).resolves.toBe(earlier);
  });
});

describe("S13 R4.5 NotifyUser records nothing for any other send error and rethrows it", () => {
  // Only the port's PermanentEmailRejection class is permanent: an unclassified SDK error named MessageRejected, an
  // EmailSendError and a thrown non-Error all keep the SQS retry.
  function namedError(name: string, message: string): Error {
    const error: Error = new Error(message);
    error.name = name;
    return error;
  }

  it.each([
    ["an EmailSendError", (): unknown => namedError("EmailSendError", "ThrottlingException: Maximum sending rate exceeded")],
    ["an SDK error named MessageRejected", (): unknown => namedError("MessageRejected", "Email address is not verified")],
    ["a value that isn't an Error", (): unknown => "SES unavailable"],
  ])("%s", async (_label: string, makeFailure: () => unknown) => {
    const failure: unknown = makeFailure();
    const h: Harness = harness();
    h.sender.failNext(failure);

    await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);

    expect(entriesStartingWith(h.journal, "send ")).toHaveLength(1);
    expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
    await expect(h.notifications.latestFor(ALEX)).resolves.toBeNull();
  });
});

describe("S13 R4.6 NotifyUser treats a latest failed notification like a sent one for AP-07", () => {
  it("skips already-notified and sends nothing when the latest failed notification covers the same set", async () => {
    const h: Harness = harness({
      notifications: [failedNotification(ALEX, "2026-10-24T20:00:00.000Z", [...WANTED_IDS].reverse())],
    });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "already-notified", slotCount: 3 });
    expectNoSendOrRecord(h);
  });

  it("sends when the latest failed notification covers a different set", async () => {
    const h: Harness = harness({
      notifications: [failedNotification(ALEX, "2026-10-24T20:00:00.000Z", WANTED_IDS.slice(0, 2))],
    });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result.outcome).toBe("sent");
    expect(h.sender.sent).toHaveLength(1);
  });
});

describe("S13 R4.7 NotifyUser rethrows when recording the failed notification fails", () => {
  it("rejects with the record's error as the same object, after one send attempt", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    class FailingRecord extends InMemoryNotificationRepository {
      override record(): Promise<boolean> {
        return Promise.reject(failure);
      }
    }
    const h: Harness = harness({ notificationRepository: new FailingRecord() });
    h.sender.failNext(new PermanentEmailRejection(REJECTION_MESSAGE));

    await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);

    expect(entriesStartingWith(h.journal, "send ")).toHaveLength(1);
    expect(h.sender.sent).toEqual([]);
  });
});

// The daily cap (S13 D13): at most DAILY_EMAIL_CAP (20) sent alerts in the 24 hours before clock.now(), read with
// AP-11 (limit DAILY_EMAIL_CAP).
const CAP: number = DAILY_EMAIL_CAP;
const HOUR_MS: number = 60 * 60 * 1000;
const DAY_MS: number = 24 * HOUR_MS;
// Never the matching set, so AP-07 lets every cap case through to the cap check.
const OTHER_SET: readonly string[] = ["court-a#2026-10-25#10:00"];

/** Alex's notifications of OTHER_SET, each `ageMs` before NOW; the one at index `failedAt` is failed, the rest sent. */
function historyAt(ages: readonly number[], failedAt: number | null = null): Notification[] {
  return ages.map((ageMs: number, i: number) => {
    const sentAt: string = new Date(NOW.getTime() - ageMs).toISOString();
    return i === failedAt ? failedNotification(ALEX, sentAt, OTHER_SET) : notification(ALEX, sentAt, OTHER_SET);
  });
}

/** 1 hour, 2 hours, ... `count` hours before NOW; under 24 hours while count is at most 23. */
function hourly(count: number): number[] {
  return Array.from({ length: count }, (_: unknown, i: number) => (i + 1) * HOUR_MS);
}

/** Records each AP-11 page request, so a test can check the limit as well as whether the read happened. */
class PageRecordingNotifications extends InMemoryNotificationRepository {
  readonly pages: PageRequest[] = [];

  override listFor(userId: UserId, page: PageRequest): Promise<Page<Notification>> {
    this.pages.push(page);
    return super.listFor(userId, page);
  }
}

describe(`S13 R5.1 NotifyUser skips daily-cap when the ${CAP} newest notifications are all sent inside 24 hours`, () => {
  it("caps at 20 alert emails a day (Q9)", () => {
    expect(DAILY_EMAIL_CAP).toBe(20);
  });

  it.each([
    [`${CAP} sent, 1 to ${CAP} hours ago`, historyAt(hourly(CAP))],
    // The window's oldest edge, 1 ms inside, and an older notification outside the newest CAP, which doesn't matter.
    [
      `${CAP} sent, the ${CAP}th newest 1 ms inside 24 hours, and an older one`,
      historyAt([...hourly(CAP - 1), DAY_MS - 1, 2 * DAY_MS]),
    ],
  ])("%s: records nothing and sends nothing", async (_label: string, notifications: Notification[]) => {
    const h: Harness = harness({ notifications });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    // slotCount is the matching set's size, as for already-notified, so the handler logs what was held back.
    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "daily-cap", slotCount: 3 });
    expectNoSendOrRecord(h);
  });
});

describe(`S13 R5.2 NotifyUser doesn't skip for the cap when fewer than ${CAP} of the newest are sent inside 24 hours`, () => {
  it.each([
    // Recent_Window is the 24 hours before now, so a notification exactly 24 hours old is outside it.
    [`the ${CAP}th newest is exactly 24 hours old`, historyAt([...hourly(CAP - 1), DAY_MS])],
    [`one of the ${CAP} newest is failed`, historyAt(hourly(CAP), 4)],
    [`the user has only ${CAP - 1} notifications`, historyAt(hourly(CAP - 1))],
  ])("sends when %s", async (_label: string, notifications: Notification[]) => {
    const h: Harness = harness({ notifications });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "sent", slotCount: 3, messageId: "msg-1", recorded: true });
    expect(h.sender.sent).toHaveLength(1);
  });
});

describe("S13 R5.3 NotifyUser reads AP-11 only after the AP-07 dedupe check passes", () => {
  it(`makes no AP-11 call when it skips already-notified, even with ${CAP} sent notifications inside 24 hours`, async () => {
    const journal: string[] = [];
    const notifications = new PageRecordingNotifications({
      journal,
      initial: [notification(ALEX, new Date(NOW.getTime() - 1).toISOString(), WANTED_IDS), ...historyAt(hourly(CAP - 1))],
    });
    const h: Harness = harness({ journal, notificationRepository: notifications });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "already-notified", slotCount: 3 });
    expect(notifications.pages).toEqual([]);
    expect(entriesStartingWith(h.journal, "listFor ")).toEqual([]);
  });

  it(`makes no AP-11 call when it skips no-matching-slots, even with ${CAP} sent notifications inside 24 hours`, async () => {
    const journal: string[] = [];
    const notifications = new PageRecordingNotifications({ journal, initial: historyAt(hourly(CAP)) });
    const h: Harness = harness({ journal, slots: UNWANTED, notificationRepository: notifications });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "no-matching-slots", slotCount: 0 });
    expect(notifications.pages).toEqual([]);
    expect(entriesStartingWith(h.journal, "listFor ")).toEqual([]);
  });

  it(`reads AP-11 once, with limit ${CAP} and no cursor, after AP-07 and before the send`, async () => {
    const journal: string[] = [];
    const notifications = new PageRecordingNotifications({ journal, initial: historyAt(hourly(3)) });
    const h: Harness = harness({ journal, notificationRepository: notifications });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result.outcome).toBe("sent");
    expect(notifications.pages).toEqual([{ limit: DAILY_EMAIL_CAP }]);
    expect(notifications.pages[0]?.cursor).toBeUndefined();
    const listAt: number = h.journal.indexOf(`listFor ${ALEX.value}`);
    expect(entriesStartingWith(h.journal, "listFor ")).toEqual([`listFor ${ALEX.value}`]);
    expect(listAt).toBeGreaterThan(h.journal.indexOf(`latestFor ${ALEX.value}`));
    expect(listAt).toBeLessThan(h.journal.indexOf(`send ${EMAIL}`));
  });
});

// The dev recipient guard (S13 D14): the limits' set holds lower-case addresses, as NotifierEnv parses them.
describe("S13 R6.4 NotifyUser skips recipient-not-allowed when the guard doesn't list the preferences' email", () => {
  // Near misses of Alex's address, so only an exact (case-insensitive) match lets the email through.
  const UNLISTED: ReadonlySet<string> = new Set(["sam@example.com", "alex@example.org", "xalex@example.com"]);

  it("returns skipped after the one preferences read: no slot read, no AP-07 or AP-11 read, nothing sent or recorded", async () => {
    const h: Harness = harness({ allowedRecipients: UNLISTED });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "recipient-not-allowed", slotCount: 0 });
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSendOrRecord(h);
  });

  it("compares the stored email in lower case, so a listed address stored in another case is emailed", async () => {
    const h: Harness = harness({
      preferences: [preferencesFor(ALEX, { email: "Alex@Example.COM" })],
      allowedRecipients: new Set([EMAIL]),
    });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "sent", slotCount: 3, messageId: "msg-1", recorded: true });
    expect(h.sender.sent).toHaveLength(1);
  });

  it("skips a stored email in another case whose lower case isn't listed", async () => {
    const h: Harness = harness({
      preferences: [preferencesFor(ALEX, { email: "Alex@Example.COM" })],
      allowedRecipients: UNLISTED,
    });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason: "recipient-not-allowed", slotCount: 0 });
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSendOrRecord(h);
  });

  it("sends as before when the email is listed among others", async () => {
    const h: Harness = harness({ allowedRecipients: new Set([...UNLISTED, EMAIL]) });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "sent", slotCount: 3, messageId: "msg-1", recorded: true });
    expect(h.sender.sent[0]?.to).toBe(EMAIL);
  });

  // The guard comes after AP-05, so the AP-05 skips keep their own reasons for an unlisted user.
  it.each([
    ["no-preferences", [preferencesFor(SAM)]],
    ["inactive", [preferencesFor(ALEX).pause()]],
  ] as const)("still skips %s first for an unlisted user", async (reason: string, preferences: readonly Preferences[]) => {
    const h: Harness = harness({ preferences, allowedRecipients: UNLISTED });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "skipped", reason, slotCount: 0 });
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
  });
});

describe("S13 R6.5 NotifyUser applies no recipient guard when the allow-list is null", () => {
  it("emails any address, as before S13", async () => {
    const stranger: string = "stranger@elsewhere.example";
    const h: Harness = harness({
      preferences: [preferencesFor(ALEX, { email: stranger })],
      allowedRecipients: null,
    });

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "sent", slotCount: 3, messageId: "msg-1", recorded: true });
    expect(h.sender.sent[0]?.to).toBe(stranger);
  });
});

describe("R18.10 NotifyUser's sent result", () => {
  it("holds the user ID, the matching slot count, the message ID and recorded true", async () => {
    const h: Harness = harness();

    const result: NotifyUserResult = await h.useCase.execute(ALEX);

    expect(result).toEqual({ userId: ALEX.value, outcome: "sent", slotCount: 3, messageId: "msg-1", recorded: true });
  });
});
