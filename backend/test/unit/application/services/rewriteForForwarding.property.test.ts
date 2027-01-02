// S16 R5.4–R5.7: for generated header blocks and arbitrary body bytes, the rewrite leaves the body untouched, yields
// exactly one From ending in the Forwarding_Address and one Marker_Header, and drops every R5.4 header. The oracle is
// the fixture's parser, not the implementation.
import * as fc from "fast-check";
import { rewriteForForwarding } from "../../../../src/application/services/rewriteForForwarding";
import {
  FORWARDING_ADDRESS,
  headersNamed,
  messageOf,
  parseMessage,
  type ParsedMessage,
} from "./rewriteForForwardingFixture";

const RUNS = 200;
const REMOVED: readonly string[] = [
  "Return-Path",
  "Sender",
  "DKIM-Signature",
  "Message-ID",
];
const NAMES: readonly string[] = [
  ...REMOVED,
  "From",
  "Reply-To",
  "To",
  "Cc",
  "Date",
  "Subject",
  "Content-Type",
  "X-CourtPing-Forwarded",
  "X-Other",
];

// Random letter case per character, so the case-insensitive match is exercised.
const nameArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...NAMES),
    fc.iterator(fc.boolean(), { minLength: Number.POSITIVE_INFINITY }),
  )
  .map(([name, flips]) => {
    return [...name]
      .map((c: string) =>
        flips.next().value === true ? c.toUpperCase() : c.toLowerCase(),
      )
      .join("");
  });

// Printable ASCII with no line break and no leading space, so a value can't start a fold by accident.
const valueArb: fc.Arbitrary<string> = fc.stringMatching(/^[!-~][ -~]{0,40}$/);

const headerArb = (eol: string): fc.Arbitrary<string> =>
  fc
    .tuple(
      nameArb,
      valueArb,
      fc.array(fc.stringMatching(/^[ \t][ -~]{1,30}$/), { maxLength: 2 }),
    )
    .map(([name, value, folds]) => [`${name}: ${value}`, ...folds].join(eol));

const caseArb = fc.record({
  eol: fc.constantFrom("\r\n" as const, "\n" as const),
  body: fc.uint8Array({ maxLength: 300 }),
  spam: fc.boolean(),
  // At least one header, so the block is never empty.
  headers: fc.array(headerArb("\n"), { minLength: 1, maxLength: 12 }),
});

describe("S16 R5.4–R5.7 the rewrite keeps the body and leaves one From and one Marker_Header", () => {
  it("holds for generated header blocks and arbitrary body bytes", async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        // Folds are generated with LF; split them so messageOf writes every line break in the case's own style.
        const lines: string[] = c.headers.flatMap((h: string) =>
          h.split(/\r?\n/),
        );
        const out: Uint8Array = rewriteForForwarding(
          messageOf(lines, c.body, c.eol),
          {
            suspectedSpam: c.spam,
            forwardingAddress: FORWARDING_ADDRESS,
          },
        );
        const parsed: ParsedMessage = parseMessage(out);

        expect(Array.from(parsed.body)).toEqual(Array.from(c.body));
        const from: readonly string[] = headersNamed(parsed, "From");
        expect(from).toHaveLength(1);
        expect(from[0]).toMatch(new RegExp(`<${FORWARDING_ADDRESS}>$`));
        expect(headersNamed(parsed, "X-CourtPing-Forwarded")).toEqual(["1"]);
        expect(headersNamed(parsed, "Reply-To").length).toBeLessThanOrEqual(1);
        for (const name of REMOVED) {
          expect(headersNamed(parsed, name)).toEqual([]);
        }
      }),
      { numRuns: RUNS },
    );
  });
});
