export interface RawEmailSender {
  /** Sends already-built RFC 822 bytes as they are. Rejects if the provider doesn't accept them. */
  send(email: {
    readonly from: string;
    readonly to: string;
    readonly raw: Uint8Array;
  }): Promise<void>;
}
