/** A composed email (EmailComposer's output), ready for the provider. */
export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export interface EmailSender {
  /**
   * Resolves to the provider's message ID, which NotifyUser records with the notification (AP-08); throws when the
   * email isn't accepted. The sender address is adapter configuration (S06), so it isn't part of the port.
   */
  send(email: OutgoingEmail): Promise<string>;
}
