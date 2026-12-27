// The recording fakes stand in for S06's SQS and SES adapters in every use-case test from task 9 on, so what they
// record and return is checked here once rather than trusted in each use-case test.
import type { OutgoingEmail } from "../../../src/application/ports/EmailSender";
import type { Court } from "../../../src/domain/courts/Court";
import { LondonDate } from "../../../src/domain/shared/LondonDate";
import { UserId } from "../../../src/domain/shared/UserId";
import type { CourtSlot } from "../../../src/domain/slots/CourtSlot";
import { FakeBookingProvider } from "../../fakes/FakeBookingProvider";
import { RecordingEmailSender } from "../../fakes/RecordingEmailSender";
import { RecordingUserNotificationQueue } from "../../fakes/RecordingUserNotificationQueue";
import { testCourt } from "../application/courts";
import { buildSlot } from "../domain/slots/buildSlot";

const ALEX: UserId = UserId.of("1b4e28ba-2fa1-11d2-883f-0016d3cca427");
const SAM: UserId = UserId.of("6fa459ea-ee8a-3ca4-894e-db77e160355e");

function email(to: string): OutgoingEmail {
  return { to, subject: "🎾 1 tennis court available!", text: `Hi,\n${to}`, html: `<p>Hi,</p><p>${to}</p>` };
}

describe("R16.3 RecordingUserNotificationQueue records a copy of each enqueue call", () => {
  it("records the user IDs of each call, one entry per call, in call order", async () => {
    const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue();

    await queue.enqueue([ALEX, SAM]);
    await queue.enqueue([SAM]);

    expect(queue.calls).toEqual([[ALEX, SAM], [SAM]]);
  });

  it("keeps what was recorded when the caller later changes its array", async () => {
    const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue();
    const userIds: UserId[] = [ALEX];

    await queue.enqueue(userIds);
    userIds.push(SAM);

    expect(queue.calls).toEqual([[ALEX]]);
  });
});

describe("R16.4 RecordingEmailSender records each email and returns msg-1, msg-2, …", () => {
  it("resolves to msg-1, msg-2, msg-3 in call order and records each email", async () => {
    const sender: RecordingEmailSender = new RecordingEmailSender();

    const ids: string[] = [
      await sender.send(email("a@example.com")),
      await sender.send(email("b@example.com")),
      await sender.send(email("c@example.com")),
    ];

    expect(ids).toEqual(["msg-1", "msg-2", "msg-3"]);
    expect(sender.sent).toEqual([email("a@example.com"), email("b@example.com"), email("c@example.com")]);
  });

  it("after failNext, rejects the next send with exactly that error and records nothing for it", async () => {
    const sender: RecordingEmailSender = new RecordingEmailSender();
    const error: Error = new Error("SES throttled");

    sender.failNext(error);

    await expect(sender.send(email("a@example.com"))).rejects.toBe(error);
    expect(sender.sent).toEqual([]);
  });

  it("fails only the next send: the one after it is accepted, and IDs count accepted emails only", async () => {
    const sender: RecordingEmailSender = new RecordingEmailSender();
    const first: string = await sender.send(email("a@example.com"));
    sender.failNext(new Error("rejected"));

    await expect(sender.send(email("b@example.com"))).rejects.toThrow("rejected");
    const third: string = await sender.send(email("c@example.com"));

    // The n-th recorded email always has msg-n, so a test can pair `sent[i]` with the ID the use case recorded.
    expect([first, third]).toEqual(["msg-1", "msg-2"]);
    expect(sender.sent).toEqual([email("a@example.com"), email("c@example.com")]);
  });

  it("rejects with a non-Error value unchanged", async () => {
    const sender: RecordingEmailSender = new RecordingEmailSender();
    const failure: { readonly code: string } = { code: "MessageRejected" };
    sender.failNext(failure);

    await expect(sender.send(email("a@example.com"))).rejects.toBe(failure);
  });
});

describe("R16.5 the recording fakes write to a shared journal at call time", () => {
  it("pushes one entry per call, before the returned promise settles, in call order across both fakes", () => {
    const journal: string[] = [];
    const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue({ journal });
    const sender: RecordingEmailSender = new RecordingEmailSender({ journal });

    // Not awaited: the entries must already be there when each call returns, so a use-case test sees the order the
    // use case called in even when it runs calls in parallel.
    const pending: Promise<unknown>[] = [
      queue.enqueue([ALEX, SAM]),
      sender.send(email("alex@example.com")),
      queue.enqueue([SAM]),
    ];

    expect(journal).toEqual([
      `enqueue users ${ALEX.value} ${SAM.value}`,
      "send alex@example.com",
      `enqueue users ${SAM.value}`,
    ]);
    return Promise.all(pending);
  });

  it("journals a send that failNext rejects, because the call was still made", async () => {
    const journal: string[] = [];
    const sender: RecordingEmailSender = new RecordingEmailSender({ journal });
    sender.failNext(new Error("rejected"));

    await expect(sender.send(email("alex@example.com"))).rejects.toThrow("rejected");

    expect(journal).toEqual(["send alex@example.com"]);
  });

  it("works without a journal", async () => {
    const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue();
    const sender: RecordingEmailSender = new RecordingEmailSender();

    await queue.enqueue([ALEX]);
    await sender.send(email("alex@example.com"));

    expect(queue.calls).toHaveLength(1);
    expect(sender.sent).toHaveLength(1);
  });
});

