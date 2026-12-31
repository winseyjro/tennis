import { type OutgoingEmail, PermanentEmailRejection } from "../../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { SendWelcomeEmail, type SendWelcomeResult } from "../../../../src/application/use-cases/SendWelcomeEmail";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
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
const EMAIL: string = "alex@example.com";

// 11:30 London (BST) on Monday 2026-06-15. The UTC time is 10:30, so a use case that compared start times with the
// UTC time of day would keep the 11:00 slot and fail.
const NOW: Date = new Date("2026-06-15T10:30:00.000Z");
const TODAY: string = "2026-06-15";
const TOMORROW: string = "2026-06-16";

const CATALOGUE: CourtCatalogue = new CourtCatalogue([testCourt("court-a"), testCourt("court-b")]);

/** Every day, every start hour, so only the started-slot rule decides what the welcome lists. */
function preferencesFor(overrides: { active?: boolean; email?: string } = {}): Preferences {
  return Preferences.restore({
    userId: ALEX,
    email: overrides.email ?? EMAIL,
    name: "Alex",
    courts: [CourtId.of("court-a")],
    windows: [0, 1, 2, 3, 4, 5, 6].map((day: number) => DayTimeWindow.of({ day, hourStart: 0, hourEnd: 24 })),
    active: overrides.active ?? true,
  });
}

function slot(date: string, startTime: string): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of("court-a"), LondonDate.parse(date), startTime),
    isOpen: true,
    spaces: 1,
    costPence: 1285,
    bookingUrl: `https://bookings.example.com/${date}/${startTime.replace(":", "")}`,
  });
}

// Dropped: started earlier today, at the current minute, and at 00:00.
const STARTED: readonly CourtSlot[] = [slot(TODAY, "00:00"), slot(TODAY, "11:00"), slot(TODAY, "11:29"), slot(TODAY, "11:30")];
// Kept: later this minute's hour, later today, and tomorrow before the current time of day.
const KEPT: readonly CourtSlot[] = [slot(TODAY, "11:31"), slot(TODAY, "18:00"), slot(TOMORROW, "09:00")];

function notification(sentAt: string): Notification {
  return Notification.create({
    userId: ALEX,
    sentAt: new Date(sentAt),
    slotIds: [SlotId.parse("court-a#2026-06-14#10:00")],
    deliveryStatus: "sent",
    messageId: "earlier-message",
  });
}

/** A notification repository whose record always fails, as DynamoDB does when it is down. */
class FailingRecordRepository extends InMemoryNotificationRepository {
  override record(): Promise<boolean> {
    return Promise.reject(new Error("dynamo down"));
  }
}

interface HarnessOptions {
  readonly preferences?: readonly Preferences[];
  readonly slots?: readonly CourtSlot[];
  readonly notifications?: readonly Notification[];
  readonly allowedRecipients?: ReadonlySet<string> | null;
  readonly failRecord?: boolean;
}

interface Harness {
  readonly journal: string[];
  readonly notifications: InMemoryNotificationRepository;
  readonly sender: RecordingEmailSender;
  readonly composer: EmailComposer;
  readonly useCase: SendWelcomeEmail;
}

function harness(options: HarnessOptions = {}): Harness {
  const journal: string[] = [];
  const preferences: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({
    journal,
    initial: options.preferences ?? [preferencesFor()],
  });
  const slots: InMemorySlotRepository = new InMemorySlotRepository({
    journal,
    initial: options.slots ?? [...STARTED, ...KEPT],
  });
  const notificationOptions = { journal, initial: options.notifications ?? [] };
  const notifications: InMemoryNotificationRepository =
    options.failRecord === true
      ? new FailingRecordRepository(notificationOptions)
      : new InMemoryNotificationRepository(notificationOptions);
  const sender: RecordingEmailSender = new RecordingEmailSender({ journal });
  const composer: EmailComposer = new EmailComposer(CATALOGUE, "https://dev.courtping.net");
  const useCase: SendWelcomeEmail = new SendWelcomeEmail(
    preferences,
    slots,
    notifications,
    sender,
    composer,
    new FixedClock(NOW),
    { allowedRecipients: options.allowedRecipients ?? null },
  );
  return { journal, notifications, sender, composer, useCase };
}

function entriesStartingWith(journal: readonly string[], prefix: string): string[] {
  return journal.filter((entry: string) => entry.startsWith(prefix));
}

function expectNoSlotReadOrSend(h: Harness): void {
  expect(entriesStartingWith(h.journal, "list-open ")).toEqual([]);
  expect(h.sender.sent).toEqual([]);
  expect(entriesStartingWith(h.journal, "send ")).toEqual([]);
  expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
}

function skipped(reason: string): SendWelcomeResult {
  return { userId: ALEX.value, outcome: "skipped", reason } as SendWelcomeResult;
}

describe("S14 R4.1 a user with no preferences is skipped", () => {
  it("skips no-preferences after the AP-05 read alone", async () => {
    const h: Harness = harness({ preferences: [] });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("no-preferences"));
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSlotReadOrSend(h);
  });
});

