// Where the app goes after sign-in, given the `next` query parameter (S10 R13.4, D12). `redirectTarget(next)` returns
// `next` when it is a same-origin relative path and `/home` otherwise; `null` is URLSearchParams.get's answer when
// there is no `next`.
//
// Control characters are rejected as well as `//` and `/\` (your decision in task 8.3): the URL parser strips tab,
// LF and CR, so "/\t/evil.com" resolves to https://evil.com/, and React Router falls back to location.assign when
// pushState refuses a cross-origin URL.
import * as fc from "fast-check";
import { redirectTarget } from "../../src/app/redirect";
const ORIGIN: string = "https://courtping.net";
// eslint-disable-next-line no-control-regex -- the control characters are what R13.4 excludes
const CONTROL: RegExp = /[\u0000-\u001f\u007f]/;
/** R13.4's rule, written out once for the property's oracle. */
function isSameOriginPath(next: string): boolean {
  return next.startsWith("/") && next[1] !== "/" && next[1] !== "\\" && !CONTROL.test(next);
}
// The starts that matter to the rule, so every branch is hit in each run, followed by anything at all.
const prefix: fc.Arbitrary<string> = fc.constantFrom(
  "",
  "/",
  "//",
  "/\\",
  "\\",
  "\\/",
  "/\t/",
  "/\n/",
  "/\r\\",
  " /",
  "\t/",
  "/home",
  "/alerts?x=1",
  "https://evil.com",
  "javascript:",
  "home",
);
const pathCharacter: fc.Arbitrary<string> = fc.constantFrom("/", "\\", "?", "#", "=", "&", "%2F", ".", "a", "Z", "0");
const controlCharacter: fc.Arbitrary<string> = fc
  .oneof(fc.integer({ min: 0, max: 0x1f }), fc.constant(0x7f))
  .map((code: number) => String.fromCharCode(code));
const tail: fc.Arbitrary<string> = fc.string({
  unit: fc.oneof(
    { weight: 4, arbitrary: pathCharacter },
    { weight: 1, arbitrary: controlCharacter },
    { weight: 2, arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }) },
  ),
  maxLength: 12,
});
const next: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.tuple(prefix, tail).map(([start, rest]: [string, string]) => start + rest) },
  { weight: 1, arbitrary: fc.string({ unit: "binary" }) },
);
describe("R13.4 the sign-in redirect target", () => {
  // Feature: 10-frontend-app, Property 6: Redirect targets stay inside the app
  // **Validates: Requirements 13.4**
  it("Property 6: is next for a same-origin relative path and /home otherwise, and always stays on the origin", async () => {
    await fc.assert(
      fc.property(next, (value: string) => {
        const target: string = redirectTarget(value);
        expect(target).toBe(isSameOriginPath(value) ? value : "/home");
        // The point of the rule: whatever the browser makes of the target, it stays on the app's origin.
        expect(new URL(target, ORIGIN).origin).toBe(ORIGIN);
      }),
      { numRuns: 100 },
    );
  });
  it.each([
    ["/alerts", "/alerts"],
    ["/home?pause=1", "/home?pause=1"],
    ["/history?from=email#latest", "/history?from=email#latest"],
    ["/", "/"],
  ])("R13.4 keeps the same-origin path %j", (value: string, expected: string) => {
    expect(redirectTarget(value)).toBe(expected);
  });
  it.each([
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "https://evil.com/home",
    "javascript:alert(1)",
    "home",
    "",
    " /home",
    "/\t/evil.com",
    "/\n/evil.com",
    "/home\u0000",
  ])("R13.4 sends %j to /home", (value: string) => {
    expect(redirectTarget(value)).toBe("/home");
  });
  it("R13.4 sends a missing next to /home", () => {
    expect(redirectTarget(null)).toBe("/home");
    expect(redirectTarget(undefined)).toBe("/home");
  });
});
