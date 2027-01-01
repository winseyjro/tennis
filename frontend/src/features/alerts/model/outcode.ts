// parseOutcode turns what a Player types into an Outward_Code, or says it isn't a postcode (S17 D3, R4.1, R4.2). It
// doesn't look the code up: the table arrives in task 5.

/** Longest full postcode with its space ("EC1A 1BB"); anything longer is not one, so we skip the regex (R4.2). */
const MAX_LENGTH = 8;

// Outward code: 1-2 letters, 1-2 digits, an optional letter (A9, A99, A9A, AA9, AA99, AA9A). The inward part is a digit
// and two letters. The space between them is optional because people leave it out ("sw49an").
const POSTCODE = /^([A-Z]{1,2}\d{1,2}[A-Z]?)(?: ?\d[A-Z]{2})?$/;

/** The upper-case Outward_Code of a postcode or outward code in any case, or undefined if the input isn't one. */
export function parseOutcode(input: string): string | undefined {
  const typed: string = input.trim().toUpperCase();
  if (typed.length > MAX_LENGTH) return undefined;
  return POSTCODE.exec(typed)?.[1];
}
