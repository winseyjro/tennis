// S16 R4.1–R4.6. The use case reads through RawEmailStore, sends through RawEmailSender and logs through a small
// logger it owns (the application layer can't import the entrypoint's LogSink). The constructor is
// (store, sender, logger, { forwardTo, forwardingAddress }) and `execute` takes the SES event's fields.
import type { RawEmailSender } from "../../../../src/application/ports/RawEmailSender";
import type { RawEmailStore } from "../../../../src/application/ports/RawEmailStore";
import { ForwardSupportEmail } from "../../../../src/application/use-cases/ForwardSupportEmail";
import { rewriteForForwarding } from "../../../../src/application/services/rewriteForForwarding";

const FORWARDING_ADDRESS = "forwarding@courtping.net";
const FORWARD_TO = "owner@example.com";
const MESSAGE_ID = "abc123messageid";

type Verdict = "PASS" | "FAIL" | "GRAY" | "PROCESSING_FAILED" | "DISABLED";

interface Sent {
  readonly from: string;
  readonly to: string;
  readonly raw: Uint8Array;
}

class InMemoryRawEmailStore implements RawEmailStore {
  readonly reads: string[] = [];
  error: Error | undefined;
  constructor(private readonly messages: Map<string, Uint8Array>) {}
  get(messageId: string): Promise<Uint8Array> {
    this.reads.push(messageId);
    if (this.error !== undefined) return Promise.reject(this.error);
    const found = this.messages.get(messageId);
    if (found === undefined) return Promise.reject(new Error("no such message"));
    return Promise.resolve(found);
  }
}

class InMemoryRawEmailSender implements RawEmailSender {
  readonly sent: Sent[] = [];
  error: Error | undefined;
  send(email: Sent): Promise<void> {
    if (this.error !== undefined) return Promise.reject(this.error);
    this.sent.push(email);
    return Promise.resolve();
  }
}

interface LogRecord {
  readonly message: string;
  readonly attributes: Record<string, unknown>;
}

class RecordingLogger {
  readonly records: LogRecord[] = [];
  info(message: string, attributes: Record<string, unknown>): void {
    this.records.push({ message, attributes });
  }
}

function bytesOf(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "latin1"));
}

const PLAIN = bytesOf(
  "From: Jane <jane@example.com>\r\nTo: help@courtping.net\r\nSubject: Help\r\n\r\nI can't sign in.\r\n",
);
const LOOPED = bytesOf(
  "From: Jane <jane@example.com>\r\nx-courtping-forwarded: 1\r\nSubject: Help\r\n\r\nBody\r\n",
);

function setup(raw: Uint8Array = PLAIN) {
  const store = new InMemoryRawEmailStore(new Map([[MESSAGE_ID, raw]]));
  const sender = new InMemoryRawEmailSender();
  const logger = new RecordingLogger();
  const useCase = new ForwardSupportEmail(store, sender, logger, {
    forwardTo: FORWARD_TO,
    forwardingAddress: FORWARDING_ADDRESS,
  });
  return { store, sender, logger, useCase };
}

function event(spamVerdict: Verdict, virusVerdict: Verdict) {
  return { messageId: MESSAGE_ID, spamVerdict, virusVerdict };
}

describe("S16 R4.1 a virus FAIL is dropped", () => {
  it("reads and sends nothing and logs dropped-virus", async () => {
    const { store, sender, logger, useCase } = setup();
    await useCase.execute(event("PASS", "FAIL"));
    expect(store.reads).toEqual([]);
    expect(sender.sent).toEqual([]);
    expect(logger.records.map((r) => r.attributes["outcome"])).toEqual(["dropped-virus"]);
  });
});

describe("S16 R4.2 a message that already has the Marker_Header is dropped", () => {
  it("sends nothing and logs dropped-loop", async () => {
    const { store, sender, logger, useCase } = setup(LOOPED);
    await useCase.execute(event("PASS", "PASS"));
    expect(store.reads).toEqual([MESSAGE_ID]);
    expect(sender.sent).toEqual([]);
    expect(logger.records.map((r) => r.attributes["outcome"])).toEqual(["dropped-loop"]);
  });
});

describe("S16 R4.3 otherwise one Forwarded_Copy is sent", () => {
  it("sends once, from the Forwarding_Address to Forward_To only, with the rewrite's output", async () => {
    const { store, sender, logger, useCase } = setup();
    await useCase.execute(event("PASS", "PASS"));
    expect(store.reads).toEqual([MESSAGE_ID]);
    expect(sender.sent).toHaveLength(1);
    const [only] = sender.sent;
    expect(only?.from).toBe(FORWARDING_ADDRESS);
    expect(only?.to).toBe(FORWARD_TO);
    expect(Buffer.from(only?.raw ?? []).equals(
      Buffer.from(rewriteForForwarding(PLAIN, { suspectedSpam: false, forwardingAddress: FORWARDING_ADDRESS })),
    )).toBe(true);
    expect(logger.records.map((r) => r.attributes["outcome"])).toEqual(["forwarded"]);
  });

  it("forwards a message whose verdicts are not FAIL, such as GRAY", async () => {
    const { sender, useCase } = setup();
    await useCase.execute(event("GRAY", "GRAY"));
    expect(sender.sent).toHaveLength(1);
  });
});

describe("S16 R4.4 a spam FAIL is forwarded with the prefix", () => {
  it("passes suspectedSpam to the rewrite", async () => {
    const { sender, useCase } = setup();
    await useCase.execute(event("FAIL", "PASS"));
    expect(sender.sent).toHaveLength(1);
    const expected = rewriteForForwarding(PLAIN, {
      suspectedSpam: true,
      forwardingAddress: FORWARDING_ADDRESS,
    });
    expect(Buffer.from(sender.sent[0]?.raw ?? []).equals(Buffer.from(expected))).toBe(true);
    expect(Buffer.from(expected).toString("latin1")).toContain("Subject: [Suspected spam] Help");
  });
});

describe("S16 R4.5 a store or sender error is rethrown", () => {
  it("rethrows a store error and sends nothing", async () => {
    const { store, sender, useCase } = setup();
    store.error = new Error("s3 down");
    await expect(useCase.execute(event("PASS", "PASS"))).rejects.toThrow("s3 down");
    expect(sender.sent).toEqual([]);
  });

  it("rethrows a sender error", async () => {
    const { sender, useCase } = setup();
    sender.error = new Error("ses down");
    await expect(useCase.execute(event("PASS", "PASS"))).rejects.toThrow("ses down");
  });
});

describe("S16 R4.6 logs hold only messageId, the verdicts and the outcome", () => {
  const cases: readonly [string, Uint8Array, Verdict, Verdict][] = [
    ["forwarded", PLAIN, "PASS", "PASS"],
    ["dropped-virus", PLAIN, "PASS", "FAIL"],
    ["dropped-loop", LOOPED, "GRAY", "PASS"],
  ];
  it.each(cases)("%s logs exactly the four keys", async (outcome, raw, spam, virus) => {
    const { logger, useCase } = setup(raw);
    await useCase.execute(event(spam, virus));
    expect(logger.records).toHaveLength(1);
    const [record] = logger.records;
    expect(Object.keys(record?.attributes ?? {}).sort()).toEqual(
      ["messageId", "outcome", "spamVerdict", "virusVerdict"],
    );
    expect(record?.attributes).toEqual({
      messageId: MESSAGE_ID,
      spamVerdict: spam,
      virusVerdict: virus,
      outcome,
    });
    const text = JSON.stringify(record);
    expect(text).not.toContain("jane@example.com");
    expect(text).not.toContain("Help");
  });
});
