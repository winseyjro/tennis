// Where the app goes after sign-in, given the `next` query parameter (S10 R13.4, D12, Property 6).
//
// Only a same-origin relative path is kept. "//host" and "/\host" are protocol-relative URLs to another site, and
// control characters are refused too: the URL parser strips tab, LF and CR, so "/\t/evil.com" resolves to
// https://evil.com/, and React Router falls back to location.assign when pushState refuses a cross-origin URL.
const DEFAULT_TARGET: string = "/home";

// eslint-disable-next-line no-control-regex -- the control characters are what R13.4 excludes
const CONTROL_CHARACTER: RegExp = /[\u0000-\u001f\u007f]/;

/** `next` when it is a same-origin relative path, otherwise /home. null and undefined are "no next". */
export function redirectTarget(next: string | null | undefined): string {
  if (next === null || next === undefined) return DEFAULT_TARGET;
  if (!next.startsWith("/")) return DEFAULT_TARGET;
  if (next[1] === "/" || next[1] === "\\") return DEFAULT_TARGET;
  if (CONTROL_CHARACTER.test(next)) return DEFAULT_TARGET;
  return next;
}
