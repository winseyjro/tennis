// The recording fakes stand in for S06's SQS and SES adapters in every use-case test from task 9 on, so what they
// record and return is checked here once rather than trusted in each use-case test.
import type { OutgoingEmail } from "../../../src/application/ports/EmailSender";
import { UserId } from "../../../src/domain/shared/UserId";
import { RecordingEmailSender } from "../../fakes/RecordingEmailSender";
import { RecordingUserNotificationQueue } from "../../fakes/RecordingUserNotificationQueue";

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
