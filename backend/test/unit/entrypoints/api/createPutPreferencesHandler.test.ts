import { ErrorResponse, PreferencesResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import { SavePreferences } from "../../../../src/application/use-cases/SavePreferences";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import type { CourtId } from "../../../../src/domain/courts/CourtId";
import type { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import type { PreferencePolicy, Preferences } from "../../../../src/domain/preferences/Preferences";
import { createPutPreferencesHandler } from "../../../../src/entrypoints/api/createPutPreferencesHandler";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { testCourt } from "../../application/courts";
import { lambdaContext } from "../handlerFixtures";
import {
  FIXTURE_EMAIL,
  FIXTURE_NAME,
  FIXTURE_PUT_BODY,
  FIXTURE_SUB,
  type HttpEventChanges,
  httpEvent,
} from "./httpEvents";

const ROUTE_KEY: string = "PUT /me/preferences";
const NOW: Date = new Date("2026-12-27T10:00:00.000Z");
const CONTEXT: Context = lambdaContext("TennisDev-App-PutPreferences");

// A small catalogue and small caps, so a test reaches both caps with a few courts; the fixture body (2 courts × 8
// hours = 16 rows) is valid under them. The test courts aren't the production catalogue, so COURTS can change freely.
const POLICY: PreferencePolicy = {
  catalogue: new CourtCatalogue([
    testCourt("highbury-tennis"),
    testCourt("tufnell-park-tennis"),
    testCourt("clissold-park-tennis"),
    testCourt("finsbury-park-tennis"),
  ]),
  maxCourts: 3,
  maxSubscriptionRows: 20,
};

/** The response the design's Data Models section gives for the fixture body: windows sorted, courts as given. */
const FIXTURE_RESPONSE: PreferencesResponse = {
  email: FIXTURE_EMAIL,
  name: FIXTURE_NAME,
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 0, hourStart: 10, hourEnd: 14 },
    { day: 6, hourStart: 10, hourEnd: 14 },
  ],
  active: true,
};

/** The fixture body with these keys replaced or added, as the JSON text the client sends. */
function bodyWith(changes: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ ...FIXTURE_PUT_BODY, ...changes });
}

