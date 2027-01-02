import { type OutgoingEmail, PermanentEmailRejection } from "../../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { SendSavedEmail, type SendSavedResult } from "../../../../src/application/use-cases/SendSavedEmail";
import { Notification } from "../../../../src/domain/notifications/Notification";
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
// 11:30 London (BST) on Monday 2026-06-15; the UTC time is 10:30, so a UTC comparison would keep the 11:00 slot.
const NOW: Date = new Date("2026-06-15T10:30:00.000Z");
const TODAY: string = "2026-06-15";
const TOMORROW: string = "2026-06-16";
const CATALOGUE: CourtCatalogue = new CourtCatalogue([testCourt("court-a"), testCourt("court-b")]);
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
const STARTED: readonly CourtSlot[] = [slot(TODAY, "00:00"), slot(TODAY, "11:00"), slot(TODAY, "11:29"), slot(TODAY, "11:30")];
const KEPT: readonly CourtSlot[] = [slot(TODAY, "11:31"), slot(TODAY, "18:00"), slot(TOMORROW, "09:00")];
interface HarnessOptions {
  readonly preferences?: readonly Preferences[];
  readonly slots?: readonly CourtSlot[];
  readonly allowedRecipients?: ReadonlySet<string> | null;
  readonly failRecord?: boolean;
}
/** A notification repository whose record always fails, as DynamoDB does when it is down. */
class FailingRecordRepository extends InMemoryNotificationRepository {
  override record(): Promise<boolean> {
    return Promise.reject(new Error("dynamo down"));
  }
}
interface Harness {
  readonly journal: string[];
  readonly notifications: InMemoryNotificationRepository;
  readonly sender: RecordingEmailSender;
  readonly composer: EmailComposer;
  readonly useCase: SendSavedEmail;
}
function harness(options: HarnessOptions = {}): Harness {
  const journal: string[] = [];
  const sender: RecordingEmailSender = new RecordingEmailSender({ journal });
  const composer: EmailComposer = new EmailComposer(CATALOGUE, "https://dev.courtping.net");
  const notifications: InMemoryNotificationRepository = options.failRecord === true
    ? new FailingRecordRepository({ journal })
    : new InMemoryNotificationRepository({ journal });
  const useCase: SendSavedEmail = new SendSavedEmail(
    new InMemoryPreferencesRepository({ journal, initial: options.preferences ?? [preferencesFor()] }),
    new InMemorySlotRepository({ journal, initial: options.slots ?? [...STARTED, ...KEPT] }),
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
}
function skipped(reason: string): SendSavedResult {
  return { userId: ALEX.value, outcome: "skipped", reason } as SendSavedResult;
}
describe("S19 R3.2 a user with no preferences is skipped", () => {
  it("skips no-preferences after the AP-05 read alone", async () => {
    const h: Harness = harness({ preferences: [] });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("no-preferences"));
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSlotReadOrSend(h);
  });
});
describe("S19 R3.2 a user with alerts paused is skipped", () => {
  it("skips inactive after the AP-05 read alone", async () => {
    const h: Harness = harness({ preferences: [preferencesFor().pause()] });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("inactive"));
    expect(h.journal).toEqual([`get preferences ${ALEX.value}`]);
    expectNoSlotReadOrSend(h);
  });
});
describe("S19 R3.2 the allow-list guard", () => {
  it("skips recipient-not-allowed when the address isn't in the set, before any slot read", async () => {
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
    expect((await h.useCase.execute(ALEX)).outcome).toBe("sent");
  });
  it("sends to an address in the set, and to anyone when the guard is null", async () => {
    expect((await harness({ allowedRecipients: new Set<string>([EMAIL]) }).useCase.execute(ALEX)).outcome).toBe("sent");
    expect((await harness({ allowedRecipients: null }).useCase.execute(ALEX)).outcome).toBe("sent");
  });
});
describe("S19 R3.2 the checks run in order", () => {
  const notListed: ReadonlySet<string> = new Set<string>(["someone@example.com"]);
  it("reports no-preferences before recipient-not-allowed", async () => {
    const h: Harness = harness({ preferences: [], allowedRecipients: notListed });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("no-preferences"));
  });
  it("reports inactive before recipient-not-allowed", async () => {
    const h: Harness = harness({ preferences: [preferencesFor().pause()], allowedRecipients: notListed });
    expect(await h.useCase.execute(ALEX)).toEqual(skipped("inactive"));
  });
});
describe("S19 R3.3 the saved email lists the wanted open slots that haven't started", () => {
  it("drops started slots, keeps the rest, and sends the composed saved email to the user's address", async () => {
    const h: Harness = harness();
    const result: SendSavedResult = await h.useCase.execute(ALEX);
    expect(result).toEqual({ userId: ALEX.value, outcome: "sent", slotCount: KEPT.length, messageId: "msg-1", recorded: true });
    const email: OutgoingEmail | undefined = h.sender.sent[0];
    expect(email?.to).toBe(EMAIL);
    expect(email).toEqual(h.composer.composeSaved(preferencesFor(), KEPT));
    for (const started of STARTED) {
      expect(email?.text).not.toContain(started.bookingUrl);
    }
    for (const kept of KEPT) {
      expect(email?.text).toContain(kept.bookingUrl);
    }
  });
  it("sends the no-courts form when nothing matches", async () => {
    const h: Harness = harness({ slots: [] });
    const result: SendSavedResult = await h.useCase.execute(ALEX);
    expect(result).toEqual({ userId: ALEX.value, outcome: "sent", slotCount: 0, messageId: "msg-1", recorded: false });
    expect(h.sender.sent[0]).toEqual(h.composer.composeSaved(preferencesFor(), []));
    expect(h.sender.sent[0]?.subject).toBe("🎾 Alerts saved");
  });
  it("sends the no-courts form when every matching slot has started", async () => {
    const h: Harness = harness({ slots: STARTED });
    expect(await h.useCase.execute(ALEX)).toMatchObject({ outcome: "sent", slotCount: 0 });
  });
  it("reads the user's current preferences at send time (D9)", async () => {
    const h: Harness = harness({ preferences: [preferencesFor({ email: "new-address@example.com" })] });
    await h.useCase.execute(ALEX);
    expect(h.sender.sent[0]?.to).toBe("new-address@example.com");
  });
});
describe("S19 R3.4 / Q3 the saved email never reads NotificationHistory", () => {
  it.each([
    ["a send with courts", {}],
    ["a send with no courts", { slots: [] }],
    ["a skip", { preferences: [] }],
  ] as const)("makes no latestFor or listFor call on %s", async (_title: string, options: HarnessOptions) => {
    const h: Harness = harness(options);
    await h.useCase.execute(ALEX);
    expect(entriesStartingWith(h.journal, "latestFor ")).toEqual([]);
    expect(entriesStartingWith(h.journal, "listFor ")).toEqual([]);
  });
  it("sends even when the user already has notifications, with no already-emailed check", async () => {
    const h: Harness = harness();
    await h.notifications.record(
      Notification.create({
        userId: ALEX,
        sentAt: new Date("2026-06-14T09:00:00.000Z"),
        slotIds: [SlotId.parse("court-a#2026-06-14#10:00")],
        deliveryStatus: "sent",
        messageId: "earlier-message",
      }),
    );
    expect((await h.useCase.execute(ALEX)).outcome).toBe("sent");
  });
});
describe("S19 R4.4 / S19 task 14 a saved email with slots is recorded, after the send", () => {
  it("records one sent Notification listing the kept slots with the send's sentAt, and returns recorded true", async () => {
    const h: Harness = harness();
    const result: SendSavedResult = await h.useCase.execute(ALEX);
    expect(result).toMatchObject({ outcome: "sent", slotCount: KEPT.length, recorded: true });
    const sendAt: number = h.journal.findIndex((entry: string) => entry.startsWith("send "));
    const recordAt: number = h.journal.findIndex((entry: string) => entry.startsWith("record "));
    expect(sendAt).toBeGreaterThanOrEqual(0);
    expect(recordAt).toBeGreaterThan(sendAt);
    expect(entriesStartingWith(h.journal, "record ")).toHaveLength(1);
    const stored: Notification | null = await h.notifications.latestFor(ALEX);
    expect(stored?.deliveryStatus).toBe("sent");
    expect(stored?.messageId).toBe("msg-1");
    expect(stored?.sentAt).toEqual(NOW);
    expect(stored?.slotIds.map((id: SlotId) => id.toString()).sort()).toEqual(
      KEPT.map((s: CourtSlot) => s.id.toString()).sort(),
    );
  });
  it("records nothing for the no-courts form, and returns recorded false", async () => {
    const h: Harness = harness({ slots: [] });
    expect(await h.useCase.execute(ALEX)).toMatchObject({ outcome: "sent", slotCount: 0, recorded: false });
    expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
  });
  it("returns recorded false when the repository reports the item already existed", async () => {
    const h: Harness = harness();
    await h.useCase.execute(ALEX);
    // The same clock instant gives the same key, so the second record is refused.
    expect(await h.useCase.execute(ALEX)).toMatchObject({ outcome: "sent", recorded: false });
  });
  it("rethrows a record error so SQS retries", async () => {
    const h: Harness = harness({ failRecord: true });
    await expect(h.useCase.execute(ALEX)).rejects.toThrow("dynamo down");
  });
  it("skips record for a skip outcome", async () => {
    const h: Harness = harness({ preferences: [preferencesFor().pause()] });
    await h.useCase.execute(ALEX);
    expect(entriesStartingWith(h.journal, "record ")).toEqual([]);
  });
});
describe("S19 R3.5 a permanent rejection", () => {
  it("returns failed and records a failed Notification with no message ID when there are slots", async () => {
    const h: Harness = harness();
    h.sender.failNext(new PermanentEmailRejection("address rejected"));
    expect(await h.useCase.execute(ALEX)).toEqual({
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
  it("returns failed with slotCount 0 and records nothing when there were no courts", async () => {
    const h: Harness = harness({ slots: [] });
    h.sender.failNext(new PermanentEmailRejection("address rejected"));
    expect(await h.useCase.execute(ALEX)).toEqual({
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
describe("S19 R3.5 any other send error is rethrown so SQS retries", () => {
  it("rethrows the same error, with and without courts", async () => {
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
  });
});
