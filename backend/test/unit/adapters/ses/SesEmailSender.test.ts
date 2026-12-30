import {
  MessageRejected,
  SendEmailCommand,
  SESv2Client,
  SESv2ServiceException,
  type SendEmailCommandInput,
  type SendEmailCommandOutput,
} from "@aws-sdk/client-sesv2";
import { EmailSendError, SesEmailSender } from "../../../../src/adapters/ses/SesEmailSender";
import { type OutgoingEmail, PermanentEmailRejection } from "../../../../src/application/ports/EmailSender";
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
// S13 D19: the display name composition/notifyUser.ts passes.
const SENDER_NAME: string = "CourtPing";
const CONFIGURATION_SET: string = "test-configuration-set";
const RECIPIENT: string = "alice@example.com";
const NOT_VERIFIED: string =
  "Email address is not verified. The following identities failed the check in region EU-WEST-2: alice@example.com";

type SendOutputShape = Omit<SendEmailCommandOutput, "$metadata">;

/** Makes the recorder throw `value` as it is, for a rejection that isn't an Error. */
class Thrown {
  constructor(readonly value: unknown) { }
}

/** Answers one SendEmail call, or rejects by returning an Error (or a Thrown wrapping any other value). */
type Reply = () => SendOutputShape | Error | Thrown;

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
    const result: SendOutputShape | Error | Thrown = reply();
    if (result instanceof Error) throw result;
    if (result instanceof Thrown) throw result.value;
    return { $metadata: {}, ...result };
  };
  Object.assign(client, { send });
  return { client, inputs, commands };
}

function sender(client: SESv2Client): SesEmailSender {
  return new SesEmailSender(client, {
    senderAddress: SENDER_ADDRESS,
    senderName: SENDER_NAME,
    configurationSetName: CONFIGURATION_SET,
  });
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
  return new EmailComposer(new CourtCatalogue(COURTS), "https://dev.courtping.net").compose(recipient, [slot]);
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
        // S13 R7.6: the display name in double quotes, then the sender address.
        FromEmailAddress: `"${SENDER_NAME}" <${SENDER_ADDRESS}>`,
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

describe("S13 R7.6 SesEmailSender sends from \"CourtPing\" <senderAddress>", () => {
  it("sets FromEmailAddress to the quoted display name and the bare sender address", async () => {
    const { client, inputs } = recordingSes();
    await sender(client).send(oneSlotEmail());
    expect(inputs.map((input: SendEmailCommandInput) => input.FromEmailAddress)).toEqual([
      '"CourtPing" <alerts@mail.test.example>',
    ]);
  });

  it("takes the name and the address from its config", async () => {
    const { client, inputs } = recordingSes();
    await new SesEmailSender(client, {
      senderAddress: "notify@mail.other.example",
      senderName: "Other Name",
      configurationSetName: CONFIGURATION_SET,
    }).send(oneSlotEmail());
    expect(inputs.map((input: SendEmailCommandInput) => input.FromEmailAddress)).toEqual([
      '"Other Name" <notify@mail.other.example>',
    ]);
  });
});

describe("R8.2 SesEmailSender resolves to the MessageId SES returns", () => {
  it("returns the response's MessageId", async () => {
    const { client } = recordingSes([() => ({ MessageId: "0102019abc-def0-000000" })]);
    await expect(sender(client).send(oneSlotEmail())).resolves.toBe("0102019abc-def0-000000");
  });
});

/** An SDK error as the client throws it for an error code it has no class for. */
function sesError(name: string, message: string): SESv2ServiceException {
  return new SESv2ServiceException({ name, message, $fault: "client", $metadata: {} });
}

describe("R8.3 / D18 SesEmailSender throws EmailSendError with no address and no cause", () => {
  // S13 R4.1 moved MessageRejected, SES's not-verified refusal, to PermanentEmailRejection, so this case uses an
  // error that is still retried and whose message names the recipient.
  it("turns an SES error that names an address into an EmailSendError naming the SES error, with <address> for the address", async () => {
    const denied: SESv2ServiceException = sesError(
      "AccessDeniedException",
      `Not authorized to perform ses:SendEmail on resource arn:aws:ses:eu-west-2:111122223333:identity/${RECIPIENT}`,
    );
    const { client } = recordingSes([() => denied]);
    const error: unknown = await rejectionOf(sender(client).send(oneSlotEmail()));
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).name).toBe("EmailSendError");
    expect((error as Error).message).toBe(
      "AccessDeniedException: Not authorized to perform ses:SendEmail on resource " +
      "arn:aws:ses:eu-west-2:111122223333:<address>",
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

const REDACTED_NOT_VERIFIED: string =
  "MessageRejected: Email address is not verified. The following identities failed the check in region " +
  "EU-WEST-2: <address>";

describe("S13 R4.1 SesEmailSender throws PermanentEmailRejection for MessageRejected, redacted and with no cause", () => {
  it.each([
    ["the SDK's MessageRejected class", (): Error => new MessageRejected({ message: NOT_VERIFIED, $metadata: {} })],
    // Classified by name (D12), so an SDK error that isn't the MessageRejected class but carries its name counts too.
    ["an SDK error named MessageRejected", (): Error => sesError("MessageRejected", NOT_VERIFIED)],
  ])("%s", async (_label: string, rejection: () => Error) => {
    const { client } = recordingSes([rejection]);
    const error: unknown = await rejectionOf(sender(client).send(oneSlotEmail()));
    expect(error).toBeInstanceOf(PermanentEmailRejection);
    expect(error).not.toBeInstanceOf(EmailSendError);
    expect((error as Error).name).toBe("PermanentEmailRejection");
    expect((error as Error).message).toBe(REDACTED_NOT_VERIFIED);
    expect((error as Error).message).not.toContain(RECIPIENT);
    expectNoCause(error);
  });
});

describe("S13 R4.2 SesEmailSender keeps every other send error an EmailSendError", () => {
  // Account-wide errors that dropping one user's email can't fix, so they keep the retry and DLQ path (D12).
  it.each(["ThrottlingException", "AccessDeniedException", "AccountSuspendedException", "SendingPausedException"])(
    "%s",
    async (name: string) => {
      const { client } = recordingSes([() => sesError(name, `Sending to ${RECIPIENT} was refused`)]);
      const error: unknown = await rejectionOf(sender(client).send(oneSlotEmail()));
      // The name and class together rule out a PermanentEmailRejection, which is neither.
      expect(error).toBeInstanceOf(EmailSendError);
      expect((error as Error).name).toBe("EmailSendError");
      expect((error as Error).message).toBe(`${name}: Sending to <address> was refused`);
      expectNoCause(error);
    },
  );

  it("a rejection that isn't an Error, even one that reads like MessageRejected", async () => {
    const { client } = recordingSes([() => new Thrown(`MessageRejected: ${NOT_VERIFIED}`)]);
    const error: unknown = await rejectionOf(sender(client).send(oneSlotEmail()));
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).name).toBe("EmailSendError");
    expect((error as Error).message).toBe(`UnknownError: ${REDACTED_NOT_VERIFIED}`);
    expectNoCause(error);
  });
});
