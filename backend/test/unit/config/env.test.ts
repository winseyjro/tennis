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
  // SubscriptionSyncEnv also needs the queue URL since S14 R9.3, so it has its own block below.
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

// The S06 schemas are looked up by name with s07Schema for the same reason: before they exist only these cases fail.
const USER_NOTIFICATION_QUEUE_URL: string =
  "https://sqs.eu-west-2.amazonaws.com/123456789012/TennisDev-App-UserNotificationQueue";
const SENDER_ADDRESS: string = "courts@example.com";
const CONFIGURATION_SET: string = "TennisDev-App-EmailSending-ConfigurationSet";

// S13 R7.1: the Notifier's site URL, for the alerts link.
const SITE_URL: string = "https://dev.courtping.net";

// EVERY_VARIABLE plus the variables only S06 functions read, and S13's required SITE_URL.
const S06_EVERY_VARIABLE: NodeJS.ProcessEnv = {
  ...EVERY_VARIABLE,
  USER_NOTIFICATION_QUEUE_URL,
  SENDER_ADDRESS,
  SES_CONFIGURATION_SET: CONFIGURATION_SET,
  SITE_URL,
};

describe.each<[string, string, Readonly<Record<string, string>>]>([
  [
    "R11.7",
    "StreamHandlerEnv",
    { COURT_SUBSCRIPTION_TABLE: SUBSCRIPTION_TABLE, USER_NOTIFICATION_QUEUE_URL },
  ],
  [
    "R8.4",
    "NotifierEnv",
    {
      USER_PREFERENCES_TABLE: PREFERENCES_TABLE,
      COURT_AVAILABILITY_TABLE: TABLE_NAME,
      NOTIFICATION_HISTORY_TABLE: NOTIFICATIONS_TABLE,
      SENDER_ADDRESS,
      SES_CONFIGURATION_SET: CONFIGURATION_SET,
      // S13 R7.1: required, so it is one of the Notifier's own variables.
      SITE_URL,
    },
  ],
])("S06 %s %s", (_requirement: string, schemaName: string, own: Readonly<Record<string, string>>) => {
  /** The error thrown for S06_EVERY_VARIABLE with `variable` replaced, or removed when `value` is undefined. */
  function errorWith(variable: string, value: string | undefined): unknown {
    const env: NodeJS.ProcessEnv = { ...S06_EVERY_VARIABLE };
    if (value === undefined) delete env[variable];
    else env[variable] = value;
    return thrownBy(() => loadEnv(s07Schema(schemaName), env));
  }

  /** Asserts a ValidationError that names `variable` and holds no environment value. */
  function expectNamesOnly(error: unknown, variable: string): void {
    expect(error).toBeInstanceOf(ValidationError);
    const message: string = (error as ValidationError).message;
    expect(message).toContain(variable);
    for (const value of Object.values(S06_EVERY_VARIABLE)) expect(message).not.toContain(value);
  }

  it(`returns exactly ${Object.keys(own).join(", ")}`, () => {
    expect(loadEnv(s07Schema(schemaName), S06_EVERY_VARIABLE)).toEqual(own);
  });

  it("requires no other variable", () => {
    expect(loadEnv(s07Schema(schemaName), { ...own })).toEqual(own);
  });

  it.each(
    Object.keys(own).flatMap((variable: string) => [
      { variable, state: "missing", value: undefined },
      { variable, state: "empty", value: "" },
    ]),
  )(
    "throws a ValidationError naming $variable, and no value, when it is $state",
    ({ variable, value }: { variable: string; value: string | undefined }) => {
      expectNamesOnly(errorWith(variable, value), variable);
    },
  );
});

describe("S06 R8.4 NotifierEnv SENDER_ADDRESS", () => {
  it("throws a ValidationError naming SENDER_ADDRESS, and no value, when it is not-an-address", () => {
    const env: NodeJS.ProcessEnv = { ...S06_EVERY_VARIABLE, SENDER_ADDRESS: "not-an-address" };
    const error: unknown = thrownBy(() => loadEnv(s07Schema("NotifierEnv"), env));
    expect(error).toBeInstanceOf(ValidationError);
    const message: string = (error as ValidationError).message;
    expect(message).toContain("SENDER_ADDRESS");
    expect(message).not.toContain("not-an-address");
    for (const value of Object.values(S06_EVERY_VARIABLE)) expect(message).not.toContain(value);
  });
});

