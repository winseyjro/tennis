import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupportEmailEvent } from "../../../../src/application/use-cases/ForwardSupportEmail";
import { ValidationError } from "../../../../src/domain/shared/errors";
import * as factoryModule from "../../../../src/entrypoints/mail/createForwardSupportEmailHandler";
import { RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { lambdaContext } from "../handlerFixtures";

// The factory is looked up by name on the module, so that before it exists only these cases fail.
type Handler = (event: unknown, context: ReturnType<typeof lambdaContext>) => Promise<void>;
interface Deps {
  readonly forwardSupportEmail: { execute(event: SupportEmailEvent): Promise<void> };
  readonly logger: RecordingLogSink;
}
function createHandler(deps: Deps): Handler {
  const factory: unknown = (factoryModule as Record<string, unknown>)["createForwardSupportEmailHandler"];
  if (typeof factory !== "function") throw new Error("createForwardSupportEmailHandler is not exported");
  return (factory as (deps: Deps) => Handler)(deps);
}

// An SES receipt event as the Lambda action delivers it, with made-up addresses.
const FIXTURE: unknown = JSON.parse(
  readFileSync(join(__dirname, "../../../fixtures/ses/receipt-event.json"), "utf8"),
) as unknown;

class RecordingUseCase {
  readonly calls: SupportEmailEvent[] = [];
  constructor(private readonly failure?: Error) { }
  execute(event: SupportEmailEvent): Promise<void> {
    this.calls.push(event);
    return this.failure === undefined ? Promise.resolve() : Promise.reject(this.failure);
  }
}

// The parts of an SES receipt record these tests edit; optional so a test can delete a field.
interface ReceiptRecord {
  ses: {
    mail: { messageId?: string };
    receipt: { spamVerdict: { status: string }; virusVerdict?: { status: string } };
  };
}

function fixtureWith(change: (record: ReceiptRecord) => void): unknown {
  const copy = structuredClone(FIXTURE) as { Records: ReceiptRecord[] };
  change(copy.Records[0] as ReceiptRecord);
  return copy;
}

describe("S16 R4.3 the handler passes the SES event to the use case", () => {
  it("hands over the fixture's messageId and verdicts, and nothing else", async () => {
    const useCase = new RecordingUseCase();
    const handler = createHandler({ forwardSupportEmail: useCase, logger: new RecordingLogSink() });
    await handler(FIXTURE, lambdaContext("TennisAccount-ForwardSupportEmail"));
    expect(useCase.calls).toStrictEqual([
      { messageId: "o3vrnil0e2ic28trm7dfhrc2v0clambda4nbp0g1", spamVerdict: "PASS", virusVerdict: "PASS" },
    ]);
  });

  it("passes a FAIL verdict on as FAIL", async () => {
    const useCase = new RecordingUseCase();
    const handler = createHandler({ forwardSupportEmail: useCase, logger: new RecordingLogSink() });
    const event = fixtureWith((r) => {
      r.ses.receipt.spamVerdict.status = "FAIL";
    });
    await handler(event, lambdaContext());
    expect(useCase.calls[0]?.spamVerdict).toBe("FAIL");
  });

  it("R4.5 rethrows the use case's error so Lambda retries", async () => {
    const failure = new Error("boom");
    const handler = createHandler({
      forwardSupportEmail: new RecordingUseCase(failure),
      logger: new RecordingLogSink(),
    });
    await expect(handler(FIXTURE, lambdaContext())).rejects.toBe(failure);
  });
});

describe("S16 R4.7 a malformed event throws before any port is called", () => {
  it.each<[string, unknown]>([
    ["not an object", "hello"],
    ["null", null],
    ["no Records", {}],
    ["empty Records", { Records: [] }],
    [
      "no messageId",
      fixtureWith((r) => {
        delete r.ses.mail.messageId;
      }),
    ],
    [
      "an empty messageId",
      fixtureWith((r) => {
        r.ses.mail.messageId = "";
      }),
    ],
    [
      "no virus verdict",
      fixtureWith((r) => {
        delete r.ses.receipt.virusVerdict;
      }),
    ],
    [
      "an unknown spam verdict status",
      fixtureWith((r) => {
        r.ses.receipt.spamVerdict.status = "MAYBE";
      }),
    ],
  ])("rejects an event with %s", async (_case: string, event: unknown) => {
    const useCase = new RecordingUseCase();
    const handler = createHandler({ forwardSupportEmail: useCase, logger: new RecordingLogSink() });
    await expect(handler(event, lambdaContext())).rejects.toBeInstanceOf(ValidationError);
    expect(useCase.calls).toEqual([]);
  });
});
