import {
  MessageRejected,
  SendEmailCommand,
  SESv2Client,
  type SendEmailCommandInput,
  type SendEmailCommandOutput,
} from "@aws-sdk/client-sesv2";
import { EmailSendError, SesEmailSender } from "../../../../src/adapters/ses/SesEmailSender";
import type { OutgoingEmail } from "../../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";

// Test values, not the stage config, so the test doesn't change meaning when a stage's sender changes.
const SENDER_ADDRESS: string = "alerts@mail.test.example";
const CONFIGURATION_SET: string = "test-configuration-set";
const RECIPIENT: string = "alice@example.com";
const NOT_VERIFIED: string =
  "Email address is not verified. The following identities failed the check in region EU-WEST-2: alice@example.com";

type SendOutputShape = Omit<SendEmailCommandOutput, "$metadata">;
/** Answers one SendEmail call, or rejects by returning an Error. */
type Reply = () => SendOutputShape | Error;

interface RecordingSes {
  readonly client: SESv2Client;
  /** The input of each SendEmail call, in order. */
  readonly inputs: SendEmailCommandInput[];
  /** The class name of every command sent, so a stray command shows up. */
  readonly commands: string[];
}

/**
 * A real SESv2Client whose `send` is replaced by a recorder, as in SqsCourtCheckQueue.test.ts: the adapter's
 * `Pick<SESv2Client, "send">` needs no cast, and no request is built or sent. The endpoint and credentials are fake in
 * case anything bypassed the recorder. When `replies` run out, every later call is accepted with a fixed MessageId.
 */
function recordingSes(replies: readonly Reply[] = []): RecordingSes {
  const client: SESv2Client = new SESv2Client({
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:9",
    credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
  });
  const inputs: SendEmailCommandInput[] = [];
  const commands: string[] = [];
  const pending: Reply[] = [...replies];
  const send = async (command: object): Promise<Record<string, unknown>> => {
    commands.push(command.constructor.name);
    if (!(command instanceof SendEmailCommand)) throw new Error(`Unexpected ${command.constructor.name}`);
    // A copy, so the assertions see what was sent even if the adapter reuses its input objects.
    inputs.push(structuredClone(command.input));
    const reply: Reply = pending.shift() ?? (() => ({ MessageId: "0102019-accepted-000000" }));
    const result: SendOutputShape | Error = reply();
    if (result instanceof Error) throw result;
    return { $metadata: {}, ...result };
  };
  Object.assign(client, { send });
  return { client, inputs, commands };
}

function sender(client: SESv2Client): SesEmailSender {
  return new SesEmailSender(client, { senderAddress: SENDER_ADDRESS, configurationSetName: CONFIGURATION_SET });
}

/** The golden `one-slot` case's inputs: Alice, tennis-court-outdoor, 2027-01-05 18:00, £12.85, 1 space. */
function oneSlotEmail(): OutgoingEmail {
  const recipient: Preferences = Preferences.restore({
    userId: UserId.of("26b2f2d4-3061-7064-fe0d-4070e68b3de3"),
    email: RECIPIENT,
    name: "Alice",
    courts: [CourtId.of("tennis-court-outdoor")],
    windows: [DayTimeWindow.of({ day: 2, hourStart: 18, hourEnd: 20 })],
    active: true,
  });
  const slot: CourtSlot = CourtSlot.create({
    id: SlotId.of(CourtId.of("tennis-court-outdoor"), LondonDate.parse("2027-01-05"), "18:00"),
    isOpen: true,
    spaces: 1,
    costPence: 1285,
    bookingUrl: "https://bookings.better.org.uk/location/islington-tennis-centre/tennis-court-outdoor/2027-01-05/by-time/slot/18:00-19:00",
  });
  return new EmailComposer(new CourtCatalogue(COURTS)).compose(recipient, [slot]);
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("Expected the send to reject");
    },
    (error: unknown) => error,
  );
}

function expectNoCause(error: unknown): void {
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).cause).toBeUndefined();
  expect(Object.prototype.hasOwnProperty.call(error, "cause")).toBe(false);
}

describe("R8.1 SesEmailSender sends one SendEmail call with exactly the composed email", () => {
  it("sends the one-slot email from the sender address to the recipient only, in UTF-8, with the configuration set", async () => {
    const { client, inputs, commands } = recordingSes();
    const email: OutgoingEmail = oneSlotEmail();
    await sender(client).send(email);
    expect(commands).toEqual(["SendEmailCommand"]);
    // toStrictEqual, so an extra field (ReplyToAddresses, EmailTags, ListManagementOptions,
    // FromEmailAddressIdentityArn) fails the test, even if set to undefined.
    expect(inputs).toStrictEqual([
      {
        FromEmailAddress: SENDER_ADDRESS,
        Destination: { ToAddresses: [RECIPIENT] },
        Content: {
          Simple: {
            Subject: { Data: email.subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: email.text, Charset: "UTF-8" },
              Html: { Data: email.html, Charset: "UTF-8" },
            },
          },
        },
        ConfigurationSetName: CONFIGURATION_SET,
      },
    ]);
  });
});

describe("R8.2 SesEmailSender resolves to the MessageId SES returns", () => {
  it("returns the response's MessageId", async () => {
    const { client } = recordingSes([() => ({ MessageId: "0102019abc-def0-000000" })]);
    await expect(sender(client).send(oneSlotEmail())).resolves.toBe("0102019abc-def0-000000");
  });
});

describe("R8.3 / D18 SesEmailSender throws EmailSendError with no address and no cause", () => {
  it("turns SES's not-verified rejection into an EmailSendError naming the SES error, with <address> for the address", async () => {
    const rejection: MessageRejected = new MessageRejected({ message: NOT_VERIFIED, $metadata: {} });
    const { client } = recordingSes([() => rejection]);
    const error: unknown = await rejectionOf(sender(client).send(oneSlotEmail()));
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).name).toBe("EmailSendError");
    expect((error as Error).message).toBe(
      "MessageRejected: Email address is not verified. The following identities failed the check in region " +
        "EU-WEST-2: <address>",
    );
    expect((error as Error).message).not.toContain(RECIPIENT);
    expectNoCause(error);
  });

  it("throws an EmailSendError when the response has no MessageId", async () => {
    const { client } = recordingSes([() => ({})]);
    const error: unknown = await rejectionOf(sender(client).send(oneSlotEmail()));
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).name).toBe("EmailSendError");
    expect((error as Error).message).not.toContain(RECIPIENT);
    expectNoCause(error);
  });
});
