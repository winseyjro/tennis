import { GetObjectCommand, type GetObjectCommandOutput, type S3Client } from "@aws-sdk/client-s3";
import type { RawEmailStore } from "../../application/ports/RawEmailStore";
import { describeSesError } from "../ses/SesEmailSender";

/**
 * Thrown when the raw message can't be read. It deliberately has no `cause`: SDK messages can name an address, and
 * Lambda's runtime and Powertools would serialise a cause into the logs (S16 R4.6).
 */
export class RawEmailReadError extends Error {
  override readonly name: string = "RawEmailReadError";
}

/** Reads the message SES's S3 action stored at `inbound/<messageId>` (S16 R4.3). */
export class S3RawEmailStore implements RawEmailStore {
  constructor(
    private readonly client: Pick<S3Client, "send">,
    private readonly bucket: string,
  ) { }

  async get(messageId: string): Promise<Uint8Array> {
    let response: GetObjectCommandOutput;
    try {
      response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: `inbound/${messageId}` }));
    } catch (error: unknown) {
      // describeSesError is a generic "<name>: <message>" redactor; it isn't SES-specific.
      throw new RawEmailReadError(describeSesError(error));
    }
    if (response.Body === undefined) {
      throw new RawEmailReadError("EmptyBody: S3 returned no body for the inbound message");
    }
    try {
      return await response.Body.transformToByteArray();
    } catch {
      // The reader's message is dropped, not redacted: it is a stream error with nothing the owner needs.
      throw new RawEmailReadError("BodyReadFailed: the inbound message body couldn't be read");
    }
  }
}
