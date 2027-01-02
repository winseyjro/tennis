import { SendEmailCommand, type SESv2Client } from "@aws-sdk/client-sesv2";
import type { RawEmailSender } from "../../application/ports/RawEmailSender";
import { describeSesError, EmailSendError } from "./SesEmailSender";

/**
 * Sends already-built RFC 822 bytes with SESv2 `Content.Raw` (S16 R4.3). No configuration set, so nothing here counts
 * as a Notifier email. Errors become an `EmailSendError` with addresses redacted and no cause (R4.6).
 */
export class SesRawEmailSender implements RawEmailSender {
  constructor(private readonly client: Pick<SESv2Client, "send">) { }

  async send(email: { readonly from: string; readonly to: string; readonly raw: Uint8Array }): Promise<void> {
    try {
      await this.client.send(
        new SendEmailCommand({
          FromEmailAddress: email.from,
          Destination: { ToAddresses: [email.to] },
          Content: { Raw: { Data: email.raw } },
        }),
      );
    } catch (error: unknown) {
      throw new EmailSendError(describeSesError(error));
    }
  }
}
