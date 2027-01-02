// S16 R5.1–R5.7 and R4.4. `rewriteForForwarding(raw, { suspectedSpam, forwardingAddress })` takes and returns bytes
// (design D3, "Module layout"). Everything is checked through an independent parser in the fixture file.
import { rewriteForForwarding } from "../../../../src/application/services/rewriteForForwarding";
import {
  FORWARDING_ADDRESS,
  bytesOf,
  headersNamed,
  messageOf,
  parseMessage,
  textOf,
  type ParsedMessage,
} from "./rewriteForForwardingFixture";

const BODY = "Hello,\r\n\r\nI can't sign in.\r\n";

function rewrite(
  headerLines: readonly string[],
  options: { suspectedSpam?: boolean; eol?: "\r\n" | "\n" } = {},
): ParsedMessage {
  const out: Uint8Array = rewriteForForwarding(
    messageOf(headerLines, BODY, options.eol ?? "\r\n"),
    {
      suspectedSpam: options.suspectedSpam ?? false,
      forwardingAddress: FORWARDING_ADDRESS,
    },
  );
  return parseMessage(out);
}

describe("S16 R5.1 the Forwarded_Copy's From names the original sender and ends with the Forwarding_Address", () => {
  it("uses a quoted display name", () => {
    const parsed: ParsedMessage = rewrite([
      'From: "Jane Doe" <jane@example.com>',
      "Subject: Help",
    ]);
    expect(headersNamed(parsed, "From")).toEqual([
      `"Jane Doe via CourtPing" <${FORWARDING_ADDRESS}>`,
    ]);
  });

  it("escapes a quote and a backslash in the name", () => {
    const parsed: ParsedMessage = rewrite([
      'From: "a\\"b\\\\c" <jane@example.com>',
      "Subject: Help",
    ]);
    expect(headersNamed(parsed, "From")).toEqual([
      `"a\\"b\\\\c via CourtPing" <${FORWARDING_ADDRESS}>`,
    ]);
  });

  it("keeps an RFC 2047 encoded name encoded", () => {
    const encoded = "=?UTF-8?B?Sm9zw6k=?=";
    const [from] = headersNamed(
      rewrite([`From: ${encoded} <jose@example.com>`]),
      "From",
    );
    expect(from).toContain(`${encoded} via CourtPing`);
    expect(from).not.toContain(`"${encoded}`);
    expect(from).toMatch(new RegExp(`<${FORWARDING_ADDRESS}>$`));
  });

  it("uses the address when there is no display name", () => {
    const [from] = headersNamed(rewrite(["From: jane@example.com"]), "From");
    expect(from).toContain("jane@example.com via CourtPing");
    expect(from).toMatch(new RegExp(`<${FORWARDING_ADDRESS}>$`));
  });

  it("uses Unknown sender when there is no From", () => {
    const parsed: ParsedMessage = rewrite(["Subject: Help"]);
    expect(headersNamed(parsed, "From")).toEqual([
      `"Unknown sender via CourtPing" <${FORWARDING_ADDRESS}>`,
    ]);
  });
});

describe("S16 R5.2 Reply-To", () => {
  it("keeps an existing Reply-To", () => {
    const parsed: ParsedMessage = rewrite([
      "From: Jane <jane@example.com>",
      "Reply-To: boss@example.org",
    ]);
    expect(headersNamed(parsed, "Reply-To")).toEqual(["boss@example.org"]);
  });

  it("adds Reply-To from the original From", () => {
    const parsed: ParsedMessage = rewrite([
      'From: "Jane Doe" <jane@example.com>',
    ]);
    expect(headersNamed(parsed, "Reply-To")).toEqual([
      '"Jane Doe" <jane@example.com>',
    ]);
  });

  it("adds no Reply-To when there is no From", () => {
    expect(headersNamed(rewrite(["Subject: Help"]), "Reply-To")).toEqual([]);
  });
});

describe("S16 R5.3 other headers are kept", () => {
  it("keeps To, Cc, Date, Content-Type and Subject unchanged", () => {
    const parsed: ParsedMessage = rewrite([
      "From: Jane <jane@example.com>",
      "To: help@courtping.net",
      "Cc: other@example.org",
      "Date: Tue, 1 Jan 2030 10:00:00 +0000",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "Subject: Help me",
    ]);
    expect(headersNamed(parsed, "To")).toEqual(["help@courtping.net"]);
    expect(headersNamed(parsed, "Cc")).toEqual(["other@example.org"]);
    expect(headersNamed(parsed, "Date")).toEqual([
      "Tue, 1 Jan 2030 10:00:00 +0000",
    ]);
    expect(headersNamed(parsed, "MIME-Version")).toEqual(["1.0"]);
    expect(headersNamed(parsed, "Content-Type")).toEqual([
      "text/plain; charset=utf-8",
    ]);
    expect(headersNamed(parsed, "Subject")).toEqual(["Help me"]);
  });
});