const COURT: Court = testCourt("highbury-tennis");
const DAY_1: string = "2026-12-27";
const DAY_2: string = "2026-12-28";
const DAY_3: string = "2026-12-29";

function fetchOn(provider: FakeBookingProvider, date: string): Promise<readonly CourtSlot[]> {
  return provider.fetchAvailability(COURT, LondonDate.parse(date));
}

// Whether `promise` has settled once every queued callback has run. A held fetch must still be pending here, and a
// released one settled, so the checks don't depend on how many microtask hops the fake's promises take.
async function hasSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled: boolean = false;
  promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await new Promise<void>((resolve: () => void) => setImmediate(resolve));
  return settled;
}

describe("S05 FakeBookingProvider hold", () => {
  it("with hold: true, keeps each fetch pending and records and journals it at call time", async () => {
    const journal: string[] = [];
    const provider: FakeBookingProvider = new FakeBookingProvider({ journal, hold: true });
    provider.respond(DAY_1, [buildSlot({ date: DAY_1 })]);

    const first: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_1);
    const second: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_2);

    // Checked before any await, so the entries can't have come from a later callback.
    expect(provider.calls.map((call) => call.date.toString())).toEqual([DAY_1, DAY_2]);
    expect(journal).toEqual([`fetch highbury-tennis ${DAY_1}`, `fetch highbury-tennis ${DAY_2}`]);
    expect(await hasSettled(first)).toBe(false);
    expect(await hasSettled(second)).toBe(false);
    provider.releaseAll();
    await Promise.all([first, second]);
  });

  it("release(date) settles only that date with its respond value, in the order released", async () => {
    const provider: FakeBookingProvider = new FakeBookingProvider({ hold: true });
    const day1Slots: readonly CourtSlot[] = [buildSlot({ date: DAY_1, startTime: "09:00" })];
    const day2Slots: readonly CourtSlot[] = [buildSlot({ date: DAY_2, startTime: "18:00", spaces: 1 })];
    provider.respond(DAY_1, day1Slots);
    provider.respond(DAY_2, day2Slots);
    const first: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_1);
    const second: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_2);

    provider.release(DAY_2);

    expect(await second).toBe(day2Slots);
    expect(await hasSettled(first)).toBe(false);
    provider.release(DAY_1);
    expect(await first).toBe(day1Slots);
  });

  it("release(date) rejects that date with exactly its failOn error", async () => {
    const provider: FakeBookingProvider = new FakeBookingProvider({ hold: true });
    const error: Error = new Error("Better 503");
    provider.failOn(DAY_1, error);
    const fetch: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_1);
    // Attached now, so the rejection isn't reported as unhandled before the expectation below awaits it.
    const outcome: Promise<void> = expect(fetch).rejects.toBe(error);

    expect(await hasSettled(fetch)).toBe(false);
    provider.release(DAY_1);
    await outcome;
  });

  it("releaseAll() settles every pending fetch with its response, its failure or []", async () => {
    const provider: FakeBookingProvider = new FakeBookingProvider({ hold: true });
    const day1Slots: readonly CourtSlot[] = [buildSlot({ date: DAY_1 })];
    const error: Error = new Error("Better 503");
    provider.respond(DAY_1, day1Slots);
    provider.failOn(DAY_2, error);
    const first: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_1);
    const second: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_2);
    const third: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_3);
    const secondOutcome: Promise<void> = expect(second).rejects.toBe(error);

    provider.releaseAll();

    expect(await first).toBe(day1Slots);
    await secondOutcome;
    expect(await third).toEqual([]);
  });

  it("release(date) throws for a date with no pending fetch, whether never fetched or already released", async () => {
    const provider: FakeBookingProvider = new FakeBookingProvider({ hold: true });
    const fetch: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_1);

    expect(() => provider.release(DAY_2)).toThrow();
    provider.release(DAY_1);
    await fetch;
    expect(() => provider.release(DAY_1)).toThrow();
  });

  it("without hold, settles each fetch at once with its response or failure and records it at call time", async () => {
    const journal: string[] = [];
    const provider: FakeBookingProvider = new FakeBookingProvider({ journal });
    const day1Slots: readonly CourtSlot[] = [buildSlot({ date: DAY_1 })];
    const error: Error = new Error("Better 503");
    provider.respond(DAY_1, day1Slots);
    provider.failOn(DAY_2, error);

    const first: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_1);
    const second: Promise<readonly CourtSlot[]> = fetchOn(provider, DAY_2);
    const secondOutcome: Promise<void> = expect(second).rejects.toBe(error);

    expect(journal).toEqual([`fetch highbury-tennis ${DAY_1}`, `fetch highbury-tennis ${DAY_2}`]);
    expect(await first).toBe(day1Slots);
    await secondOutcome;
    expect(await fetchOn(provider, DAY_3)).toEqual([]);
  });
});
