// Feature: 06-matching-and-notification, Property 3: The SES adapter sends exactly the composed email and never leaks an address in an error
// **Validates: Requirements 8.1, 8.2, 8.3**
//
// SesEmailSender.test.ts pins the one-slot email and SES's real not-verified message. This test covers any email,
// any configuration and any SES outcome: the SendEmail input must be exactly the R8.1 mapping, an accepted send
// resolves to the MessageId, and a failed one rejects with an EmailSendError that names the SES error and holds none
// of the addresses from the input or the SES message (D18). Since S13 (R4.1, R4.2) an SES error named
// MessageRejected rejects with a PermanentEmailRejection instead, held to the same message rules.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import {
  SendEmailCommand,
  SESv2Client,
  SESv2ServiceException,
  type SendEmailCommandInput,
  type SendEmailCommandOutput,
} from "@aws-sdk/client-sesv2";
import { EmailSendError, SesEmailSender, type SesEmailSenderConfig } from "../../../../src/adapters/ses/SesEmailSender";
import { type OutgoingEmail, PermanentEmailRejection } from "../../../../src/application/ports/EmailSender";

const RUNS = 100;

type SendOutputShape = Omit<SendEmailCommandOutput, "$metadata">;

interface Accepted {
  readonly kind: "accepted";
  readonly messageId: string;
}
/** A piece of the SES error message: free text, a generated address, or the email's own recipient. */
type Fragment =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "address"; readonly value: string }
  | { readonly kind: "recipient" };
interface Rejected {
  readonly kind: "rejected";
  readonly errorName: string;
  readonly fragments: readonly Fragment[];
}
interface MissingMessageId {
  readonly kind: "missing";
  readonly response: SendOutputShape;
}
type Outcome = Accepted | Rejected | MissingMessageId;

interface Scenario {
  readonly email: OutgoingEmail;
  readonly config: SesEmailSenderConfig;
  readonly outcome: Outcome;
}

interface RecordingSes {
  readonly client: SESv2Client;
  readonly inputs: SendEmailCommandInput[];
  readonly commands: string[];
}

/**
 * As in SesEmailSender.test.ts: a real SESv2Client whose `send` is replaced by a recorder, answering every call with
 * `reply`. The endpoint and credentials are fake in case anything bypassed the recorder.
 */
function recordingSes(reply: () => SendOutputShape | Error): RecordingSes {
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
    inputs.push(structuredClone(command.input));
    const result: SendOutputShape | Error = reply();
    if (result instanceof Error) throw result;
    return { $metadata: {}, ...result };
  };
  Object.assign(client, { send });
  return { client, inputs, commands };
}

// Any grapheme, with the five characters EmailComposer escapes made common.
const textArb: fc.Arbitrary<string> = fc.string({
  unit: fc.oneof(
    fc.constantFrom("&", "<", ">", '"', "'"),
    fc.string({ unit: "grapheme", minLength: 1, maxLength: 1 }),
  ),
  maxLength: 200,
});

const emailArb: fc.Arbitrary<OutgoingEmail> = fc.record({
  to: fc.emailAddress(),
  subject: textArb,
  text: textArb,
  html: textArb,
});

const configArb: fc.Arbitrary<SesEmailSenderConfig> = fc.record({
  senderAddress: fc.emailAddress(),
  // S13 D19: a display name. Letters, digits and spaces only, so no quoting or escaping rule is assumed.
  senderName: fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,29}$/),
  configurationSetName: fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/),
});

// SES error names are identifiers: some real ones, and any other identifier-shaped name.
const errorNameArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "MessageRejected",
    "MailFromDomainNotVerifiedException",
    "AccountSuspendedException",
    "SendingPausedException",
    "TooManyRequestsException",
    "LimitExceededException",
    "NotFoundException",
    "BadRequestException",
  ),
  fc.stringMatching(/^[A-Z][A-Za-z0-9]{0,39}$/),
);

// Free text includes the separators SES puts around addresses, so addresses appear both delimited and run together.
const fragmentArb: fc.Arbitrary<Fragment> = fc.oneof(
  fc.record({
    kind: fc.constant("text" as const),
    value: fc.oneof(fc.string(), fc.constantFrom(" ", ": ", ", ", "; ", " <", ">", "(", ")", '"', "'", "\n")),
  }),
  fc.record({ kind: fc.constant("address" as const), value: fc.emailAddress() }),
  fc.record({ kind: fc.constant("recipient" as const) }),
);

