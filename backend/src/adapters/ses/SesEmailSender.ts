import { SendEmailCommand, type SendEmailCommandOutput, type SESv2Client } from "@aws-sdk/client-sesv2";
import { type EmailSender, type OutgoingEmail, PermanentEmailRejection } from "../../application/ports/EmailSender";

/**
 * `senderAddress` and `configurationSetName` come from the Notifier's environment, parsed once at cold start (R8.4).
 * `senderName` is the display name, a constant in the composition root (S13 D19). It must not contain `"` or `\`,
 * because it is sent as a quoted string without escaping.
 */
export interface SesEmailSenderConfig {
  readonly senderAddress: string;
  readonly senderName: string;
  readonly configurationSetName: string;
}

/**
 * Thrown when SES doesn't accept an email for any reason but a permanent rejection, so the send may be retried. It
 * deliberately has no `cause`: SES messages can name the recipient, and Lambda's runtime and Powertools would
 * serialise a cause into the logs (D18).
 */
export class EmailSendError extends Error {
  // The notifier's error log shows the name; without this it would read "Error".
  override readonly name: string = "EmailSendError";
}

/**
 * Matches anything shaped like an email address. It is deliberately loose (no TLD or local-part rules), because a
 * missed address leaks personal data into the logs while an over-eager match only hides a word. `'` is allowed before
 * the `@` because RFC 5322 permits it in local parts (o'brien@example.com); the cost is that an opening single quote
 * around an address is swallowed into the redaction, which is acceptable.
 */
const EMAIL_ADDRESS: RegExp = /[^\s<>()",;:@]+@[^\s<>()"',;:@]+/g;
const REDACTED_ADDRESS: string = "<address>";

/** The only SES error code treated as permanent (S13 D12). */
const PERMANENT_REJECTION_NAME: string = "MessageRejected";

/**
 * The EmailSender port on SESv2. `client` is anything with SESv2Client's `send`, so tests pass a recording client
 * instead of an SDK mock. The client's own standard retry stays on, so a throttled send is retried within the
 * invocation before SQS retries the record (D19).
 */
export class SesEmailSender implements EmailSender {
  constructor(
    private readonly client: Pick<SESv2Client, "send">,
    private readonly config: SesEmailSenderConfig,
  ) { }

  async send(email: OutgoingEmail): Promise<string> {
    let response: SendEmailCommandOutput;
    try {
      response = await this.client.send(
        new SendEmailCommand({
          // Quoted, so a name with a space or punctuation stays one display name. The address stays bare in the
          // config, because it is also the IAM grant's ses:FromAddress value (S13 D19).
          FromEmailAddress: `"${this.config.senderName}" <${this.config.senderAddress}>`,
          Destination: { ToAddresses: [email.to] },
          Content: {
            Simple: {
              Subject: { Data: email.subject, Charset: "UTF-8" },
              Body: {
                Text: { Data: email.text, Charset: "UTF-8" },
                Html: { Data: email.html, Charset: "UTF-8" },
              },
            },
          },
          ConfigurationSetName: this.config.configurationSetName,
        }),
      );
    } catch (error: unknown) {
      // By name, not by the SDK's MessageRejected class: the client builds a generic SESv2ServiceException for a code
      // it has no class for, and the name is SES's error code either way (S13 D12). MessageRejected is SES refusing
      // this one email; every other error is account-wide or transient, so it keeps the retry and DLQ path.
      const description: string = describeSesError(error);
      if (error instanceof Error && error.name === PERMANENT_REJECTION_NAME) {
        throw new PermanentEmailRejection(description);
      }
      throw new EmailSendError(description);
    }
    // Without a MessageId the notification can't be recorded against the email (AP-08), so treat it as not sent.
    if (response.MessageId === undefined || response.MessageId === "") {
      throw new EmailSendError("MissingMessageId: SES returned no MessageId for the SendEmail call");
    }
    return response.MessageId;
  }
}

/** "<name>: <message>" of the SES error, with every email address replaced by "<address>" (D18). */
export function describeSesError(error: unknown): string {
  const description: string =
    error instanceof Error ? `${error.name}: ${error.message}` : `UnknownError: ${String(error)}`;
  // The whole line is redacted, name included, so nothing SES puts in either part can carry an address through.
  return description.replace(EMAIL_ADDRESS, REDACTED_ADDRESS);
}
