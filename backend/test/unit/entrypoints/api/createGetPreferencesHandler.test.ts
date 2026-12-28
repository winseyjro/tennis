// The get-preferences handler (AP-09, design "API handler factories"): a real GetPreferences on the in-memory
// repository, invoked with the HTTP API fixture event and a Lambda context, as Lambda would. The Router turns the
// route's Web Response into a payload-2.0 structured result, so every assertion reads statusCode, headers and the
// body string of that result.
import { ErrorResponse, PreferencesResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import { GetPreferences } from "../../../../src/application/use-cases/GetPreferences";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { UserId } from "../../../../src/domain/shared/UserId";
import {
  type ApiHandler,
  createGetPreferencesHandler,
} from "../../../../src/entrypoints/api/createGetPreferencesHandler";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { lambdaContext } from "../handlerFixtures";
import { FIXTURE_EMAIL, FIXTURE_NAME, FIXTURE_SUB, httpEvent, type HttpEventChanges } from "./httpEvents";

const ROUTE_KEY: string = "GET /me/preferences";
const FUNCTION_NAME: string = "TennisDev-App-GetPreferences";
const READ: string = `get preferences ${FIXTURE_SUB}`;

/** The design's Data Models example response: windows in Preferences order, courts in the order given. */
const EXAMPLE_RESPONSE: Readonly<Record<string, unknown>> = {
  email: FIXTURE_EMAIL,
  name: FIXTURE_NAME,
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 0, hourStart: 10, hourEnd: 14 },
    { day: 6, hourStart: 10, hourEnd: 14 },
  ],
  active: true,
};

/** The fixture caller's stored preferences: the Data Models example, as the repository would rebuild it. */
function storedPreferences(): Preferences {
  const windows: readonly DayTimeWindowProps[] = [
    { day: 0, hourStart: 10, hourEnd: 14 },
    { day: 6, hourStart: 10, hourEnd: 14 },
  ];
  return Preferences.restore({
    userId: UserId.of(FIXTURE_SUB),
    email: FIXTURE_EMAIL,
    name: FIXTURE_NAME,
    courts: [CourtId.of("highbury-tennis"), CourtId.of("tufnell-park-tennis")],
    windows: windows.map((w: DayTimeWindowProps) => DayTimeWindow.of(w)),
    active: true,
  });
}

/** A RecordingLogSink that also writes `addContext` into the repository's journal, so the call order is visible. */
class JournalledLogSink extends RecordingLogSink {
  constructor(private readonly journal: string[]) {
    super();
  }

  override addContext(context: Context): void {
    this.journal.push("addContext");
    super.addContext(context);
  }
}

interface Harness {
  readonly handler: ApiHandler;
  readonly logger: RecordingLogSink;
  /** Every repository call and the logger's addContext, in call order. */
  readonly journal: string[];
}

/** The handler on a real GetPreferences over an in-memory repository holding `initial`. */
function harness(initial: readonly Preferences[]): Harness {
  const journal: string[] = [];
  const logger: RecordingLogSink = new JournalledLogSink(journal);
  const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({ journal, initial });
  const handler: ApiHandler = createGetPreferencesHandler({ getPreferences: new GetPreferences(repository), logger });
  return { handler, logger, journal };
}

function invoke(handler: ApiHandler, changes: HttpEventChanges = {}): Promise<APIGatewayProxyStructuredResultV2> {
  return handler(httpEvent("http-get-preferences", changes), lambdaContext(FUNCTION_NAME));
}

/** The parsed body, after checking the R9.2 rule every response follows: `content-type: application/json`. */
function jsonBody(result: APIGatewayProxyStructuredResultV2): unknown {
  expect(result.headers?.["content-type"]).toBe("application/json");
  expect(typeof result.body).toBe("string");
  return JSON.parse(result.body ?? "") as unknown;
}

/** The body of a 4xx or 5xx, after checking it is an Error_Response (R9.2). */
function errorBody(result: APIGatewayProxyStructuredResultV2): unknown {
  const body: unknown = jsonBody(result);
  expect(ErrorResponse.safeParse(body).success).toBe(true);
  return body;
}

/** The logged error's name and message, whether the handler logged the Error itself or a { name, message } object. */
function loggedError(entry: LogEntry | undefined): { name: unknown; message: unknown } {
  const error: unknown = entry?.attributes["error"];
  if (typeof error !== "object" || error === null) return { name: undefined, message: undefined };
  const { name, message } = error as { name?: unknown; message?: unknown };
  return { name, message };
}

describe("R6.1 a caller with stored preferences gets 200 and their Preferences_Response", () => {
  it("answers 200 with the stored email, name, courts, windows and active flag", async () => {
    const { handler } = harness([storedPreferences()]);

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler);

    expect(result.statusCode).toBe(200);
    const body: unknown = jsonBody(result);
    expect(body).toStrictEqual(EXAMPLE_RESPONSE);
    expect(PreferencesResponse.safeParse(body).success).toBe(true);
  });

  it("reads the caller's preferences once, by the token's sub (R5.1)", async () => {
    const { handler, journal } = harness([storedPreferences()]);

    await invoke(handler);

    expect(journal.filter((entry: string) => entry.startsWith("get preferences"))).toEqual([READ]);
  });
});

describe("R6.2 paused preferences still get 200", () => {
  it("answers 200 with the stored preferences and active false", async () => {
    const { handler } = harness([storedPreferences().pause()]);

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler);

    expect(result.statusCode).toBe(200);
    const body: unknown = jsonBody(result);
    expect(body).toStrictEqual({ ...EXAMPLE_RESPONSE, active: false });
    expect(PreferencesResponse.safeParse(body).success).toBe(true);
  });
});

