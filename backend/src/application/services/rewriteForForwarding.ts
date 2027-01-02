// S16 design D3: builds the Forwarded_Copy from a Raw_Message. Only the header block is decoded, as latin1 so every
// byte round-trips; the body is copied as bytes and never decoded (R5.6).

export interface RewriteOptions {
  readonly suspectedSpam: boolean;
  readonly forwardingAddress: string;
}

const MARKER_NAME = "x-courtping-forwarded";
const SPAM_PREFIX = "[Suspected spam]";
const UNKNOWN_SENDER = "Unknown sender";
const DROPPED: ReadonlySet<string> = new Set([
  "return-path",
  "sender",
  "dkim-signature",
  "message-id",
  MARKER_NAME,
  "from",
  "reply-to",
]);

const LF = 10;
const CR = 13;

interface Header {
  /** Lower-case name, or "" for a line that isn't a header. */
  readonly name: string;
  /** The header's own lines (first line plus any folds), without line endings. */
  readonly lines: readonly string[];
}

interface Split {
  readonly headerText: string;
  readonly bodyStart: number;
  readonly eol: "\r\n" | "\n";
}

function latin1Decode(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += String.fromCharCode(byte);
  }
  return out;
}

function latin1Encode(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

/** Finds the first blank line. A message without one is all headers, with an empty body. */
function splitAtBlankLine(raw: Uint8Array): Split {
  let eol: "\r\n" | "\n" | undefined;
  let pos = 0;
  while (pos < raw.length) {
    const emptyLength =
      raw[pos] === LF ? 1 : raw[pos] === CR && raw[pos + 1] === LF ? 2 : 0;
    if (emptyLength > 0) {
      return {
        headerText: latin1Decode(raw.subarray(0, pos)),
        bodyStart: pos + emptyLength,
        eol: eol ?? (emptyLength === 2 ? "\r\n" : "\n"),
      };
    }
    let next = raw.indexOf(LF, pos);
    if (next === -1) {
      break;
    }
    if (eol === undefined) {
      eol = next > 0 && raw[next - 1] === CR ? "\r\n" : "\n";
    }
    next += 1;
    pos = next;
  }
  return {
    headerText: latin1Decode(raw),
    bodyStart: raw.length,
    eol: eol ?? "\r\n",
  };
}

function parseHeaders(headerText: string): Header[] {
  const text = headerText.replace(/\r?\n$/, "");
  if (text === "") {
    return [];
  }
  const headers: { name: string; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const last = headers[headers.length - 1];
    if (/^[ \t]/.test(line) && last !== undefined) {
      last.lines.push(line);
      continue;
    }
    const colon = line.indexOf(":");
    headers.push({
      name: colon === -1 ? "" : line.slice(0, colon).trim().toLowerCase(),
      lines: [line],
    });
  }
  return headers;
}

/** The header's value with folds removed and surrounding whitespace trimmed. */
function unfoldedValue(header: Header): string {
  const joined = header.lines.join("");
  return joined.slice(joined.indexOf(":") + 1).trim();
}

function escapeQuoted(text: string): string {
  return text.replace(/[\\"]/g, (c) => `\\${c}`);
}

/** Returns the first mailbox's display name as it should sit inside or outside quotes, or its address. */
function senderLabel(fromValue: string): { text: string; quoted: boolean } {
  const value = fromValue.trim();
  if (value.startsWith('"')) {
    // Keep the escapes as written, so the name stays valid inside the new quotes.
    let i = 1;
    let inner = "";
    while (i < value.length && value[i] !== '"') {
      if (value[i] === "\\" && i + 1 < value.length) {
        inner += value.slice(i, i + 2);
        i += 2;
      } else {
        inner += value[i];
        i += 1;
      }
    }
    if (i < value.length && inner.trim() !== "") {
      return { text: inner.trim(), quoted: true };
    }
  }
  const angle = value.indexOf("<");
  const firstMailbox = angle === -1 ? value.split(",")[0] ?? "" : value;
  if (angle !== -1) {
    const phrase = value.slice(0, angle).trim();
    const close = value.indexOf(">", angle);
    const address = value.slice(angle + 1, close === -1 ? undefined : close);
    if (phrase !== "" && !phrase.startsWith('"')) {
      // An RFC 2047 encoded word must stay outside quotes to stay decodable.
      return /=\?[^?]+\?[bBqQ]\?[^?]*\?=/.test(phrase)
        ? { text: phrase, quoted: false }
        : { text: escapeQuoted(phrase), quoted: true };
    }
    return { text: escapeQuoted(address.trim()), quoted: true };
  }
  const address = firstMailbox.replace(/\([^)]*\)/g, "").trim();
  return { text: escapeQuoted(address), quoted: true };
}

function buildFrom(fromValue: string | undefined, address: string): string {
  const label =
    fromValue === undefined ? undefined : senderLabel(fromValue).text === ""
      ? undefined
      : senderLabel(fromValue);
  if (label === undefined) {
    return `"${UNKNOWN_SENDER} via CourtPing" <${address}>`;
  }
  return label.quoted
    ? `"${label.text} via CourtPing" <${address}>`
    : `${label.text} via CourtPing <${address}>`;
}

function prefixSubject(header: Header): string[] {
  const [first = "", ...folds] = header.lines;
  const rest = first.slice(first.indexOf(":") + 1).trim();
  const subject = `Subject: ${SPAM_PREFIX}${rest === "" ? "" : ` ${rest}`}`;
  return [subject, ...folds];
}

/** True when the header block already has the Marker_Header, so forwarding it again would loop (R4.2). */
export function hasForwardingMarker(raw: Uint8Array): boolean {
  const { headerText } = splitAtBlankLine(raw);
  return parseHeaders(headerText).some((h) => h.name === MARKER_NAME);
}

export function rewriteForForwarding(
  raw: Uint8Array,
  { suspectedSpam, forwardingAddress }: RewriteOptions,
): Uint8Array {
  const { headerText, bodyStart, eol } = splitAtBlankLine(raw);
  const headers = parseHeaders(headerText);

  const originalFrom = headers.find((h) => h.name === "from");
  const fromValue =
    originalFrom === undefined ? undefined : unfoldedValue(originalFrom);
  const originalReplyTo = headers.find((h) => h.name === "reply-to");

  const out: string[] = [
    `From: ${buildFrom(fromValue, forwardingAddress)}`,
  ];
  if (originalReplyTo !== undefined) {
    out.push(...originalReplyTo.lines);
  } else if (fromValue !== undefined && fromValue !== "") {
    out.push(`Reply-To: ${fromValue}`);
  }
  out.push(`X-CourtPing-Forwarded: 1`);

  let subjectSeen = false;
  for (const header of headers) {
    if (DROPPED.has(header.name)) {
      continue;
    }
    if (suspectedSpam && header.name === "subject" && !subjectSeen) {
      subjectSeen = true;
      out.push(...prefixSubject(header));
      continue;
    }
    out.push(...header.lines);
  }
  if (suspectedSpam && !subjectSeen) {
    out.push(`Subject: ${SPAM_PREFIX}`);
  }

  const head = latin1Encode(out.join(eol) + eol + eol);
  const result = new Uint8Array(head.length + raw.length - bodyStart);
  result.set(head, 0);
  result.set(raw.subarray(bodyStart), head.length);
  return result;
}
