import { S3RawEmailStore } from "../../../src/adapters/s3/S3RawEmailStore";
import { SesRawEmailSender } from "../../../src/adapters/ses/SesRawEmailSender";
import { ForwardSupportEmail } from "../../../src/application/use-cases/ForwardSupportEmail";
import { sesClient } from "../../../src/composition/clients";
import * as compositionModule from "../../../src/composition/forwardSupportEmail";
import { ValidationError } from "../../../src/domain/shared/errors";
import { RecordingLogSink } from "../../fakes/RecordingLogSink";

// Looked up by name, so that before the builder exists only these cases fail. Building wires adapters and SDK
// clients but sends nothing; no case here calls execute.
type Env = { INBOUND_BUCKET: string; FORWARD_TO: string; FORWARDING_ADDRESS: string };
function build(logger: RecordingLogSink, env?: Env): ForwardSupportEmail {
  const builder: unknown = (compositionModule as Record<string, unknown>)["buildForwardSupportEmail"];
  if (typeof builder !== "function") throw new Error("buildForwardSupportEmail is not exported");
  return (builder as (logger: RecordingLogSink, env?: Env) => ForwardSupportEmail)(logger, env);
}

const ENV: Env = {
  INBOUND_BUCKET: "tennisaccount-supportinbox-inbound-abc123",
  FORWARD_TO: "owner@example.com",
  FORWARDING_ADDRESS: "forwarding@example.com",
};
const NAMES: readonly (keyof Env)[] = ["INBOUND_BUCKET", "FORWARD_TO", "FORWARDING_ADDRESS"];

describe("S16 R6.2 buildForwardSupportEmail", () => {
  it("builds a ForwardSupportEmail from an explicit env, without its variables in process.env", () => {
    for (const name of NAMES) expect(process.env[name]).toBeUndefined();
    expect(build(new RecordingLogSink(), ENV)).toBeInstanceOf(ForwardSupportEmail);
  });

  it("reads the raw message from INBOUND_BUCKET", () => {
    const store: unknown = build(new RecordingLogSink(), ENV)["store"];
    expect(store).toBeInstanceOf(S3RawEmailStore);
    expect((store as S3RawEmailStore)["bucket"]).toBe(ENV.INBOUND_BUCKET);
  });

  it("sends through the shared SES client", () => {
    const sender: unknown = build(new RecordingLogSink(), ENV)["sender"];
    expect(sender).toBeInstanceOf(SesRawEmailSender);
    expect((sender as SesRawEmailSender)["client"]).toBe(sesClient());
  });

  it("passes FORWARD_TO and FORWARDING_ADDRESS as the use case's config, and the logger it was given", () => {
    const logger = new RecordingLogSink();
    const useCase: ForwardSupportEmail = build(logger, ENV);
    expect(useCase["config"]).toStrictEqual({ forwardTo: ENV.FORWARD_TO, forwardingAddress: ENV.FORWARDING_ADDRESS });
    expect(useCase["logger"]).toBe(logger);
  });

  it.each(NAMES)("throws a ValidationError naming %s when built from an environment without it", (name: string) => {
    expect(process.env[name]).toBeUndefined();
    expect(() => build(new RecordingLogSink())).toThrow(ValidationError);
    expect(() => build(new RecordingLogSink())).toThrow(new RegExp(name));
  });
});