describe("S16 R5.4 the original's envelope and signature headers are removed", () => {
  it("removes Return-Path, Sender, Message-ID and every folded DKIM-Signature", () => {
    const parsed: ParsedMessage = rewrite([
      "Return-Path: <bounce@example.com>",
      "Sender: list@example.com",
      "DKIM-Signature: v=1; a=rsa-sha256; d=example.com;",
      "\tb=FIRSTSIGNATUREPART",
      " SECONDSIGNATUREPART",
      "DKIM-Signature: v=1; a=rsa-sha256; d=other.example;",
      "  b=THIRDSIGNATUREPART",
      "Message-ID: <abc@example.com>",
      "From: Jane <jane@example.com>",
      "Subject: Help",
    ]);
    for (const name of [
      "Return-Path",
      "Sender",
      "DKIM-Signature",
      "Message-ID",
    ]) {
      expect(headersNamed(parsed, name)).toEqual([]);
    }
    expect(parsed.headerText).not.toContain("SIGNATUREPART");
    expect(headersNamed(parsed, "Subject")).toEqual(["Help"]);
  });

  it("matches the names in any case", () => {
    const parsed: ParsedMessage = rewrite([
      "return-path: <bounce@example.com>",
      "SENDER: list@example.com",
      "dkim-signature: v=1; b=abc",
      "MESSAGE-ID: <abc@example.com>",
      "fRoM: Jane <jane@example.com>",
    ]);
    for (const name of [
      "Return-Path",
      "Sender",
      "DKIM-Signature",
      "Message-ID",
    ]) {
      expect(headersNamed(parsed, name)).toEqual([]);
    }
    expect(headersNamed(parsed, "From")).toHaveLength(1);
    expect(headersNamed(parsed, "From")[0]).toMatch(
      new RegExp(`<${FORWARDING_ADDRESS}>$`),
    );
  });

  it("leaves one From and one Reply-To when the original has several", () => {
    const parsed: ParsedMessage = rewrite([
      "From: a@example.com",
      "From: b@example.com",
      "Reply-To: c@example.com",
      "reply-to: d@example.com",
    ]);
    expect(headersNamed(parsed, "From")).toHaveLength(1);
    expect(headersNamed(parsed, "Reply-To")).toHaveLength(1);
  });
});

describe("S16 R5.5 exactly one Marker_Header", () => {
  it("adds X-CourtPing-Forwarded: 1", () => {
    expect(
      headersNamed(
        rewrite(["From: Jane <jane@example.com>"]),
        "X-CourtPing-Forwarded",
      ),
    ).toEqual(["1"]);
  });

  it("does not duplicate a Marker_Header already present, in any case", () => {
    const parsed: ParsedMessage = rewrite([
      "x-courtping-forwarded: 1",
      "From: Jane <jane@example.com>",
    ]);
    expect(headersNamed(parsed, "X-CourtPing-Forwarded")).toEqual(["1"]);
  });
});

describe("S16 R5.6 the body is byte-for-byte the original", () => {
  it("keeps binary bytes, including ones that look like line breaks and headers", () => {
    const body: Uint8Array = new Uint8Array([
      0, 255, 13, 10, 13, 10, 0x46, 0x72, 0x6f, 0x6d, 0x3a, 10, 10, 128, 200,
    ]);
    const out: Uint8Array = rewriteForForwarding(
      messageOf(["From: Jane <jane@example.com>", "Subject: x"], body, "\r\n"),
      {
        suspectedSpam: true,
        forwardingAddress: FORWARDING_ADDRESS,
      },
    );
    expect(Array.from(parseMessage(out).body)).toEqual(Array.from(body));
  });
});

describe("S16 R4.4 the spam prefix", () => {
  it("prefixes an existing Subject", () => {
    const parsed: ParsedMessage = rewrite(
      ["From: Jane <jane@example.com>", "Subject: Win a prize"],
      { suspectedSpam: true },
    );
    expect(headersNamed(parsed, "Subject")).toEqual([
      "[Suspected spam] Win a prize",
    ]);
  });

  it("adds a Subject that is just the prefix when there is none", () => {
    const parsed: ParsedMessage = rewrite(["From: Jane <jane@example.com>"], {
      suspectedSpam: true,
    });
    const subjects: readonly string[] = headersNamed(parsed, "Subject");
    expect(subjects).toHaveLength(1);
    expect(subjects[0]?.startsWith("[Suspected spam]")).toBe(true);
  });

  it("leaves the Subject alone when the message isn't suspected spam", () => {
    expect(headersNamed(rewrite(["Subject: Win a prize"]), "Subject")).toEqual([
      "Win a prize",
    ]);
    expect(
      headersNamed(rewrite(["From: Jane <jane@example.com>"]), "Subject"),
    ).toEqual([]);
  });
});

describe("S16 R5.7 line endings and folding", () => {
  it.each([
    ["CRLF", "\r\n"],
    ["LF", "\n"],
  ] as const)("handles %s input with folded headers", (_label, eol) => {
    const parsed: ParsedMessage = rewrite(
      [
        'From: "Jane Doe"',
        " <jane@example.com>",
        "DKIM-Signature: v=1;",
        " b=FOLDEDSIGNATURE",
        "Return-Path: <bounce@example.com>",
        "Subject: Help",
      ],
      { eol },
    );
    expect(headersNamed(parsed, "From")).toEqual([
      `"Jane Doe via CourtPing" <${FORWARDING_ADDRESS}>`,
    ]);
    expect(headersNamed(parsed, "Reply-To")).toEqual([
      '"Jane Doe" <jane@example.com>',
    ]);
    expect(parsed.headerText).not.toContain("FOLDEDSIGNATURE");
    expect(headersNamed(parsed, "Return-Path")).toEqual([]);
    expect(textOf(parsed.body)).toBe(BODY);
  });

  it("forwards a message whose input has no From and no body", () => {
    const out: Uint8Array = rewriteForForwarding(bytesOf("Subject: Hi\n\n"), {
      suspectedSpam: false,
      forwardingAddress: FORWARDING_ADDRESS,
    });
    const parsed: ParsedMessage = parseMessage(out);
    expect(parsed.body).toHaveLength(0);
    expect(headersNamed(parsed, "Subject")).toEqual(["Hi"]);
  });
});