// S13 D14: the dev recipient guard. ALLOWED_RECIPIENTS is optional; when set it is a comma-separated list of email
// addresses, at least one, parsed into a Set of lower-case addresses.
describe("S13 R6.3 NotifierEnv ALLOWED_RECIPIENTS", () => {
  const NOTIFIER_OWN: Readonly<Record<string, string>> = {
    USER_PREFERENCES_TABLE: PREFERENCES_TABLE,
    COURT_AVAILABILITY_TABLE: TABLE_NAME,
    NOTIFICATION_HISTORY_TABLE: NOTIFICATIONS_TABLE,
    SENDER_ADDRESS,
    SES_CONFIGURATION_SET: CONFIGURATION_SET,
    SITE_URL,
  };

  function load(allowedRecipients: string | undefined): Record<string, unknown> {
    const env: NodeJS.ProcessEnv = { ...S06_EVERY_VARIABLE };
    if (allowedRecipients !== undefined) env["ALLOWED_RECIPIENTS"] = allowedRecipients;
    return loadEnv(s07Schema("NotifierEnv"), env) as Record<string, unknown>;
  }

  it("is valid when unset, and then the result has no list", () => {
    const result: Record<string, unknown> = load(undefined);
    expect(result["ALLOWED_RECIPIENTS"]).toBeUndefined();
    expect(result).toEqual(NOTIFIER_OWN);
  });

  it("parses one address into a Set holding it", () => {
    expect(load("winseyjro@googlemail.com")["ALLOWED_RECIPIENTS"]).toStrictEqual(
      new Set(["winseyjro@googlemail.com"]),
    );
  });

  it("lower-cases every entry into a Set", () => {
    expect(load("Winseyjro@GoogleMail.com,ALEX@example.COM")["ALLOWED_RECIPIENTS"]).toStrictEqual(
      new Set(["winseyjro@googlemail.com", "alex@example.com"]),
    );
  });

  it("returns the other variables unchanged alongside the list", () => {
    const result: Record<string, unknown> = load("alex@example.com");
    expect(result).toEqual({ ...NOTIFIER_OWN, ALLOWED_RECIPIENTS: new Set(["alex@example.com"]) });
  });

  it.each<[string, string, readonly string[]]>([
    ["empty", "", []],
    ["a single entry that isn't an address", "not-an-address", ["not-an-address"]],
    ["one bad entry after a good one", "alex@example.com,not-an-address", ["alex@example.com", "not-an-address"]],
    ["an empty entry between commas", "alex@example.com,,sam@example.com", ["alex@example.com", "sam@example.com"]],
  ])(
    "throws a ValidationError naming ALLOWED_RECIPIENTS, and no value, when it is %s",
    (_case: string, value: string, entries: readonly string[]) => {
      const error: unknown = thrownBy(() => load(value));
      expect(error).toBeInstanceOf(ValidationError);
      const message: string = (error as ValidationError).message;
      expect(message).toContain("ALLOWED_RECIPIENTS");
      for (const entry of entries) expect(message).not.toContain(entry);
      for (const other of Object.values(S06_EVERY_VARIABLE)) expect(message).not.toContain(other);
    },
  );
});

// S13 Q8: SITE_URL is the base of the alerts link, so it must be an https URL that "/alerts" can be appended to.
describe("S13 R7.1 NotifierEnv SITE_URL", () => {
  function load(siteUrl: string | undefined): Record<string, unknown> {
    const env: NodeJS.ProcessEnv = { ...S06_EVERY_VARIABLE };
    if (siteUrl === undefined) delete env["SITE_URL"];
    else env["SITE_URL"] = siteUrl;
    return loadEnv(s07Schema("NotifierEnv"), env) as Record<string, unknown>;
  }

  it.each(["https://dev.courtping.net", "https://courtping.net"])("returns %s as it is", (siteUrl: string) => {
    expect(load(siteUrl)["SITE_URL"]).toBe(siteUrl);
  });

  it.each<[string, string | undefined]>([
    ["missing", undefined],
    ["empty", ""],
    ["not a URL", "dev.courtping.net"],
    ["http", "http://dev.courtping.net"],
    ["another protocol", "ftp://dev.courtping.net"],
    ["ending in a slash", "https://dev.courtping.net/"],
    ["a path ending in a slash", "https://dev.courtping.net/app/"],
  ])(
    "throws a ValidationError naming SITE_URL, and not its value, when it is %s",
    (_case: string, value: string | undefined) => {
      const error: unknown = thrownBy(() => load(value));
      expect(error).toBeInstanceOf(ValidationError);
      const message: string = (error as ValidationError).message;
      expect(message).toContain("SITE_URL");
      // The host is the part every bad value shares, so a message quoting any of them contains it.
      expect(message).not.toContain("courtping.net");
      for (const other of Object.values(S06_EVERY_VARIABLE)) expect(message).not.toContain(other);
    },
  );
});