interface Harness {
  readonly journal: string[];
  readonly repository: InMemoryPreferencesRepository;
  readonly logger: RecordingLogSink;
  readonly invoke: (event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>;
}

/** The handler on a real SavePreferences, over an in-memory repository that journals every get and save. */
function harness(options: { readonly repository?: InMemoryPreferencesRepository } = {}): Harness {
  const journal: string[] = [];
  const repository: InMemoryPreferencesRepository =
    options.repository ?? new InMemoryPreferencesRepository({ journal });
  const logger: RecordingLogSink = new RecordingLogSink();
  const handler = createPutPreferencesHandler({
    savePreferences: new SavePreferences(repository, POLICY, new FixedClock(NOW)),
    logger,
  });
  return { journal, repository, logger, invoke: (event) => handler(event, CONTEXT) };
}

function put(changes: HttpEventChanges = {}): APIGatewayProxyEventV2WithJWTAuthorizer {
  return httpEvent("http-put-preferences", changes);
}

interface ParsedResponse {
  readonly status: number | undefined;
  readonly contentType: unknown;
  readonly body: unknown;
}

/** The Router's structured result with its JSON body parsed; a missing or non-JSON body fails the test here. */
function parsed(result: APIGatewayProxyStructuredResultV2): ParsedResponse {
  if (typeof result.body !== "string") throw new Error("expected a string body");
  return { status: result.statusCode, contentType: result.headers?.["content-type"], body: JSON.parse(result.body) };
}

/** Every 4xx and 5xx is JSON and an Error_Response (R9.2). */
function expectErrorResponse(response: ParsedResponse, status: number): void {
  expect(response.status).toBe(status);
  expect(response.contentType).toBe("application/json");
  expect(ErrorResponse.safeParse(response.body).success).toBe(true);
}

/** Nothing read or written: the request was refused before the use case touched the repository. */
function expectNoRepositoryCall(h: Harness): void {
  expect(h.journal).toEqual([]);
  expect(h.repository.saves).toEqual([]);
}

/** The error a log line carries, whether the handler logged the Error itself or a { name, message } object. */
function loggedError(entry: LogEntry | undefined): { name: unknown; message: unknown } {
  const error: unknown = entry?.attributes["error"];
  if (typeof error !== "object" || error === null) return { name: undefined, message: undefined };
  const { name, message } = error as { name?: unknown; message?: unknown };
  return { name, message };
}

/** Every recorded line as text, Errors included with their name, message and stack, for the R9.4 checks. */
function logText(logger: RecordingLogSink): string {
  return JSON.stringify(logger.entries, (_key: string, value: unknown): unknown =>
    value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value,
  );
}

function savedOnly(h: Harness): Preferences {
  expect(h.repository.saves).toHaveLength(1);
  const saved = h.repository.saves[0];
  if (saved === undefined) throw new Error("expected one save");
  return saved.preferences;
}

describe("R7.1 / R9.3 a valid body is saved and echoed", () => {
  it("answers 200 with the saved preferences as a Preferences_Response", async () => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put()));

    expect(response.status).toBe(200);
    expect(response.contentType).toBe("application/json");
    expect(response.body).toStrictEqual(FIXTURE_RESPONSE);
    expect(PreferencesResponse.safeParse(response.body).success).toBe(true);
  });

  it("saves once, through SavePreferences, at the clock's time", async () => {
    const h: Harness = harness();

    await h.invoke(put());

    const saved: Preferences = savedOnly(h);
    expect(h.repository.saves[0]?.at).toEqual(NOW);
    expect(saved.userId.value).toBe(FIXTURE_SUB);
    expect(saved.courts.map((courtId: CourtId) => courtId.value)).toEqual(["highbury-tennis", "tufnell-park-tennis"]);
    expect(saved.windows.map((w: DayTimeWindow) => [w.day, w.hourStart, w.hourEnd])).toEqual([
      [0, 10, 14],
      [6, 10, 14],
    ]);
    expect(saved.active).toBe(true);
    await expect(h.repository.get(saved.userId)).resolves.toBe(saved);
  });

  it("logs `preferences saved` at info with only the user ID, the two counts and the active flag", async () => {
    const h: Harness = harness();

    await h.invoke(put());

    expect(h.logger.entries.map((entry: LogEntry) => entry.message)).toEqual(["preferences saved"]);
    const [line] = h.logger.withMessage("preferences saved");
    expect(line?.level).toBe("info");
    expect(line?.attributes).toStrictEqual({ userId: FIXTURE_SUB, courts: 2, windows: 2, active: true });
  });

  it("saves paused preferences too, since active: false is how a user stops emails", async () => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ body: bodyWith({ active: false }) })));

    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({ ...FIXTURE_RESPONSE, active: false });
    expect(savedOnly(h).active).toBe(false);
  });
});

describe("R9.5 the Lambda context is added to the logger", () => {
  it("adds the invocation's context once, before the save", async () => {
    const h: Harness = harness();

    await h.invoke(put());

    expect(h.logger.contexts).toEqual([CONTEXT]);
  });
});

describe("R5.5 the saved email and name come from the claims, never the body", () => {
  it("saves and echoes the claims' email and name", async () => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(
      await h.invoke(put({ claims: { email: "bob@example.com", name: "Bob Smith" } })),
    );

    const saved: Preferences = savedOnly(h);
    expect(saved.email).toBe("bob@example.com");
    expect(saved.name).toBe("Bob Smith");
    expect(response.body).toStrictEqual({ ...FIXTURE_RESPONSE, email: "bob@example.com", name: "Bob Smith" });
  });

  it("saves no name, and the response has no name key, when the token has no name claim", async () => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ claims: { name: undefined } })));

    expect(response.status).toBe(200);
    expect(savedOnly(h).name).toBeUndefined();
    expect(response.body).toStrictEqual({
      email: FIXTURE_EMAIL,
      courts: FIXTURE_RESPONSE.courts,
      dayTimeWindows: FIXTURE_RESPONSE.dayTimeWindows,
      active: true,
    });
    expect(Object.keys(response.body as object)).not.toContain("name");
  });
});

