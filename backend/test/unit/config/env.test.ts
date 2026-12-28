import { z } from "zod";
import * as envModule from "../../../src/config/env";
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

// The S07 schemas are looked up by name on the module rather than imported, so that before they exist only these
// cases fail and the S01–S05 cases above still compile and run.
function s07Schema(name: string): z.ZodType {
  const schema: unknown = (envModule as Record<string, unknown>)[name];
  if (!(schema instanceof z.ZodType)) throw new Error(`config/env.ts exports no Zod schema named ${name}`);
  return schema;
}

const PREFERENCES_TABLE: string = "TennisDev-Stateful-UserPreferences-DEF456";
const NOTIFICATIONS_TABLE: string = "TennisDev-Stateful-NotificationHistory-GHI789";
const SUBSCRIPTION_TABLE: string = "TennisDev-Stateful-CourtSubscription-JKL012";

// Every table variable any function reads, plus what Lambda sets, so each schema is shown to pick out its own.
const EVERY_VARIABLE: NodeJS.ProcessEnv = {
  COURT_CHECK_QUEUE_URL: QUEUE_URL,
  COURT_AVAILABILITY_TABLE: TABLE_NAME,
  USER_PREFERENCES_TABLE: PREFERENCES_TABLE,
  NOTIFICATION_HISTORY_TABLE: NOTIFICATIONS_TABLE,
  COURT_SUBSCRIPTION_TABLE: SUBSCRIPTION_TABLE,
  AWS_REGION: "eu-west-2",
  AWS_SECRET_ACCESS_KEY: "do-not-log-this-value",
};

describe.each<[string, string, string, string]>([
  ["R14.1", "PreferencesApiEnv", "USER_PREFERENCES_TABLE", PREFERENCES_TABLE],
  ["R14.1", "NotificationsApiEnv", "NOTIFICATION_HISTORY_TABLE", NOTIFICATIONS_TABLE],
  ["R12.1", "SubscriptionSyncEnv", "COURT_SUBSCRIPTION_TABLE", SUBSCRIPTION_TABLE],
])("S07 %s %s", (_requirement: string, schemaName: string, variable: string, value: string) => {
  /** EVERY_VARIABLE with the schema's own variable replaced, or removed when `own` is undefined. */
  function everyVariableWith(own: string | undefined): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...EVERY_VARIABLE };
    if (own === undefined) delete env[variable];
    else env[variable] = own;
    return env;
  }

  it(`returns only ${variable}`, () => {
    expect(loadEnv(s07Schema(schemaName), EVERY_VARIABLE)).toEqual({ [variable]: value });
  });

  it(`requires no variable but ${variable}`, () => {
    expect(loadEnv(s07Schema(schemaName), { [variable]: value })).toEqual({ [variable]: value });
  });

  it.each<[string, string | undefined]>([
    ["missing", undefined],
    ["empty", ""],
  ])(`throws a ValidationError naming ${variable}, and no value, when it is %s`, (_case: string, own: string | undefined) => {
    const error: unknown = thrownBy(() => loadEnv(s07Schema(schemaName), everyVariableWith(own)));
    expect(error).toBeInstanceOf(ValidationError);
    const message: string = (error as ValidationError).message;
    expect(message).toContain(variable);
    for (const other of Object.values(EVERY_VARIABLE)) expect(message).not.toContain(other);
  });
});
