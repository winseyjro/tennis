import {
  SendEmailCommand,
  SESv2Client,
  SESv2ServiceException,
  type SendEmailCommandInput,
} from "@aws-sdk/client-sesv2";
import { EmailSendError } from "../../../../src/adapters/ses/SesEmailSender";
import { SesRawEmailSender } from "../../../../src/adapters/ses/SesRawEmailSender";
const FROM: string = "forwarding@courtping.net";
const FORWARD_TO: string = "owner@example.com";
const RAW: Uint8Array = new TextEncoder().encode("From: a@b.example\r\nSubject: hi\r\n\r\nbody \u00e9");
/** Answers one SendEmail call, or rejects by returning an Error. */
type Reply = () => Error | undefined;
interface RecordingSes {
  readonly client: SESv2Client;
  readonly inputs: SendEmailCommandInput[];
  readonly commands: string[];
}
/** A real SESv2Client whose `send` is replaced by a recorder, as in SesEmailSender.test.ts. */
function recordingSes(reply: Reply = () => undefined): RecordingSes {
  const client: SESv2Client = new SESv2Client({
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:9",
    credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
  });
  const inputs: SendEmailCommandInput[] = [];
  const commands: string[] = [];
  const send = async (command: object): Promise<Record<string, unknown>> => {
    commands.push(command.constructor.name);
    if (!(command instanceof SendEmailCommand)) throw new Error(`Unexpected ${command.constructor.name}`);
    inputs.push({ ...command.input });
    const failure: Error | undefined = reply();
    if (failure !== undefined) throw failure;
    return { $metadata: {}, MessageId: "0102019-accepted-000000" };
  };
  Object.assign(client, { send });
  return { client, inputs, commands };
}
describe("S16 R4.3 SesRawEmailSender sends the raw bytes in one SendEmail call", () => {
  it("sets FromEmailAddress, Destination.ToAddresses = [to] and Content.Raw.Data, and no ConfigurationSetName", async () => {
    const { client, inputs, commands } = recordingSes();
    await new SesRawEmailSender(client).send({ from: FROM, to: FORWARD_TO, raw: RAW });
    expect(commands).toEqual(["SendEmailCommand"]);
    // toStrictEqual, so an extra field (ConfigurationSetName, ReplyToAddresses, ...) fails, even as undefined.
    expect(inputs).toStrictEqual([
      {
        FromEmailAddress: FROM,
        Destination: { ToAddresses: [FORWARD_TO] },
        Content: { Raw: { Data: RAW } },
      },
    ]);
  });
  it("sends the bytes as they are", async () => {
    const { client, inputs } = recordingSes();
    await new SesRawEmailSender(client).send({ from: FROM, to: FORWARD_TO, raw: RAW });
    expect(Array.from(inputs[0]?.Content?.Raw?.Data ?? [])).toEqual(Array.from(RAW));
  });
});
describe("S16 R4.5 SesRawEmailSender rethrows send failures as EmailSendError with no address and no cause", () => {
  it("names the SES error, replaces addresses with <address> and sets no cause", async () => {
    const denied: SESv2ServiceException = new SESv2ServiceException({
      name: "AccessDeniedException",
      message: `Not authorized to send to ${FORWARD_TO}`,
      $fault: "client",
      $metadata: {},
    });
    const { client } = recordingSes(() => denied);
    const error: unknown = await new SesRawEmailSender(client)
      .send({ from: FROM, to: FORWARD_TO, raw: RAW })
      .then(
        () => {
          throw new Error("Expected the send to reject");
        },
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).name).toBe("EmailSendError");
    expect((error as Error).message).toBe("AccessDeniedException: Not authorized to send to <address>");
    expect((error as Error).cause).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(error, "cause")).toBe(false);
  });
});
