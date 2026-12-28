import type { EmailSender, OutgoingEmail } from "../../application/ports/EmailSender";

/** Injected so the spacing can be tested on a manual clock (D7). */
export interface Pacing {
  /** 1,000 in production: the SES sandbox allows 1 email a second (Q7). */
  readonly minIntervalMs: number;
  /** `Date.now` in production. */
  readonly nowMs: () => number;
  /** A `setTimeout` wait in production. */
  readonly sleep: (ms: number) => Promise<void>;
}

/**
 * Starts each send at least `minIntervalMs` after the previous start, so one container stays under the SES send rate
 * (R6.12). It wraps the SES sender rather than living in NotifyUser, which shouldn't know about SES limits (D7).
 *
 * One instance per execution environment, built at cold start, so the spacing also holds across warm invocations.
 * The notifier handles records one after another, so `send` is never called concurrently. Two containers can still
 * send at the same moment; SES then throttles one, and the SDK retry or SQS absorbs it.
 */
export class PacedEmailSender implements EmailSender {
  private lastStartMs: number | undefined;

  constructor(
    private readonly inner: EmailSender,
    private readonly pacing: Pacing,
  ) { }

  async send(email: OutgoingEmail): Promise<string> {
    if (this.lastStartMs !== undefined) {
      const waitMs: number = this.lastStartMs + this.pacing.minIntervalMs - this.pacing.nowMs();
      if (waitMs > 0) await this.pacing.sleep(waitMs);
    }
    // Set before the call, so a send that fails still counts: SES saw the request and counted it against the rate.
    this.lastStartMs = this.pacing.nowMs();
    return this.inner.send(email);
  }
}
