export interface RawEmailStore {
  /** The raw RFC 822 bytes SES stored for this message. Rejects if they can't be read. */
  get(messageId: string): Promise<Uint8Array>;
}
