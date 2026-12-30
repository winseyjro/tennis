/** A composed email (EmailComposer's output), ready for the provider. */
export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * The provider refused this email for good, so sending the same email again won't succeed (S13 D12). It lives in the
 * port so NotifyUser can tell it apart without importing an adapter. Its message must already be safe to log: the
 * adapter puts no recipient address and no `cause` on it (S06 D18).
 */
export class PermanentEmailRejection extends Error {
  // The notifier's logs show the name; without this it would read "Error".
  override readonly name: string = "PermanentEmailRejection";
}

export interface EmailSender {
  /**
   * Resolves to the provider's message ID, which NotifyUser records with the notification (AP-08). The sender address
   * is adapter configuration (S06), so it isn't part of the port.
   *
   * Rejects with PermanentEmailRejection when the provider refuses this one email for good: NotifyUser records it as
   * `failed` and doesn't retry. Any other rejection means the email wasn't accepted but a later attempt might be (for
   * example throttling, or a paused or misconfigured account), so NotifyUser rethrows it and SQS retries the record.
   */
  send(email: OutgoingEmail): Promise<string>;
}