const outcomeArb: fc.Arbitrary<Outcome> = fc.oneof(
  fc.record({ kind: fc.constant("accepted" as const), messageId: fc.string({ minLength: 1, maxLength: 80 }) }),
  fc.record({
    kind: fc.constant("rejected" as const),
    errorName: errorNameArb,
    fragments: fc.array(fragmentArb, { maxLength: 8 }),
  }),
  fc.record({
    kind: fc.constant("missing" as const),
    response: fc.constantFrom<SendOutputShape>({}, { MessageId: undefined }),
  }),
);

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({ email: emailArb, config: configArb, outcome: outcomeArb });

function sesMessage(fragments: readonly Fragment[], recipient: string): string {
  let message = "";
  for (const fragment of fragments) {
    message += fragment.kind === "recipient" ? recipient : fragment.value;
  }
  return message;
}

/** Every address the error must not contain: the recipient, the sender, and each address in the SES message. */
function addressesOf(scenario: Scenario): string[] {
  const addresses: string[] = [scenario.email.to, scenario.config.senderAddress];
  if (scenario.outcome.kind === "rejected") {
    for (const fragment of scenario.outcome.fragments) {
      if (fragment.kind === "address") addresses.push(fragment.value);
    }
  }
  return addresses;
}

function replyFor(scenario: Scenario): () => SendOutputShape | Error {
  const outcome: Outcome = scenario.outcome;
  switch (outcome.kind) {
    case "accepted":
      return () => ({ MessageId: outcome.messageId });
    case "missing":
      return () => ({ ...outcome.response });
    case "rejected":
      return () =>
        new SESv2ServiceException({
          name: outcome.errorName,
          message: sesMessage(outcome.fragments, scenario.email.to),
          $fault: "client",
          $metadata: {},
        });
  }
}

describe("R8.1 / R8.2 / R8.3 SesEmailSender for any email, configuration and SES outcome", () => {
  it("sends exactly the composed email and never leaks an address in an error", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario: Scenario): Promise<void> => {
        const { client, inputs, commands } = recordingSes(replyFor(scenario));
        const settled: { resolved: string } | { rejected: unknown } = await new SesEmailSender(
          client,
          scenario.config,
        )
          .send(scenario.email)
          .then(
            (resolved: string) => ({ resolved }),
            (rejected: unknown) => ({ rejected }),
          );

        expect(commands).toEqual(["SendEmailCommand"]);
        expect(inputs).toStrictEqual([
          {
            // S13 R7.6: the quoted display name, then the bare sender address.
            FromEmailAddress: `"${scenario.config.senderName}" <${scenario.config.senderAddress}>`,
            Destination: { ToAddresses: [scenario.email.to] },
            Content: {
              Simple: {
                Subject: { Data: scenario.email.subject, Charset: "UTF-8" },
                Body: {
                  Text: { Data: scenario.email.text, Charset: "UTF-8" },
                  Html: { Data: scenario.email.html, Charset: "UTF-8" },
                },
              },
            },
            ConfigurationSetName: scenario.config.configurationSetName,
          },
        ]);

        if (scenario.outcome.kind === "accepted") {
          expect(settled).toEqual({ resolved: scenario.outcome.messageId });
          return;
        }
        if (!("rejected" in settled)) throw new Error(`Expected a rejection, got ${JSON.stringify(settled)}`);
        const error: unknown = settled.rejected;
        // S13 R4.1/R4.2: only an SES error named MessageRejected is permanent; everything else is retried as before.
        const permanent: boolean = scenario.outcome.kind === "rejected" && scenario.outcome.errorName === "MessageRejected";
        expect(error).toBeInstanceOf(permanent ? PermanentEmailRejection : EmailSendError);
        const { name, message } = error as Error;
        expect(name).toBe(permanent ? "PermanentEmailRejection" : "EmailSendError");
        if (scenario.outcome.kind === "rejected") expect(message).toContain(scenario.outcome.errorName);
        for (const address of addressesOf(scenario)) {
          expect(message).not.toContain(address);
        }
      }),
      { numRuns: RUNS },
    );
  });
});
