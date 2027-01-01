// parseOutcode turns what a Player types into an Outward_Code, or says it isn't a postcode (S17 D3, R4.1, R4.2). It
// doesn't look the code up: the table arrives in task 5.
import * as fc from "fast-check";
import { parseOutcode } from "../../../../src/features/alerts/model/outcode";

const LETTERS: string = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const letterArb: fc.Arbitrary<string> = fc.constantFrom(...LETTERS.split(""));
const digitArb: fc.Arbitrary<string> = fc.integer({ min: 0, max: 9 }).map(String);

/** Every UK outward-code shape: A9, A99, A9A, AA9, AA99, AA9A. */
const outcodeArb: fc.Arbitrary<string> = fc
  .tuple(
    letterArb,
    fc.option(letterArb, { nil: "" }),
    digitArb,
    fc.option(digitArb, { nil: "" }),
    fc.option(letterArb, { nil: "" }),
  )
  .map(([a, b, d1, d2, tail]: [string, string, string, string, string]) =>
    // A trailing letter only follows a single digit with one or two area letters (W1A, EC1A); keep the shapes real.
    d2 === "" ? `${a}${b}${d1}${tail}` : `${a}${b}${d1}${d2}`,
  );

/** The inward part: a digit and two letters. */
const inwardArb: fc.Arbitrary<string> = fc.tuple(digitArb, letterArb, letterArb).map(([d, x, y]: [string, string, string]) => `${d}${x}${y}`);

/** Random upper, lower or mixed case, so every case is covered. */
const caseArb: fc.Arbitrary<(s: string) => string> = fc.constantFrom(
  (s: string) => s.toUpperCase(),
  (s: string) => s.toLowerCase(),
  (s: string) => [...s].map((c: string, i: number) => (i % 2 === 0 ? c.toUpperCase() : c.toLowerCase())).join(""),
);

describe("S17 R4.1 parseOutcode accepts postcodes and outward codes", () => {
  it.each([
    ["sw49an", "SW4"],
    ["SW4 9AN", "SW4"],
    ["sw4", "SW4"],
    ["E8", "E8"],
    ["w1a 1aa", "W1A"],
    ["EC1A1BB", "EC1A"],
    ["n7 8xx", "N7"],
  ])("gives the Outward_Code of %p as %p", (input: string, expected: string) => {
    expect(parseOutcode(input)).toBe(expected);
  });

  // **Validates: Requirements 4.1**
  it("returns the upper-case Outward_Code of a full postcode, with or without a space, in any case", async () => {
    await fc.assert(
      fc.property(outcodeArb, inwardArb, fc.boolean(), caseArb, (outcode: string, inward: string, spaced: boolean, recase) => {
        const typed: string = recase(spaced ? `${outcode} ${inward}` : `${outcode}${inward}`);
        expect(parseOutcode(typed)).toBe(outcode);
      }),
    );
  });

  // **Validates: Requirements 4.1**
  it("returns the upper-case code for an Outward_Code alone, in any case", async () => {
    await fc.assert(
      fc.property(outcodeArb, caseArb, (outcode: string, recase) => {
        expect(parseOutcode(recase(outcode))).toBe(outcode);
      }),
    );
  });
});

describe("S17 R4.2 parseOutcode rejects what isn't a postcode", () => {
  it.each(["park", "Highbury", "islington", "e", "", "   ", "12345", "SW4 9", "SW4 9ANN", "hello world", "N7!"])(
    "returns undefined for %p",
    (input: string) => {
      expect(parseOutcode(input)).toBeUndefined();
    },
  );

  // **Validates: Requirements 4.2**
  it("returns undefined for any input over 8 characters, even one that starts like a postcode", async () => {
    await fc.assert(
      fc.property(outcodeArb, inwardArb, fc.stringMatching(/^[A-Za-z0-9]{1,12}$/), (outcode: string, inward: string, extra: string) => {
        const typed: string = `${outcode} ${inward}${extra}`;
        fc.pre(typed.length > 8);
        expect(parseOutcode(typed)).toBeUndefined();
      }),
    );
  });

  // **Validates: Requirements 4.2**
  it("returns undefined for a lower-case word of 3 or more letters and no digit", async () => {
    await fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{3,12}$/), (word: string) => {
        expect(parseOutcode(word)).toBeUndefined();
      }),
    );
  });
});
