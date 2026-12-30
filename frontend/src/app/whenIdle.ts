// Runs work the first paint mustn't wait for, such as a public page's session check (S10 R30.4): in an idle period
// where the browser has requestIdleCallback, and after a short timer where it hasn't (Safari). Never synchronously.

/** A busy page still gets its session check within this long. */
const IDLE_TIMEOUT_MS: number = 2000;
/** Without requestIdleCallback: long enough to yield to the browser's paint, short enough not to be noticed. */
const FALLBACK_DELAY_MS: number = 50;

export function whenIdle(callback: () => void): void {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => callback(), { timeout: IDLE_TIMEOUT_MS });
    return;
  }
  window.setTimeout(callback, FALLBACK_DELAY_MS);
}