describe("S14 R4.2 a user with alerts paused is skipped", () => {
  it("skips inactive after the AP-05 read alone", async () => {
    const h: Harness = harness({ preferences: [preferencesFor().pause()] });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("inactive"));
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSlotReadOrSend(h);
  });
});

describe("S14 R4.3 the allow-list guard", () => {
  it("skips recipient-not-allowed when the address isn't in the set, before AP-07 and the slot reads", async () => {
    const h: Harness = harness({ allowedRecipients: new Set<string>(["someone@example.com"]) });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("recipient-not-allowed"));
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSlotReadOrSend(h);
  });

  it("compares the stored address in lower case", async () => {
    const h: Harness = harness({
      preferences: [preferencesFor({ email: "Alex@Example.COM" })],
      allowedRecipients: new Set<string>(["alex@example.com"]),
    });
    const result: SendWelcomeResult = await h.useCase.execute(ALEX);
    expect(result.outcome).toBe("sent");
  });

  it("sends to an address in the set, and to anyone when the guard is null", async () => {
    const listed: Harness = harness({ allowedRecipients: new Set<string>([EMAIL]) });
    expect((await listed.useCase.execute(ALEX)).outcome).toBe("sent");
    const open: Harness = harness({ allowedRecipients: null });
    expect((await open.useCase.execute(ALEX)).outcome).toBe("sent");
  });
});