describe("R5.4 an unverified email address gets 403", () => {
  it.each([
    { title: '"false"', emailVerified: "false" },
    { title: "absent", emailVerified: undefined },
  ])("email_verified $title → 403, nothing read or saved", async ({ emailVerified }) => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ claims: { email_verified: emailVerified } })));

    expectErrorResponse(response, 403);
    expect(response.body).toStrictEqual({ message: "email address not verified" });
    expectNoRepositoryCall(h);
  });

  it("logs `request rejected` at warn with the route key and status 403", async () => {
    const h: Harness = harness();

    await h.invoke(put({ claims: { email_verified: "false" } }));

    const lines: LogEntry[] = h.logger.withMessage("request rejected");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toMatchObject({ routeKey: ROUTE_KEY, status: 403 });
  });
});

describe("R7.2 a missing or non-JSON body gets 400", () => {
  it.each([
    { title: "no body", body: null },
    { title: "an empty body", body: "" },
    { title: '"not json"', body: "not json" },
  ])("$title → 400 `body must be a JSON object`, nothing read or saved", async ({ body }) => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ body })));

    expectErrorResponse(response, 400);
    expect(response.body).toStrictEqual({ message: "Invalid request body", details: ["body must be a JSON object"] });
    expectNoRepositoryCall(h);
  });

  // `[]` is valid JSON, so it reaches the Preferences_Body schema, which names the whole body (design step 3, 3.5).
  it("[] → 400 from the schema, nothing read or saved", async () => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ body: "[]" })));

    expectErrorResponse(response, 400);
    expect(response.body).toStrictEqual({
      message: "Invalid request body",
      details: ["body: Invalid input: expected object, received array"],
    });
    expectNoRepositoryCall(h);
  });
});

describe("R7.3 / R5.5 a body that fails the Preferences_Body schema gets 400 with one detail per failing field", () => {
  const stringDay: string = bodyWith({ dayTimeWindows: [{ day: "6", hourStart: 10, hourEnd: 14 }] });

  it.each([
    { title: "an extra email key", body: bodyWith({ email: "mallory@example.com" }), details: ["email: unknown field"] },
    {
      title: "a string day",
      body: stringDay,
      details: ["dayTimeWindows.0.day: Invalid input: expected number, received string"],
    },
    {
      title: "a string day and extra email and name keys",
      body: JSON.stringify({ ...(JSON.parse(stringDay) as object), email: "mallory@example.com", name: "Mallory" }),
      details: [
        "dayTimeWindows.0.day: Invalid input: expected number, received string",
        "email: unknown field",
        "name: unknown field",
      ],
    },
  ])("$title → 400 with exactly its details, nothing read or saved", async ({ body, details }) => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ body })));

    expectErrorResponse(response, 400);
    expect(response.body).toStrictEqual({ message: "Invalid request body", details });
    expectNoRepositoryCall(h);
  });
});

describe("R7.4 a body the domain rejects gets 400 with the ValidationError's details", () => {
  it.each([
    {
      title: "an unknown court",
      courts: ["highbury-tennis", "no-such-court"],
      details: ['courts: unknown court "no-such-court"'],
    },
    {
      title: "more courts than maxCourts",
      courts: ["highbury-tennis", "tufnell-park-tennis", "clissold-park-tennis", "finsbury-park-tennis"],
      details: ["courts: 4 given, at most 3 allowed"],
    },
    {
      // 3 courts × 8 hours = 24 rows, over the policy's 20.
      title: "more subscription rows than maxSubscriptionRows",
      courts: ["highbury-tennis", "tufnell-park-tennis", "clissold-park-tennis"],
      details: ["courts × hours gives 24 subscription rows, more than the cap of 20"],
    },
  ])("$title → 400 with the domain's message and details, nothing saved", async ({ courts, details }) => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ body: bodyWith({ courts }) })));

    expectErrorResponse(response, 400);
    expect(response.body).toStrictEqual({ message: `Invalid preferences for user ${FIXTURE_SUB}`, details });
    expectNoRepositoryCall(h);
  });

  it("logs `request rejected` at warn with the error's name and message, not its details (D12)", async () => {
    const h: Harness = harness();

    await h.invoke(put({ body: bodyWith({ courts: ["no-such-court"] }) }));

    const lines: LogEntry[] = h.logger.withMessage("request rejected");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toMatchObject({ routeKey: ROUTE_KEY, status: 400 });
    expect(loggedError(lines[0])).toStrictEqual({
      name: "ValidationError",
      message: `Invalid preferences for user ${FIXTURE_SUB}`,
    });
    expect(logText(h.logger)).not.toContain("no-such-court");
  });
});

