import type { EmailSender, OutgoingEmail } from "../../src/application/ports/EmailSender";

export interface RecordingEmailSenderOptions {
  /** Shared with other fakes, so a test can check the order of calls across them (for example send before record). */
  readonly journal?: string[];
}

/**
 * An EmailSender that records every accepted email and resolves to msg-1, msg-2, … in acceptance order, so `sent[i]`
 * always pairs with `msg-${i + 1}`. `failNext` makes the next send reject, as SES does when it refuses an email.
 */
export class RecordingEmailSender implements EmailSender {
  readonly sent: OutgoingEmail[] = [];
  private readonly journal: string[];
  // A flag beside the value, because the failure may be any value, including undefined.
  private pendingFailure: { readonly error: unknown } | undefined;

  constructor(options: RecordingEmailSenderOptions = {}) {
    this.journal = options.journal ?? [];
  }

  /** The next send rejects with exactly `error` and records nothing; later sends are accepted again. */
  failNext(error: unknown): void {
    this.pendingFailure = { error };
  }

  // Not `async`, so the journal entry is pushed at call time. A rejected send is journalled too: the call was made.
  send(email: OutgoingEmail): Promise<string> {
    this.journal.push(`send ${email.to}`);
    const failure: { readonly error: unknown } | undefined = this.pendingFailure;
    if (failure !== undefined) {
      this.pendingFailure = undefined;
      // The caller chose the rejection value; it is passed on unchanged, Error or not.
      return Promise.reject(failure.error);
    }
    this.sent.push(email);
    return Promise.resolve(`msg-${this.sent.length}`);
  }
}