describe("R6.3 a caller who never saved gets 404", () => {
  it("answers 404 with an Error_Response naming the user", async () => {
    const { handler } = harness([]);

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler);

    expect(result.statusCode).toBe(404);
    expect(errorBody(result)).toStrictEqual({ message: `No preferences saved for user ${FIXTURE_SUB}` });
  });

  // D12: a 4xx from the use case is a warn line with the error's name and message.
  it("logs `request rejected` at warn with the route key, status 404 and the NotFoundError", async () => {
    const { handler, logger } = harness([]);

    await invoke(handler);

    const lines: LogEntry[] = logger.withMessage("request rejected");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toMatchObject({ routeKey: ROUTE_KEY, status: 404 });
    expect(loggedError(lines[0])).toStrictEqual({
      name: "NotFoundError",
      message: `No preferences saved for user ${FIXTURE_SUB}`,
    });
    expect(logger.withMessage("request failed")).toHaveLength(0);
  });
});

describe("R5.2 an access token gets 401", () => {
  const ACCESS_TOKEN: HttpEventChanges = { claims: { token_use: "access" } };

  it("answers 401 with the fixed reason and reads nothing", async () => {
    const { handler, journal } = harness([storedPreferences()]);

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler, ACCESS_TOKEN);

    expect(result.statusCode).toBe(401);
    expect(errorBody(result)).toStrictEqual({ message: "an ID token is required" });
    expect(journal).not.toContain(READ);
  });

  it("logs `request rejected` at warn with the route key, status 401 and the reason", async () => {
    const { handler, logger } = harness([storedPreferences()]);

    await invoke(handler, ACCESS_TOKEN);

    const lines: LogEntry[] = logger.withMessage("request rejected");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toStrictEqual({
      routeKey: ROUTE_KEY,
      status: 401,
      reason: "an ID token is required",
    });
  });
});

describe("R5.3 a request without usable claims gets 401", () => {
  const badClaims: [string, HttpEventChanges][] = [
    ["no claims at all", { withoutAuthorizer: true }],
    ["an uppercase sub", { claims: { sub: FIXTURE_SUB.toUpperCase() } }],
    ["no email claim", { claims: { email: undefined } }],
  ];

  it.each(badClaims)("%s: 401 with an Error_Response and no read", async (_case: string, changes: HttpEventChanges) => {
    const { handler, journal, logger } = harness([storedPreferences()]);

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler, changes);

    expect(result.statusCode).toBe(401);
    const body: unknown = errorBody(result);
    expect(journal).not.toContain(READ);
    // The warn line carries the same fixed reason the client sees.
    const lines: LogEntry[] = logger.withMessage("request rejected");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toStrictEqual({
      routeKey: ROUTE_KEY,
      status: 401,
      reason: (body as { message: unknown }).message,
    });
  });
});

describe("R9.1 a use case that throws gets 500", () => {
  const failure: Error = new Error("DynamoDB throttled on table TennisDev-UserPreferences");

  function failingHandler(logger: RecordingLogSink): ApiHandler {
    return createGetPreferencesHandler({
      getPreferences: { execute: (): Promise<Preferences> => Promise.reject(failure) },
      logger,
    });
  }

  it("answers 500 with exactly { message: 'Internal server error' }", async () => {
    const result: APIGatewayProxyStructuredResultV2 = await invoke(failingHandler(new RecordingLogSink()));

    expect(result.statusCode).toBe(500);
    expect(errorBody(result)).toStrictEqual({ message: "Internal server error" });
  });

  it("logs `request failed` at error with the route key and the error", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();

    await invoke(failingHandler(logger));

    const lines: LogEntry[] = logger.withMessage("request failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("error");
    expect(lines[0]?.attributes["routeKey"]).toBe(ROUTE_KEY);
    expect(loggedError(lines[0])).toStrictEqual({ name: "Error", message: failure.message });
    expect(logger.withMessage("request rejected")).toHaveLength(0);
  });
});

describe("R9.2 every response is JSON with `content-type: application/json`", () => {
  const cases: [string, readonly Preferences[], HttpEventChanges, number][] = [
    ["200 stored", [storedPreferences()], {}, 200],
    ["404 never saved", [], {}, 404],
    ["401 access token", [storedPreferences()], { claims: { token_use: "access" } }, 401],
    ["401 no claims", [storedPreferences()], { withoutAuthorizer: true }, 401],
  ];

  it.each(cases)(
    "%s",
    async (_case: string, initial: readonly Preferences[], changes: HttpEventChanges, status: number) => {
      const { handler } = harness(initial);

      const result: APIGatewayProxyStructuredResultV2 = await invoke(handler, changes);

      expect(result.statusCode).toBe(status);
      expect(result.headers?.["content-type"]).toBe("application/json");
      expect(() => JSON.parse(result.body ?? "") as unknown).not.toThrow();
    },
  );

  it("500 use case failure", async () => {
    const handler: ApiHandler = createGetPreferencesHandler({
      getPreferences: { execute: (): Promise<Preferences> => Promise.reject(new Error("boom")) },
      logger: new RecordingLogSink(),
    });

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler);

    expect(result.statusCode).toBe(500);
    expect(result.headers?.["content-type"]).toBe("application/json");
    expect(() => JSON.parse(result.body ?? "") as unknown).not.toThrow();
  });
});

describe("R9.5 the handler adds the Lambda context to its logger before it reads", () => {
  it("calls addContext once with the invocation's context, before the repository read", async () => {
    const { handler, logger, journal } = harness([storedPreferences()]);
    const context: Context = lambdaContext(FUNCTION_NAME);

    await handler(httpEvent("http-get-preferences"), context);

    expect(logger.contexts).toHaveLength(1);
    expect(logger.contexts[0]).toBe(context);
    expect(journal).toEqual(["addContext", READ]);
  });
});
