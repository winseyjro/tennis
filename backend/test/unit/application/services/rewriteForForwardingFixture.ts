// Shared helpers for the rewriteForForwarding tests (S16). They parse the rewritten message independently of the
// implementation: the header block is decoded as latin1 so every byte round-trips, and the body is compared as bytes.
export const FORWARDING_ADDRESS = "forwarding@courtping.net";

export interface ParsedMessage {
  /** Unfolded headers in order. `value` has no leading space and no line breaks. */
  readonly headers: readonly {
    readonly name: string;
    readonly value: string;
  }[];
  /** The header block exactly as it appears in the message, before the blank line. */
  readonly headerText: string;
  readonly body: Uint8Array;
}

export function bytesOf(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "latin1"));
}

export function textOf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("latin1");
}

/** Builds a message from header lines (each may hold folds written with the eol) and a body. */
export function messageOf(
  headerLines: readonly string[],
  body: Uint8Array | string,
  eol: "\r\n" | "\n",
): Uint8Array {
  const bodyBytes: Uint8Array = typeof body === "string" ? bytesOf(body) : body;
  const head: Uint8Array = bytesOf(
    headerLines.map((line: string) => line + eol).join("") + eol,
  );
  const out: Uint8Array = new Uint8Array(head.length + bodyBytes.length);
  out.set(head, 0);
  out.set(bodyBytes, head.length);
  return out;
}

/** Splits at the first blank line, whichever line ending the block uses. */
export function parseMessage(message: Uint8Array): ParsedMessage {
  const text: string = textOf(message);
  const crlf: number = text.indexOf("\r\n\r\n");
  const lf: number = text.indexOf("\n\n");
  let headerEnd: number;
  let separatorLength: number;
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    headerEnd = crlf;
    separatorLength = 4;
  } else if (lf !== -1) {
    headerEnd = lf;
    separatorLength = 2;
  } else {
    throw new Error("no blank line between headers and body");
  }
  const headerText: string = text.slice(0, headerEnd);
  const headers: { name: string; value: string }[] = [];
  for (const line of headerText.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length > 0) {
      const last: { name: string; value: string } = headers[
        headers.length - 1
      ] as { name: string; value: string };
      last.value = `${last.value} ${line.trim()}`;
      continue;
    }
    const colon: number = line.indexOf(":");
    headers.push({
      name: line.slice(0, colon),
      value: line.slice(colon + 1).trim(),
    });
  }
  return {
    headers,
    headerText,
    body: message.slice(headerEnd + separatorLength),
  };
}

export function headersNamed(
  parsed: ParsedMessage,
  name: string,
): readonly string[] {
  return parsed.headers
    .filter((h) => h.name.toLowerCase() === name.toLowerCase())
    .map((h) => h.value);
}
