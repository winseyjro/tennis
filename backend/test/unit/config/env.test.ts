import { loadEnv, OrchestratorEnv, WorkerEnv } from "../../../src/config/env";
import { ValidationError } from "../../../src/domain/shared/errors";

// Every case passes its own env record, so no test depends on, or changes, the test process's environment. The one
// exception reads process.env on purpose, to show it is the default source.

const QUEUE_URL: string = "https://sqs.eu-west-2.amazonaws.com/123456789012/TennisDev-App-CourtCheckQueue";
const TABLE_NAME: string = "TennisDev-Stateful-CourtAvailability-ABC123";

function thrownBy(load: () => unknown): unknown {
  try {
    load();
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected loadEnv to throw");
}

describe("R10.2 OrchestratorEnv", () => {
  it("returns COURT_CHECK_QUEUE_URL and ignores the other variables Lambda sets", () => {
    const env: NodeJS.ProcessEnv = { COURT_CHECK_QUEUE_URL: QUEUE_URL, AWS_REGION: "eu-west-2", TZ: ":UTC" };
    expect(loadEnv(OrchestratorEnv, env)).toEqual({ COURT_CHECK_QUEUE_URL: QUEUE_URL });
  });

  // The orchestrator's schema is its own (D10): it doesn't need the worker's table variable.
  it("does not require COURT_AVAILABILITY_TABLE", () => {
    expect(() => loadEnv(OrchestratorEnv, { COURT_CHECK_QUEUE_URL: QUEUE_URL })).not.toThrow();
  });

  it.each<[string, NodeJS.ProcessEnv]>([
    ["missing", { AWS_REGION: "eu-west-2" }],
    ["empty", { COURT_CHECK_QUEUE_URL: "" }],
  ])("throws a ValidationError naming COURT_CHECK_QUEUE_URL when it is %s", (_case: string, env: NodeJS.ProcessEnv) => {
    const error: unknown = thrownBy(() => loadEnv(OrchestratorEnv, env));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).message).toContain("COURT_CHECK_QUEUE_URL");
  });
});

describe("R10.2 WorkerEnv", () => {
  it("returns COURT_AVAILABILITY_TABLE and ignores the other variables Lambda sets", () => {
    const env: NodeJS.ProcessEnv = { COURT_AVAILABILITY_TABLE: TABLE_NAME, AWS_REGION: "eu-west-2" };
    expect(loadEnv(WorkerEnv, env)).toEqual({ COURT_AVAILABILITY_TABLE: TABLE_NAME });
  });

  it("does not require COURT_CHECK_QUEUE_URL", () => {
    expect(() => loadEnv(WorkerEnv, { COURT_AVAILABILITY_TABLE: TABLE_NAME })).not.toThrow();
  });

  it.each<[string, NodeJS.ProcessEnv]>([
    ["missing", { COURT_CHECK_QUEUE_URL: QUEUE_URL }],
    ["empty", { COURT_AVAILABILITY_TABLE: "" }],
  ])("throws a ValidationError naming COURT_AVAILABILITY_TABLE when it is %s", (_case: string, env: NodeJS.ProcessEnv) => {
    const error: unknown = thrownBy(() => loadEnv(WorkerEnv, env));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).message).toContain("COURT_AVAILABILITY_TABLE");
  });
});

describe("R10.2 loadEnv errors", () => {
  // The error reaches the cold-start log, so it names what is wrong without copying the environment into it.
  it("does not echo other environment values", () => {
    const error: unknown = thrownBy(() =>
      loadEnv(WorkerEnv, { AWS_SECRET_ACCESS_KEY: "do-not-log-this-value", COURT_CHECK_QUEUE_URL: QUEUE_URL }),
    );
    expect((error as Error).message).not.toContain("do-not-log-this-value");
    expect((error as Error).message).not.toContain(QUEUE_URL);
  });

  // The composition builders call loadEnv without an argument at cold start.
  it("reads process.env when no env is given", () => {
    expect(process.env["COURT_AVAILABILITY_TABLE"]).toBeUndefined();
    expect(() => loadEnv(WorkerEnv)).toThrow(/COURT_AVAILABILITY_TABLE/);
  });
});