describe("R5.2 an access token gets 401", () => {
  it("answers 401 `an ID token is required`, reads and saves nothing, and logs `request rejected` at warn", async () => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ claims: { token_use: "access" } })));

    expectErrorResponse(response, 401);
    expect(response.body).toStrictEqual({ message: "an ID token is required" });
    expectNoRepositoryCall(h);
    const lines: LogEntry[] = h.logger.withMessage("request rejected");
    expect(lines.map((entry: LogEntry) => entry.level)).toEqual(["warn"]);
    expect(lines[0]?.attributes).toMatchObject({ routeKey: ROUTE_KEY, status: 401 });
  });
});

describe("R5.3 a request with no claims gets 401", () => {
  it("answers 401 with an Error_Response and reads and saves nothing", async () => {
    const h: Harness = harness();

    const response: ParsedResponse = parsed(await h.invoke(put({ withoutAuthorizer: true })));

    expectErrorResponse(response, 401);
    expectNoRepositoryCall(h);
  });
});

describe("R9.1 a repository failure gets 500", () => {
  const failure: Error = new Error("DynamoDB throttled");
  class FailingSave extends InMemoryPreferencesRepository {
    override save(): Promise<void> {
      return Promise.reject(failure);
    }
  }

  it("answers 500 with exactly { message: Internal server error }", async () => {
    const h: Harness = harness({ repository: new FailingSave() });

    const response: ParsedResponse = parsed(await h.invoke(put()));

    expectErrorResponse(response, 500);
    expect(response.body).toStrictEqual({ message: "Internal server error" });
  });

  it("logs `request failed` at error with the route key and the error, and no `preferences saved`", async () => {
    const h: Harness = harness({ repository: new FailingSave() });

    await h.invoke(put());

    const lines: LogEntry[] = h.logger.withMessage("request failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("error");
    expect(lines[0]?.attributes).toMatchObject({ routeKey: ROUTE_KEY });
    expect(loggedError(lines[0])).toStrictEqual({ name: "Error", message: "DynamoDB throttled" });
    expect(h.logger.withMessage("preferences saved")).toEqual([]);
  });
});

describe("R9.4 no log line holds the email, the name or the body", () => {
  const bodyEmail: string = "mallory@example.com";
  const bodyName: string = "Mallory";
  const unknownCourt: string = "no-such-court";

  // One request per outcome, so every log line the handler can write is checked.
  const requests: readonly { readonly title: string; readonly changes: HttpEventChanges }[] = [
    { title: "200", changes: {} },
    { title: "403", changes: { claims: { email_verified: "false" } } },
    { title: "400 not JSON", changes: { body: `not json ${bodyEmail}` } },
    { title: "400 schema", changes: { body: bodyWith({ email: bodyEmail, name: bodyName }) } },
    { title: "400 domain", changes: { body: bodyWith({ courts: [unknownCourt] }) } },
    { title: "401", changes: { claims: { token_use: "access" } } },
  ];

  it.each(requests)("$title: the recorded lines hold none of them", async ({ changes }) => {
    const h: Harness = harness();
    const event: APIGatewayProxyEventV2WithJWTAuthorizer = put(changes);

    await h.invoke(event);

    expect(h.logger.entries.length).toBeGreaterThan(0);
    const text: string = logText(h.logger);
    for (const forbidden of [FIXTURE_EMAIL, FIXTURE_NAME, bodyEmail, bodyName, unknownCourt, "highbury-tennis"]) {
      expect(text).not.toContain(forbidden);
    }
    if (event.body !== undefined) expect(text).not.toContain(event.body);
  });

  it("500: the recorded lines hold none of them", async () => {
    class FailingSave extends InMemoryPreferencesRepository {
      override save(): Promise<void> {
        return Promise.reject(new Error("DynamoDB throttled"));
      }
    }
    const h: Harness = harness({ repository: new FailingSave() });

    await h.invoke(put());

    const text: string = logText(h.logger);
    for (const forbidden of [FIXTURE_EMAIL, FIXTURE_NAME, "highbury-tennis"]) {
      expect(text).not.toContain(forbidden);
    }
  });
});