// S14 R9.3: SubscriptionSync is a producer on the user-notification queue, so a function without its URL fails at
// cold start naming the variable. Both of its variables are checked here, as the S07 block above did for the table.
describe("S14 R9.3 SubscriptionSyncEnv", () => {
  const OWN: Readonly<Record<string, string>> = {
    COURT_SUBSCRIPTION_TABLE: SUBSCRIPTION_TABLE,
    USER_NOTIFICATION_QUEUE_URL,
  };
  const EVERYTHING: NodeJS.ProcessEnv = { ...S06_EVERY_VARIABLE };

  it("returns only COURT_SUBSCRIPTION_TABLE and USER_NOTIFICATION_QUEUE_URL, ignoring other variables", () => {
    expect(loadEnv(s07Schema("SubscriptionSyncEnv"), EVERYTHING)).toEqual(OWN);
  });

  it.each<[string, string | undefined]>([
    ["missing", undefined],
    ["empty", ""],
  ])("throws a ValidationError naming USER_NOTIFICATION_QUEUE_URL, and no value, when it is %s", (_case, value) => {
    const env: NodeJS.ProcessEnv = { ...EVERYTHING };
    if (value === undefined) delete env["USER_NOTIFICATION_QUEUE_URL"];
    else env["USER_NOTIFICATION_QUEUE_URL"] = value;

    const error: unknown = thrownBy(() => loadEnv(s07Schema("SubscriptionSyncEnv"), env));

    expect(error).toBeInstanceOf(ValidationError);
    const message: string = (error as ValidationError).message;
    expect(message).toContain("USER_NOTIFICATION_QUEUE_URL");
    expect(message).not.toContain("COURT_SUBSCRIPTION_TABLE");
    for (const other of Object.values(env)) if (other !== undefined && other !== "") expect(message).not.toContain(other);
  });

  it("still throws naming COURT_SUBSCRIPTION_TABLE when only the table is missing", () => {
    const env: NodeJS.ProcessEnv = { ...EVERYTHING };
    delete env["COURT_SUBSCRIPTION_TABLE"];

    const error: unknown = thrownBy(() => loadEnv(s07Schema("SubscriptionSyncEnv"), env));

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).message).toContain("COURT_SUBSCRIPTION_TABLE");
  });
});

// S16 R6.2: the Forwarder's variables. Looked up by name with s07Schema, so before the schema exists only these fail.
describe("S16 R6.2 SupportForwarderEnv", () => {
  const OWN: Readonly<Record<string, string>> = {
    INBOUND_BUCKET: "tennisaccount-supportinbox-inbound-abc123",
    FORWARD_TO: "owner@example.com",
    FORWARDING_ADDRESS: "forwarding@example.com",
  };

  it("returns only its three variables, ignoring the other variables Lambda sets", () => {
    expect(loadEnv(s07Schema("SupportForwarderEnv"), { ...OWN, AWS_REGION: "eu-west-2", TZ: ":UTC" })).toEqual(OWN);
  });

  it.each(Object.keys(OWN))("throws a ValidationError naming %s, and no value, when it is missing", (name: string) => {
    const env: NodeJS.ProcessEnv = { ...OWN };
    delete env[name];
    const error: unknown = thrownBy(() => loadEnv(s07Schema("SupportForwarderEnv"), env));
    expect(error).toBeInstanceOf(ValidationError);
    const message: string = (error as ValidationError).message;
    expect(message).toContain(name);
    for (const value of Object.values(env)) if (value !== undefined) expect(message).not.toContain(value);
  });

  it.each(Object.keys(OWN))("throws a ValidationError naming %s when it is empty", (name: string) => {
    const error: unknown = thrownBy(() => loadEnv(s07Schema("SupportForwarderEnv"), { ...OWN, [name]: "" }));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).message).toContain(name);
  });
});
