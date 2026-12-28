import { PacedEmailSender } from "../../../../src/adapters/ses/PacedEmailSender";
import type { OutgoingEmail } from "../../../../src/application/ports/EmailSender";
import { RecordingEmailSender } from "../../../fakes/RecordingEmailSender";

const MIN_INTERVAL_MS: number = 1_000;
const EMAIL: OutgoingEmail = {
  to: "alice@example.com",
  subject: "🎾 1 tennis court available!",
  text: "Hi Alice,",
  html: "<p>Hi Alice,</p>",
};

interface Harness {
  readonly paced: PacedEmailSender;
  readonly inner: RecordingEmailSender;
  /** Every sleep and every inner send, in call order, so a test can see that the wait came before the send. */
  readonly journal: string[];
  /** The duration of each sleep call. */
  readonly sleeps: number[];
  /** Moves the manual clock forward. */
  readonly advance: (ms: number) => void;
}

/**
 * A manual clock starting at an arbitrary instant, and a sleep that records its duration and moves the clock on by
 * it, as a real wait would, then resolves at once. The inner sender is the shared recording fake.
 */
function harness(): Harness {
  let now: number = 1_798_372_800_000;
  const journal: string[] = [];
  const sleeps: number[] = [];
  const inner: RecordingEmailSender = new RecordingEmailSender({ journal });
  const paced: PacedEmailSender = new PacedEmailSender(inner, {
    minIntervalMs: MIN_INTERVAL_MS,
    nowMs: () => now,
    sleep: (ms: number) => {
      journal.push(`sleep ${ms}`);
      sleeps.push(ms);
      now += ms;
      return Promise.resolve();
    },
  });
  return {
    paced,
    inner,
    journal,
    sleeps,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("R6.12 PacedEmailSender starts each send at least 1,000 ms after the previous start", () => {
  it("sends the first email without waiting and resolves to the inner sender's message ID", async () => {
    const { paced, inner, sleeps } = harness();
    await expect(paced.send(EMAIL)).resolves.toBe("msg-1");
    expect(sleeps).toEqual([]);
    expect(inner.sent).toEqual([EMAIL]);
  });

  it("waits 800 ms before a send 200 ms after the previous one, then sends", async () => {
    const { paced, journal, advance } = harness();
    await paced.send(EMAIL);
    advance(200);
    await expect(paced.send(EMAIL)).resolves.toBe("msg-2");
    expect(journal).toEqual(["send alice@example.com", "sleep 800", "send alice@example.com"]);
  });

  it("doesn't wait before a send 1,500 ms after the previous one", async () => {
    const { paced, inner, sleeps, advance } = harness();
    await paced.send(EMAIL);
    advance(1_500);
    await expect(paced.send(EMAIL)).resolves.toBe("msg-2");
    expect(sleeps).toEqual([]);
    expect(inner.sent).toHaveLength(2);
  });

  it("passes a rejected send's error on unchanged, and still counts it as the start of the interval", async () => {
    const { paced, inner, journal, advance } = harness();
    const failure: Error = Object.assign(new Error("Maximum sending rate exceeded."), { name: "TooManyRequestsException" });
    inner.failNext(failure);
    await expect(paced.send(EMAIL)).rejects.toBe(failure);
    advance(200);
    await expect(paced.send(EMAIL)).resolves.toBe("msg-1");
    expect(journal).toEqual(["send alice@example.com", "sleep 800", "send alice@example.com"]);
  });
});
