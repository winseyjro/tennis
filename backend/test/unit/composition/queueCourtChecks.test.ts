import { QueueCourtChecks } from "../../../src/application/use-cases/QueueCourtChecks";
import { buildQueueCourtChecks } from "../../../src/composition/queueCourtChecks";
import { ValidationError } from "../../../src/domain/shared/errors";

// Building wires adapters and SDK clients but sends nothing; no case here calls execute, which would reach SQS
// (R15.1).

const QUEUE_URL: string = "https://sqs.eu-west-2.amazonaws.com/123456789012/TennisDev-App-CourtCheckQueue";

describe("R10.2 buildQueueCourtChecks", () => {
  it("builds a QueueCourtChecks from an explicit env, without COURT_CHECK_QUEUE_URL in process.env", () => {
    expect(process.env["COURT_CHECK_QUEUE_URL"]).toBeUndefined();
    expect(buildQueueCourtChecks({ COURT_CHECK_QUEUE_URL: QUEUE_URL })).toBeInstanceOf(QueueCourtChecks);
  });

  // Without an argument it parses process.env at cold start, so a function deployed without its variable fails on
  // its first invocation with the variable's name.
  it("throws a ValidationError naming COURT_CHECK_QUEUE_URL when built from an environment without it", () => {
    expect(process.env["COURT_CHECK_QUEUE_URL"]).toBeUndefined();
    expect(() => buildQueueCourtChecks()).toThrow(ValidationError);
    expect(() => buildQueueCourtChecks()).toThrow(/COURT_CHECK_QUEUE_URL/);
  });
});
