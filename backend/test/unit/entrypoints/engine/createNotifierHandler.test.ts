import { FullBatchFailureError } from "@aws-lambda-powertools/batch";
import type { SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { type OutgoingEmail, PermanentEmailRejection } from "../../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { NotifyUser, type NotifyUserResult } from "../../../../src/application/use-cases/NotifyUser";
import type { SendWelcomeResult, WelcomeSkipReason } from "../../../../src/application/use-cases/SendWelcomeEmail";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import type { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import type { SlotId } from "../../../../src/domain/slots/SlotId";
import { createNotifierHandler, type NotifierHandler } from "../../../../src/entrypoints/engine/createNotifierHandler";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemoryNotificationRepository } from "../../../fakes/InMemoryNotificationRepository";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { InMemorySlotRepository } from "../../../fakes/InMemorySlotRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { RecordingEmailSender } from "../../../fakes/RecordingEmailSender";
import { buildSlot, slotId } from "../../domain/slots/buildSlot";
import { lambdaContext, loadEventFixture } from "../handlerFixtures";
import type { SendWelcomeEmail } from "../../../../src/application/use-cases/SendWelcomeEmail";
import type { SendSavedEmail, SavedSkipReason, SendSavedResult } from "../../../../src/application/use-cases/SendSavedEmail";
// Not used by the S06 and S14 cases, which send no saved message (S19).
const NO_SAVED: Pick<SendSavedEmail, "execute"> = {
  execute: () => Promise.reject(new Error("unexpected saved message")),
};
// Not used by the S06 cases, which send no welcome message (S14 D5).
const NO_WELCOME: Pick<SendWelcomeEmail, "execute"> = {
  execute: () => Promise.reject(new Error("unexpected welcome message")),
};

// The user-notification message as SQS delivers it to the notifier's event source, sent by the stream handler.
const FIXTURE: SQSEvent = loadEventFixture("sqs-user-notification") as SQSEvent;
const FIXTURE_RECORD: SQSRecord = onlyRecord(FIXTURE);

function onlyRecord(event: SQSEvent): SQSRecord {
  const [record] = event.Records;
  if (record === undefined || event.Records.length !== 1) {
    throw new Error("sqs-user-notification.json must hold one record");
  }
  return record;
}

const CONTEXT_NAME: string = "TennisDev-App-Notifier";

// The fixture's user, and a second user for batches that mix outcomes.
const ALEX: string = "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23";
const SAM: string = "4a7b9c2d-6e1f-4b3a-8c5d-7e9f0a1b2c3d";
const EMAILS: Readonly<Record<string, string>> = { [ALEX]: "alex@example.com", [SAM]: "sam@example.com" };

// 10:00 London on Sunday 2026-12-27 (GMT), so the notification week starts that day.
const NOW: Date = new Date("2026-12-27T10:00:00.000Z");

// highbury-tennis, Sunday 2026-12-27 10:00, open: inside the preferences' Sunday 10–12 window.
const OPEN_SLOT: CourtSlot = buildSlot();
const OPEN_SLOT_ID: string = "highbury-tennis#2026-12-27#10:00";

/** Sunday 10:00–11:59 starts on highbury-tennis, stored form (NotifyUser reads restored preferences). */
function preferencesFor(userId: string, active: boolean = true): Preferences {
  return Preferences.restore({
    userId: UserId.of(userId),
    email: EMAILS[userId] ?? "someone@example.com",
    name: "Alex",
    courts: [CourtId.of("highbury-tennis")],
    windows: [DayTimeWindow.of({ day: 0, hourStart: 10, hourEnd: 12 })],
    active,
  });
}

function notification(userId: string, sentAt: Date, ids: readonly SlotId[]): Notification {
  return Notification.create({
    userId: UserId.of(userId),
    sentAt,
    slotIds: ids,
    deliveryStatus: "sent",
    messageId: "earlier-message",
  });
}

interface HarnessOptions {
  readonly preferences?: readonly Preferences[];
  readonly slots?: readonly CourtSlot[];
  readonly notifications?: readonly Notification[];
  readonly sender?: (journal: string[]) => RecordingEmailSender;
}

interface Harness {
  /** Shared by every fake, so the order of calls across ports and records is visible. */
  readonly journal: string[];
  readonly notifications: InMemoryNotificationRepository;
  readonly sender: RecordingEmailSender;
  readonly logger: RecordingLogSink;
  readonly handler: NotifierHandler;
}

// The real NotifyUser on the in-memory fakes, so each case checks what reaches the ports, not a stand-in's calls.
function harness(options: HarnessOptions = {}): Harness {
  const journal: string[] = [];
  const notifications: InMemoryNotificationRepository = new InMemoryNotificationRepository({
    journal,
    initial: options.notifications ?? [],
  });
  const sender: RecordingEmailSender = options.sender?.(journal) ?? new RecordingEmailSender({ journal });
  const logger: RecordingLogSink = new RecordingLogSink();
  const notifyUser: NotifyUser = new NotifyUser(
    new InMemoryPreferencesRepository({ journal, initial: options.preferences ?? [preferencesFor(ALEX)] }),
    new InMemorySlotRepository({ journal, initial: options.slots ?? [OPEN_SLOT] }),
    notifications,
    sender,
    new EmailComposer(new CourtCatalogue(COURTS), "https://dev.courtping.net"),
    new FixedClock(NOW),
    { allowedRecipients: null },
  );
  return { journal, notifications, sender, logger, handler: createNotifierHandler({ notifyUser, sendWelcomeEmail: NO_WELCOME, sendSavedEmail: NO_SAVED, logger }) };
}

/** A record like the fixture's, with its own message ID and body, so a batch can mix messages. */
function sqsRecord(messageId: string, body: string): SQSRecord {
  return { ...FIXTURE_RECORD, messageId, body };
}

function bodyFor(userId: string): string {
  return JSON.stringify({ userId });
}

function sqsEvent(...records: SQSRecord[]): SQSEvent {
  return { Records: records };
}

function failedIds(response: SQSBatchResponse): string[] {
  return response.batchItemFailures.map((failure) => failure.itemIdentifier);
}

/** AP-05 reads, in call order: the first port call of every NotifyUser run, so one per use-case call. */
function preferenceReads(journal: readonly string[]): string[] {
  return journal.filter((entry: string) => entry.startsWith("get preferences "));
}

function recordCalls(journal: readonly string[]): string[] {
  return journal.filter((entry: string) => entry.startsWith("record "));
}

function recipients(sender: RecordingEmailSender): string[] {
  return sender.sent.map((email: OutgoingEmail) => email.to);
}

function messages(logger: RecordingLogSink): string[] {
  return logger.entries.map((entry: LogEntry) => entry.message);
}

function onlyLine(logger: RecordingLogSink, message: string): LogEntry {
  const lines: LogEntry[] = logger.withMessage(message);
  expect(lines).toHaveLength(1);
  const [line] = lines;
  if (line === undefined) throw new Error(`no "${message}" line`);
  return line;
}

describe("R6.1/R6.7 createNotifierHandler emails a user with matching slots", () => {
  it("the fixture's body is the message the stream handler sends", () => {
    expect(JSON.parse(FIXTURE_RECORD.body)).toStrictEqual({ userId: ALEX });
  });

  it("sends one email to the fixture's user, records it, and logs `user notified` with userId, slotCount and sesMessageId", async () => {
    const h: Harness = harness();

    const response: SQSBatchResponse = await h.handler(FIXTURE, lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(recipients(h.sender)).toEqual([EMAILS[ALEX]]);
    const latest: Notification | null = await h.notifications.latestFor(UserId.of(ALEX));
    expect(latest?.slotIds.map((id: SlotId) => id.toString())).toEqual([OPEN_SLOT_ID]);
    expect(latest?.messageId).toBe("msg-1");
    // A sent email writes only this line, so the deploy evidence is one greppable message.
    expect(messages(h.logger)).toEqual(["user notified"]);
    const line: LogEntry = onlyLine(h.logger, "user notified");
    expect(line.level).toBe("info");
    expect(line.attributes).toStrictEqual({ userId: ALEX, slotCount: 1, sesMessageId: "msg-1" });
  });
});

describe("R6.2/R6.5/R6.6 each skip logs `notification skipped` with its reason, and sends nothing", () => {
  it.each([
    ["no-preferences", { preferences: [] }, 0],
    ["inactive", { preferences: [preferencesFor(ALEX, false)] }, 0],
    ["no-matching-slots", { slots: [] }, 0],
    // The latest email listed exactly the slots that match now (AP-07).
    [
      "already-notified",
      { notifications: [notification(ALEX, new Date("2026-12-27T09:00:00.000Z"), [OPEN_SLOT.id])] },
      1,
    ],
  ] as const)("%s", async (reason: string, options: HarnessOptions, slotCount: number) => {
    const h: Harness = harness(options);

    const response: SQSBatchResponse = await h.handler(FIXTURE, lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(h.sender.sent).toEqual([]);
    expect(recordCalls(h.journal)).toEqual([]);
    expect(messages(h.logger)).toEqual(["notification skipped"]);
    const line: LogEntry = onlyLine(h.logger, "notification skipped");
    expect(line.level).toBe("info");
    expect(line.attributes).toStrictEqual({ userId: ALEX, reason, slotCount });
  });
});

describe("R6.8 a rejected send fails its record, records nothing and logs `notification failed`", () => {
  // What SesEmailSender throws, with extra own properties as SDK errors carry: the Logger would copy every one of
  // them into the line (D17), so the handler must log only the name and the redacted message.
  function rejection(): Error {
    const error: Error = new Error(
      "MessageRejected: Email address is not verified. The following identities failed the check in region EU-WEST-2: <address>",
    );
    error.name = "EmailSendError";
    return Object.assign(error, { recipient: EMAILS[ALEX], $metadata: { httpStatusCode: 400 } });
  }

  it("reports only that record, emails the next user, and logs messageId, userId and a plain { name, message }", async () => {
    const h: Harness = harness({ preferences: [preferencesFor(ALEX), preferencesFor(SAM)] });
    h.sender.failNext(rejection());

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("m-1", bodyFor(ALEX)), sqsRecord("m-2", bodyFor(SAM))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(failedIds(response)).toEqual(["m-1"]);
    expect(await h.notifications.latestFor(UserId.of(ALEX))).toBeNull();
    expect(recordCalls(h.journal)).toEqual([`record ${SAM} ${NOW.toISOString()}`]);
    expect(recipients(h.sender)).toEqual([EMAILS[SAM]]);
    const line: LogEntry = onlyLine(h.logger, "notification failed");
    expect(line.level).toBe("error");
    // toStrictEqual also fails on an Error instance in place of the plain object.
    expect(line.attributes).toStrictEqual({
      messageId: "m-1",
      userId: ALEX,
      error: { name: "EmailSendError", message: rejection().message },
    });
    expect(JSON.stringify(h.logger.entries)).not.toContain(EMAILS[ALEX]);
  });

  it("a batch whose only record fails rejects with FullBatchFailureError", async () => {
    const h: Harness = harness();
    h.sender.failNext(rejection());

    await expect(h.handler(FIXTURE, lambdaContext(CONTEXT_NAME))).rejects.toThrow(FullBatchFailureError);
    expect(recordCalls(h.journal)).toEqual([]);
  });
});

describe("R6.9 a notification AP-08 doesn't store logs `notification not recorded`, and the record succeeds", () => {
  it("logs `user notified` then a warn line with userId and sesMessageId", async () => {
    // Stored at NOW for other slots: NotifyUser sends (the slots differ), then its record at NOW finds the key taken,
    // so the repository's record resolves false.
    const h: Harness = harness({
      notifications: [notification(ALEX, NOW, [slotId("11:00")])],
    });

    const response: SQSBatchResponse = await h.handler(FIXTURE, lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(recipients(h.sender)).toEqual([EMAILS[ALEX]]);
    expect(recordCalls(h.journal)).toEqual([`record ${ALEX} ${NOW.toISOString()}`]);
    expect(messages(h.logger)).toEqual(["user notified", "notification not recorded"]);
    const line: LogEntry = onlyLine(h.logger, "notification not recorded");
    expect(line.level).toBe("warn");
    expect(line.attributes).toStrictEqual({ userId: ALEX, sesMessageId: "msg-1" });
  });
});

describe("S13 R4.4 a permanent rejection logs `notification rejected` and the record succeeds", () => {
  // What SesEmailSender throws for MessageRejected, with the recipient as an own property as SDK metadata could be:
  // the line must carry only the result's redacted message (S06 D17, D18).
  const REJECTION_MESSAGE: string =
    "MessageRejected: Email address is not verified. The following identities failed the check in region EU-WEST-2: <address>";
  function permanentRejection(): Error {
    return Object.assign(new PermanentEmailRejection(REJECTION_MESSAGE), { recipient: EMAILS[ALEX] });
  }

  it("logs warn with userId, slotCount and error, reports no batch item failure, and goes on to the next user", async () => {
    const h: Harness = harness({ preferences: [preferencesFor(ALEX), preferencesFor(SAM)] });
    h.sender.failNext(permanentRejection());

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("m-1", bodyFor(ALEX)), sqsRecord("m-2", bodyFor(SAM))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(recipients(h.sender)).toEqual([EMAILS[SAM]]);
    const failed: Notification | null = await h.notifications.latestFor(UserId.of(ALEX));
    expect(failed?.deliveryStatus).toBe("failed");
    expect(failed?.messageId).toBeUndefined();
    expect(messages(h.logger)).toEqual(["notification rejected", "user notified"]);
    const line: LogEntry = onlyLine(h.logger, "notification rejected");
    expect(line.level).toBe("warn");
    expect(line.attributes).toStrictEqual({ userId: ALEX, slotCount: 1, error: REJECTION_MESSAGE });
    expect(JSON.stringify(h.logger.entries)).not.toContain(EMAILS[ALEX]);
  });

  it("a batch whose only record is rejected succeeds instead of throwing FullBatchFailureError", async () => {
    const h: Harness = harness();
    h.sender.failNext(permanentRejection());

    const response: SQSBatchResponse = await h.handler(FIXTURE, lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(recordCalls(h.journal)).toEqual([`record ${ALEX} ${NOW.toISOString()}`]);
  });

  it("also logs `notification not recorded` with the userId when AP-08 doesn't store the failed notification", async () => {
    // Stored at NOW for other slots: the send is attempted (the slots differ), then the record at NOW finds the key
    // taken, so the result's recorded is false.
    const h: Harness = harness({ notifications: [notification(ALEX, NOW, [slotId("11:00")])] });
    h.sender.failNext(permanentRejection());

    const response: SQSBatchResponse = await h.handler(FIXTURE, lambdaContext(CONTEXT_NAME));

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(messages(h.logger)).toEqual(["notification rejected", "notification not recorded"]);
    const line: LogEntry = onlyLine(h.logger, "notification not recorded");
    expect(line.level).toBe("warn");
    // A failed notification has no SES message ID to name.
    expect(line.attributes).toStrictEqual({ userId: ALEX });
  });
});

describe("R6.1 a body that isn't a user-notification message fails with no use-case call", () => {
  it.each([
    ["is not JSON", `userId=${ALEX}`],
    ["is an empty object", "{}"],
    ["has an extra key", '{"userId":"x","extra":1}'],
    ["holds an ID that isn't a lowercase UUID", '{"userId":"NOT-A-UUID"}'],
  ])("a body that %s", async (_label: string, body: string) => {
    const h: Harness = harness();

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("bad", body), sqsRecord("good", bodyFor(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(failedIds(response)).toEqual(["bad"]);
    // The good record's run is the only one: the bad body never reached NotifyUser.
    expect(preferenceReads(h.journal)).toEqual([`get preferences ${ALEX}`]);
    const line: LogEntry = onlyLine(h.logger, "notification failed");
    expect(line.level).toBe("error");
    expect(line.attributes["messageId"]).toBe("bad");
    expect(line.attributes["error"]).toStrictEqual({ name: "ValidationError", message: expect.any(String) });
    // The error names the problem, never the body (Notifier handler factory).
    const { message } = line.attributes["error"] as { message: string };
    expect(message).not.toContain(body);
  });
});

describe("R6.11 the records of one batch run one after another", () => {
  /** Holds the first send until the test releases it; later sends go straight through. */
  class HeldFirstSend extends RecordingEmailSender {
    readonly firstSendStarted: Promise<void>;
    private markStarted: () => void = () => undefined;
    private release: () => void = () => undefined;
    private held: boolean = false;

    constructor(journal: string[]) {
      super({ journal });
      this.firstSendStarted = new Promise<void>((resolve: () => void) => {
        this.markStarted = resolve;
      });
    }

    releaseFirst(): void {
      this.release();
    }

    override async send(email: OutgoingEmail): Promise<string> {
      if (!this.held) {
        this.held = true;
        const gate: Promise<void> = new Promise<void>((resolve: () => void) => {
          this.release = resolve;
        });
        this.markStarted();
        await gate;
      }
      return super.send(email);
    }
  }

  it("a held first send keeps the second record from starting", async () => {
    const h: Harness = harness({
      preferences: [preferencesFor(ALEX), preferencesFor(SAM)],
      sender: (journal: string[]) => new HeldFirstSend(journal),
    });
    if (!(h.sender instanceof HeldFirstSend)) throw new Error("harness did not use the held sender");
    const held: HeldFirstSend = h.sender;

    const pending: Promise<SQSBatchResponse> = h.handler(
      sqsEvent(sqsRecord("m-1", bodyFor(ALEX)), sqsRecord("m-2", bodyFor(SAM))),
      lambdaContext(CONTEXT_NAME),
    );
    await held.firstSendStarted;
    // A macrotask turn: a handler that ran records in parallel would have started the second one by now.
    await new Promise<void>((resolve: () => void) => setImmediate(resolve));
    expect(preferenceReads(h.journal)).toEqual([`get preferences ${ALEX}`]);

    held.releaseFirst();
    const response: SQSBatchResponse = await pending;

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(preferenceReads(h.journal)).toEqual([`get preferences ${ALEX}`, `get preferences ${SAM}`]);
    expect(recipients(held)).toEqual([EMAILS[ALEX], EMAILS[SAM]]);
  });
});

describe("R7.1 two messages for one user in one batch send one email", () => {
  it("sends once, then skips the second as already-notified", async () => {
    const h: Harness = harness();

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("m-1", bodyFor(ALEX)), sqsRecord("m-2", bodyFor(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(recipients(h.sender)).toEqual([EMAILS[ALEX]]);
    expect(messages(h.logger)).toEqual(["user notified", "notification skipped"]);
    expect(onlyLine(h.logger, "notification skipped").attributes).toStrictEqual({
      userId: ALEX,
      reason: "already-notified",
      slotCount: 1,
    });
  });
});

// S14 R3: a `kind: "welcome"` body runs the welcome use case, any other body runs NotifyUser. Both are stand-ins that
// answer with a chosen result, so each log line can be checked on its own; their calls show which one ran.
type WelcomeResult = SendWelcomeResult;
type AlertResult = NotifyUserResult;

class StubWelcome {
  readonly calls: string[] = [];
  constructor(private readonly outcome: WelcomeResult | Error) {}
  execute(userId: UserId): Promise<WelcomeResult> {
    this.calls.push(userId.value);
    return this.outcome instanceof Error ? Promise.reject(this.outcome) : Promise.resolve(this.outcome);
  }
}

class StubAlert {
  readonly calls: string[] = [];
  execute(userId: UserId): Promise<AlertResult> {
    this.calls.push(userId.value);
    return Promise.resolve({ userId: userId.value, outcome: "skipped", reason: "no-matching-slots", slotCount: 0 });
  }
}

interface S14Harness {
  readonly welcome: StubWelcome;
  readonly alert: StubAlert;
  readonly logger: RecordingLogSink;
  readonly handler: NotifierHandler;
}

function s14Harness(outcome: WelcomeResult | Error): S14Harness {
  const welcome: StubWelcome = new StubWelcome(outcome);
  const alert: StubAlert = new StubAlert();
  const logger: RecordingLogSink = new RecordingLogSink();
  return {
    welcome,
    alert,
    logger,
    handler: createNotifierHandler({ notifyUser: alert, sendWelcomeEmail: welcome, sendSavedEmail: NO_SAVED, logger }),
  };
}

function welcomeBody(userId: string): string {
  return JSON.stringify({ userId, kind: "welcome" });
}

describe("S14 R3.1 a welcome body runs the welcome use case for its user", () => {
  it("calls sendWelcomeEmail with the user, and not NotifyUser", async () => {
    const h: S14Harness = s14Harness({ userId: ALEX, outcome: "skipped", reason: "already-emailed" });

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("w-1", welcomeBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(h.welcome.calls).toEqual([ALEX]);
    expect(h.alert.calls).toEqual([]);
  });
});

describe("S14 R3.2 a body with no kind runs NotifyUser, as before", () => {
  it("calls NotifyUser with the user, and not the welcome use case", async () => {
    const h: S14Harness = s14Harness({ userId: ALEX, outcome: "skipped", reason: "already-emailed" });

    await h.handler(sqsEvent(sqsRecord("a-1", bodyFor(ALEX))), lambdaContext(CONTEXT_NAME));

    expect(h.alert.calls).toEqual([ALEX]);
    expect(h.welcome.calls).toEqual([]);
  });

  it("sends each record of a mixed batch to its own use case, in order", async () => {
    const h: S14Harness = s14Harness({ userId: ALEX, outcome: "skipped", reason: "already-emailed" });

    await h.handler(
      sqsEvent(sqsRecord("w-1", welcomeBody(ALEX)), sqsRecord("a-1", bodyFor(SAM))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(h.welcome.calls).toEqual([ALEX]);
    expect(h.alert.calls).toEqual([SAM]);
  });
});

describe("S14 R3.3 a bad body, including a bad kind, fails its record without quoting the body", () => {
  it.each([
    ["has an unknown kind", `{"userId":"${ALEX}","kind":"other"}`],
    ["has a null kind", `{"userId":"${ALEX}","kind":null}`],
    ["is not JSON", `welcome ${ALEX}`],
  ])("a body that %s", async (_label: string, body: string) => {
    const h: S14Harness = s14Harness({ userId: ALEX, outcome: "skipped", reason: "already-emailed" });

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("bad", body), sqsRecord("good", welcomeBody(SAM))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(failedIds(response)).toEqual(["bad"]);
    expect(h.welcome.calls).toEqual([SAM]);
    expect(h.alert.calls).toEqual([]);
    const line: LogEntry = onlyLine(h.logger, "notification failed");
    expect(line.attributes["error"]).toStrictEqual({ name: "ValidationError", message: expect.any(String) });
    expect((line.attributes["error"] as { message: string }).message).not.toContain(body);
  });
});

describe("S14 R3.4 a sent welcome logs `welcome sent`", () => {
  it("logs info with userId, slotCount and sesMessageId, and nothing else when it was recorded", async () => {
    const h: S14Harness = s14Harness({ userId: ALEX, outcome: "sent", slotCount: 2, messageId: "msg-7", recorded: true });

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("w-1", welcomeBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(messages(h.logger)).toEqual(["welcome sent"]);
    const line: LogEntry = onlyLine(h.logger, "welcome sent");
    expect(line.level).toBe("info");
    expect(line.attributes).toStrictEqual({ userId: ALEX, slotCount: 2, sesMessageId: "msg-7" });
  });

  it("also logs warn `notification not recorded` when slotCount is above 0 and recorded is false", async () => {
    const h: S14Harness = s14Harness({ userId: ALEX, outcome: "sent", slotCount: 2, messageId: "msg-7", recorded: false });

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("w-1", welcomeBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(messages(h.logger)).toEqual(["welcome sent", "notification not recorded"]);
    const line: LogEntry = onlyLine(h.logger, "notification not recorded");
    expect(line.level).toBe("warn");
    expect(line.attributes).toEqual(expect.objectContaining({ userId: ALEX }));
  });

  it("logs no `notification not recorded` for a welcome with no slots, which records nothing by design", async () => {
    const h: S14Harness = s14Harness({ userId: ALEX, outcome: "sent", slotCount: 0, messageId: "msg-7", recorded: false });

    await h.handler(sqsEvent(sqsRecord("w-1", welcomeBody(ALEX))), lambdaContext(CONTEXT_NAME));

    expect(messages(h.logger)).toEqual(["welcome sent"]);
    expect(onlyLine(h.logger, "welcome sent").attributes).toStrictEqual({ userId: ALEX, slotCount: 0, sesMessageId: "msg-7" });
  });
});

describe("S14 R3.5 a skipped welcome logs `welcome skipped`", () => {
  it.each(["no-preferences", "inactive", "recipient-not-allowed", "already-emailed"] as const)(
    "%s: info with userId and reason, and no batch item failure",
    async (reason: WelcomeSkipReason) => {
      const h: S14Harness = s14Harness({ userId: ALEX, outcome: "skipped", reason });

      const response: SQSBatchResponse = await h.handler(
        sqsEvent(sqsRecord("w-1", welcomeBody(ALEX))),
        lambdaContext(CONTEXT_NAME),
      );

      expect(response).toStrictEqual({ batchItemFailures: [] });
      expect(messages(h.logger)).toEqual(["welcome skipped"]);
      const line: LogEntry = onlyLine(h.logger, "welcome skipped");
      expect(line.level).toBe("info");
      expect(line.attributes).toStrictEqual({ userId: ALEX, reason });
    },
  );
});

describe("S14 R3.6 a rejected welcome logs `welcome rejected` and the record succeeds", () => {
  const REJECTION_ERROR: string = "MessageRejected: Email address is not verified.";
  const REJECTION: WelcomeResult = {
    userId: ALEX,
    outcome: "failed",
    reason: "rejected",
    slotCount: 1,
    error: REJECTION_ERROR,
    recorded: true,
  };

  it("logs warn with userId, slotCount and error, and reports no batch item failure", async () => {
    const h: S14Harness = s14Harness(REJECTION);

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("w-1", welcomeBody(ALEX)), sqsRecord("w-2", welcomeBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(response).toStrictEqual({ batchItemFailures: [] });
    const lines: LogEntry[] = h.logger.withMessage("welcome rejected");
    expect(lines).toHaveLength(2);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toStrictEqual({ userId: ALEX, slotCount: 1, error: REJECTION_ERROR });
  });

  it("a batch whose only record is rejected succeeds instead of throwing FullBatchFailureError", async () => {
    const h: S14Harness = s14Harness(REJECTION);

    await expect(
      h.handler(sqsEvent(sqsRecord("w-1", welcomeBody(ALEX))), lambdaContext(CONTEXT_NAME)),
    ).resolves.toStrictEqual({ batchItemFailures: [] });
  });
});

describe("S14 R3.7 a welcome that throws logs `notification failed` and fails its record", () => {
  it("reports only that record, with messageId, userId and a plain { name, message }", async () => {
    const thrown: Error = Object.assign(new Error("ses is down"), { name: "EmailSendError", recipient: EMAILS[ALEX] });
    const h: S14Harness = s14Harness(thrown);

    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("w-1", welcomeBody(ALEX)), sqsRecord("a-1", bodyFor(SAM))),
      lambdaContext(CONTEXT_NAME),
    );

    expect(failedIds(response)).toEqual(["w-1"]);
    expect(h.alert.calls).toEqual([SAM]);
    const line: LogEntry = onlyLine(h.logger, "notification failed");
    expect(line.level).toBe("error");
    expect(line.attributes).toStrictEqual({
      messageId: "w-1",
      userId: ALEX,
      error: { name: "EmailSendError", message: "ses is down" },
    });
    expect(JSON.stringify(h.logger.entries)).not.toContain(EMAILS[ALEX]);
  });

  it("a batch whose only record throws rejects with FullBatchFailureError", async () => {
    const h: S14Harness = s14Harness(new Error("ses is down"));

    await expect(
      h.handler(sqsEvent(sqsRecord("w-1", welcomeBody(ALEX))), lambdaContext(CONTEXT_NAME)),
    ).rejects.toThrow(FullBatchFailureError);
  });
});

// S19 R3.1, R3.6: a `kind: "saved"` body runs the saved-email use case. Stand-ins answer with a chosen result, so each
// log line can be checked on its own; their calls show which use case ran.
class StubSaved {
  readonly calls: string[] = [];
  constructor(private readonly outcome: SendSavedResult | Error) {}
  execute(userId: UserId): Promise<SendSavedResult> {
    this.calls.push(userId.value);
    return this.outcome instanceof Error ? Promise.reject(this.outcome) : Promise.resolve(this.outcome);
  }
}
interface S19Harness {
  readonly saved: StubSaved;
  readonly welcome: StubWelcome;
  readonly alert: StubAlert;
  readonly logger: RecordingLogSink;
  readonly handler: NotifierHandler;
}
function s19Harness(outcome: SendSavedResult | Error): S19Harness {
  const saved: StubSaved = new StubSaved(outcome);
  const welcome: StubWelcome = new StubWelcome({ userId: ALEX, outcome: "skipped", reason: "already-emailed" });
  const alert: StubAlert = new StubAlert();
  const logger: RecordingLogSink = new RecordingLogSink();
  return {
    saved,
    welcome,
    alert,
    logger,
    handler: createNotifierHandler({ notifyUser: alert, sendWelcomeEmail: welcome, sendSavedEmail: saved, logger }),
  };
}
function savedBody(userId: string): string {
  return JSON.stringify({ userId, kind: "saved" });
}
describe("S19 R3.1 a saved body runs the saved-email use case for its user", () => {
  it("calls sendSavedEmail with the user, and neither NotifyUser nor the welcome use case", async () => {
    const h: S19Harness = s19Harness({ userId: ALEX, outcome: "skipped", reason: "inactive" });
    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("s-1", savedBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );
    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(h.saved.calls).toEqual([ALEX]);
    expect(h.welcome.calls).toEqual([]);
    expect(h.alert.calls).toEqual([]);
  });
  it("still sends a welcome body to the welcome use case and a kind-less body to NotifyUser", async () => {
    const h: S19Harness = s19Harness({ userId: ALEX, outcome: "skipped", reason: "inactive" });
    await h.handler(
      sqsEvent(sqsRecord("w-1", welcomeBody(SAM)), sqsRecord("a-1", bodyFor(ALEX)), sqsRecord("s-1", savedBody(SAM))),
      lambdaContext(CONTEXT_NAME),
    );
    expect(h.welcome.calls).toEqual([SAM]);
    expect(h.alert.calls).toEqual([ALEX]);
    expect(h.saved.calls).toEqual([SAM]);
  });
  it("fails only a record with an unknown kind, and runs no use case for it", async () => {
    const h: S19Harness = s19Harness({ userId: SAM, outcome: "skipped", reason: "inactive" });
    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("bad", JSON.stringify({ userId: ALEX, kind: "other" })), sqsRecord("s-1", savedBody(SAM))),
      lambdaContext(CONTEXT_NAME),
    );
    expect(failedIds(response)).toEqual(["bad"]);
    expect(h.saved.calls).toEqual([SAM]);
    expect(h.alert.calls).toEqual([]);
    expect(h.welcome.calls).toEqual([]);
  });
});
describe("S19 R3.6 a sent saved email logs `saved email sent`", () => {
  it("logs info with userId, slotCount and sesMessageId, and nothing else when it was recorded", async () => {
    const h: S19Harness = s19Harness({ userId: ALEX, outcome: "sent", slotCount: 2, messageId: "msg-7", recorded: true });
    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("s-1", savedBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );
    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(messages(h.logger)).toEqual(["saved email sent"]);
    const line: LogEntry = onlyLine(h.logger, "saved email sent");
    expect(line.level).toBe("info");
    expect(line.attributes).toStrictEqual({ userId: ALEX, slotCount: 2, sesMessageId: "msg-7" });
  });
  it("also logs warn `notification not recorded` when slotCount is above 0 and recorded is false", async () => {
    const h: S19Harness = s19Harness({ userId: ALEX, outcome: "sent", slotCount: 2, messageId: "msg-7", recorded: false });
    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("s-1", savedBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );
    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(messages(h.logger)).toEqual(["saved email sent", "notification not recorded"]);
    const line: LogEntry = onlyLine(h.logger, "notification not recorded");
    expect(line.level).toBe("warn");
    expect(line.attributes).toStrictEqual({ userId: ALEX, sesMessageId: "msg-7" });
  });
  it("logs the same line for a saved email with no courts", async () => {
    const h: S19Harness = s19Harness({ userId: ALEX, outcome: "sent", slotCount: 0, messageId: "msg-8", recorded: false });
    await h.handler(sqsEvent(sqsRecord("s-1", savedBody(ALEX))), lambdaContext(CONTEXT_NAME));
    expect(messages(h.logger)).toEqual(["saved email sent"]);
  });
});
describe("S19 R3.6 a skipped saved email logs `saved email skipped`", () => {
  it.each(["no-preferences", "inactive", "recipient-not-allowed"] as const)(
    "logs info with userId and reason %s, and the record succeeds",
    async (reason: SavedSkipReason) => {
      const h: S19Harness = s19Harness({ userId: ALEX, outcome: "skipped", reason });
      const response: SQSBatchResponse = await h.handler(
        sqsEvent(sqsRecord("s-1", savedBody(ALEX))),
        lambdaContext(CONTEXT_NAME),
      );
      expect(response).toStrictEqual({ batchItemFailures: [] });
      expect(messages(h.logger)).toEqual(["saved email skipped"]);
      const line: LogEntry = onlyLine(h.logger, "saved email skipped");
      expect(line.level).toBe("info");
      expect(line.attributes).toStrictEqual({ userId: ALEX, reason });
    },
  );
});
describe("S19 R3.6 a rejected saved email logs `saved email rejected` and the record succeeds", () => {
  const REJECTION_ERROR: string = "MessageRejected: Email address is not verified.";
  const REJECTION: SendSavedResult = {
    userId: ALEX,
    outcome: "failed",
    reason: "rejected",
    slotCount: 1,
    error: REJECTION_ERROR,
    recorded: true,
  };
  it("logs warn with userId, slotCount and error, and reports no batch item failure", async () => {
    const h: S19Harness = s19Harness(REJECTION);
    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("s-1", savedBody(ALEX))),
      lambdaContext(CONTEXT_NAME),
    );
    expect(response).toStrictEqual({ batchItemFailures: [] });
    expect(messages(h.logger)).toEqual(["saved email rejected"]);
    const line: LogEntry = onlyLine(h.logger, "saved email rejected");
    expect(line.level).toBe("warn");
    expect(line.attributes).toStrictEqual({ userId: ALEX, slotCount: 1, error: REJECTION_ERROR });
  });
});
describe("S19 R3.5 a saved email that throws logs `notification failed` and fails its record", () => {
  it("reports only that record, with a plain { name, message } and no address in any line", async () => {
    const thrown: Error = Object.assign(new Error("ses is down"), { name: "EmailSendError", recipient: EMAILS[ALEX] });
    const h: S19Harness = s19Harness(thrown);
    const response: SQSBatchResponse = await h.handler(
      sqsEvent(sqsRecord("s-1", savedBody(ALEX)), sqsRecord("a-1", bodyFor(SAM))),
      lambdaContext(CONTEXT_NAME),
    );
    expect(failedIds(response)).toEqual(["s-1"]);
    expect(h.alert.calls).toEqual([SAM]);
    const line: LogEntry = onlyLine(h.logger, "notification failed");
    expect(line.level).toBe("error");
    expect(line.attributes).toStrictEqual({
      messageId: "s-1",
      userId: ALEX,
      error: { name: "EmailSendError", message: "ses is down" },
    });
    expect(JSON.stringify(h.logger.entries)).not.toContain(EMAILS[ALEX]);
  });
  it("a batch whose only record throws rejects with FullBatchFailureError", async () => {
    const h: S19Harness = s19Harness(new Error("ses is down"));
    await expect(
      h.handler(sqsEvent(sqsRecord("s-1", savedBody(ALEX))), lambdaContext(CONTEXT_NAME)),
    ).rejects.toThrow(FullBatchFailureError);
  });
});