describe("S14 R4.4 a user who has been emailed before is skipped", () => {
  it("skips already-emailed after AP-05 and AP-07, reads no slot and sends nothing", async () => {
    const h: Harness = harness({ notifications: [notification("2026-06-14T09:00:00.000Z")] });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("already-emailed"));
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`, `latestFor ${ALEX.value}`]);
    expectNoSlotReadOrSend(h);
  });

  it("counts a failed notification too, since AP-07 returns it like any other", async () => {
    const failed: Notification = Notification.create({
      userId: ALEX,
      sentAt: new Date("2026-06-14T09:00:00.000Z"),
      slotIds: [SlotId.parse("court-a#2026-06-14#10:00")],
      deliveryStatus: "failed",
      messageId: undefined,
    });
    const h: Harness = harness({ notifications: [failed] });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("already-emailed"));
  });
});

describe("S14 R4.5 the checks run in order and a skip reads no slot and sends nothing", () => {
  const earlier: Notification = notification("2026-06-14T09:00:00.000Z");
  const notListed: ReadonlySet<string> = new Set<string>(["someone@example.com"]);

  it("reports no-preferences before anything else", async () => {
    const h: Harness = harness({ preferences: [], notifications: [earlier], allowedRecipients: notListed });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("no-preferences"));
  });

  it("reports inactive before recipient-not-allowed and already-emailed", async () => {
    const h: Harness = harness({
      preferences: [preferencesFor().pause()],
      notifications: [earlier],
      allowedRecipients: notListed,
    });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("inactive"));
  });

  it("reports recipient-not-allowed before already-emailed", async () => {
    const h: Harness = harness({ notifications: [earlier], allowedRecipients: notListed });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("recipient-not-allowed"));
    expect(entriesStartingWith(h.journal, "latestFor ")).toEqual([]);
  });
});

describe("S14 R4.6 the welcome never reads the notification list", () => {
  it.each([
    ["a send", {}],
    ["a skip for an earlier email", { notifications: [notification("2026-06-14T09:00:00.000Z")] }],
    ["a send with no slots", { slots: [] }],
  ] as const)("makes no listFor call on %s", async (_title: string, options: HarnessOptions) => {
    const h: Harness = harness(options);
    await h.useCase.execute(ALEX);
    expect(entriesStartingWith(h.journal, "listFor ")).toEqual([]);
  });
});

describe("S14 R5.1 the welcome lists only slots that haven't started", () => {
  it("drops slots at the current London minute and earlier today, and keeps later today and tomorrow", async () => {
    const h: Harness = harness();
    const result: SendWelcomeResult = await h.useCase.execute(ALEX);
    expect(result).toMatchObject({ outcome: "sent", slotCount: KEPT.length });
    // The email lists exactly the kept slots, and none of the started ones.
    expect(h.sender.sent[0]).toEqual(h.composer.composeWelcome(preferencesFor(), KEPT));
    const text: string = h.sender.sent[0]?.text ?? "";
    for (const started of STARTED) {
      expect(text).not.toContain(started.bookingUrl);
    }
    for (const kept of KEPT) {
      expect(text).toContain(kept.bookingUrl);
    }
  });

  it("sends the no-courts form when every matching slot has started", async () => {
    const h: Harness = harness({ slots: STARTED });
    const result: SendWelcomeResult = await h.useCase.execute(ALEX);
    expect(result).toMatchObject({ outcome: "sent", slotCount: 0 });
  });
});

describe("S14 R8.1 / R8.2 a welcome with slots is sent, then recorded", () => {
  it("sends the composed welcome, then records a sent notification with the kept slot IDs", async () => {
    const h: Harness = harness();
    const result: SendWelcomeResult = await h.useCase.execute(ALEX);
    expect(result).toEqual({
      userId: ALEX.value,
      outcome: "sent",
      slotCount: KEPT.length,
      messageId: "msg-1",
      recorded: true,
    });
    const email: OutgoingEmail | undefined = h.sender.sent[0];
    expect(email?.to).toBe(EMAIL);
    expect(email).toEqual(h.composer.composeWelcome(preferencesFor(), KEPT));
    // Send before record: a failed send leaves no history, so the retry sends again.
    const sendAt: number = h.journal.findIndex((entry: string) => entry.startsWith("send "));
    const recordAt: number = h.journal.findIndex((entry: string) => entry.startsWith("record "));
    expect(sendAt).toBeGreaterThanOrEqual(0);
    expect(recordAt).toBeGreaterThan(sendAt);
    const stored: Notification | null = await h.notifications.latestFor(ALEX);
    expect(stored?.deliveryStatus).toBe("sent");
    expect(stored?.messageId).toBe("msg-1");
    expect(stored?.sentAt).toEqual(NOW);
    expect(stored?.slotIds.map((id: SlotId) => id.toString()).sort()).toEqual(
      KEPT.map((s: CourtSlot) => s.id.toString()).sort(),
    );
  });
});

describe("S14 R8.3 a welcome with no slots is sent and not recorded", () => {
  it("sends the no-courts form, records nothing and returns slotCount 0 and recorded false", async () => {
    const h: Harness = harness({ slots: [] });
    const result: SendWelcomeResult = await h.useCase.execute(ALEX);
    expect(result).toEqual({
      userId: ALEX.value,
      outcome: "sent",
      slotCount: 0,
      messageId: "msg-1",
      recorded: false,
    });
    expect(h.sender.sent[0]).toEqual(h.composer.composeWelcome(preferencesFor(), []));
    expect(h.sender.sent[0]?.subject).toBe("🎾 Welcome to CourtPing");
    expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
  });
});

describe("S14 R8.4 a permanent rejection", () => {
  it("records a failed notification with no message ID when there are slots, and returns failed", async () => {
    const h: Harness = harness();
    h.sender.failNext(new PermanentEmailRejection("address rejected"));
    const result: SendWelcomeResult = await h.useCase.execute(ALEX);
    expect(result).toEqual({
      userId: ALEX.value,
      outcome: "failed",
      reason: "rejected",
      slotCount: KEPT.length,
      error: "address rejected",
      recorded: true,
    });
    const stored: Notification | null = await h.notifications.latestFor(ALEX);
    expect(stored?.deliveryStatus).toBe("failed");
    expect(stored?.messageId).toBeUndefined();
    expect(stored?.slotIds.map((id: SlotId) => id.toString()).sort()).toEqual(
      KEPT.map((s: CourtSlot) => s.id.toString()).sort(),
    );
  });

  it("records nothing when there are no slots, and returns failed with slotCount 0 and recorded false", async () => {
    const h: Harness = harness({ slots: [] });
    h.sender.failNext(new PermanentEmailRejection("address rejected"));
    const result: SendWelcomeResult = await h.useCase.execute(ALEX);
    expect(result).toEqual({
      userId: ALEX.value,
      outcome: "failed",
      reason: "rejected",
      slotCount: 0,
      error: "address rejected",
      recorded: false,
    });
    expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
  });
});

describe("S14 R8.5 any other send error is rethrown", () => {
  it("rethrows the error and records nothing, with and without slots", async () => {
    for (const slots of [undefined, []] as const) {
      const h: Harness = harness(slots === undefined ? {} : { slots });
      const failure: Error = new Error("SES throttled");
      h.sender.failNext(failure);
      await expect(h.useCase.execute(ALEX)).rejects.toBe(failure);
      expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
    }
  });

  it("doesn't treat an error that is merely named like a rejection as permanent", async () => {
    const h: Harness = harness();
    const lookalike: Error = Object.assign(new Error("not ours"), { name: "PermanentEmailRejection" });
    h.sender.failNext(lookalike);
    await expect(h.useCase.execute(ALEX)).rejects.toBe(lookalike);
    expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
  });
});

describe("S14 R8.6 a record error is rethrown", () => {
  it("rethrows when recording a sent welcome fails", async () => {
    const h: Harness = harness({ failRecord: true });
    await expect(h.useCase.execute(ALEX)).rejects.toThrow("dynamo down");
    expect(h.sender.sent).toHaveLength(1);
  });

  it("rethrows when recording a failed welcome fails", async () => {
    const h: Harness = harness({ failRecord: true });
    h.sender.failNext(new PermanentEmailRejection("address rejected"));
    await expect(h.useCase.execute(ALEX)).rejects.toThrow("dynamo down");
  });
});
