// The Http_Api_Client against a recording fetch (S10 R11.1 to R11.8). The token source is the minimal shape the
// client needs from the Auth_Service: getIdToken({ forceRefresh }) resolving to the ID token, or null with no session.
import { ROUTES } from "@tennis/api-contracts";
import type { NotificationsResponse, PreferencesBody } from "@tennis/api-contracts";
import { ApiError, ContractError, NetworkError } from "../../../src/lib/api/errors";
import { HttpApi, type TokenSource } from "../../../src/lib/api/HttpApi";
import { COURTS_RESPONSE, NOTIFICATIONS_PAGE, PREFERENCES_BODY, PREFERENCES_RESPONSE } from "../../fixtures/api";
import { recordingFetch, type RecordingFetch, type Reply } from "./recordingFetch";
// The shape of PreferencesApi.apiEndpoint, which S09 writes into config.json: an origin, no stage, no trailing slash.
const API_URL: string = "https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com";
const ID_TOKEN: string = "id-token-1";
const REFRESHED_ID_TOKEN: string = "id-token-2";
const UNAUTHORIZED: Reply = { status: 401, json: { message: "Unauthorized" } };
interface Tokens {
  readonly source: TokenSource;
  readonly calls: readonly { forceRefresh: boolean }[];
}
/** A token source that answers `current` normally and `refreshed` on a forced refresh; null means no session. */
function tokens(current: string | null = ID_TOKEN, refreshed: string | null = REFRESHED_ID_TOKEN): Tokens {
  const calls: { forceRefresh: boolean }[] = [];
  return {
    calls,
    source: {
      async getIdToken(options: { forceRefresh: boolean }): Promise<string | null> {
        calls.push({ forceRefresh: options.forceRefresh });
        return options.forceRefresh ? refreshed : current;
      },
    },
  };
}
interface Harness {
  readonly api: HttpApi;
  readonly http: RecordingFetch;
  readonly tokens: Tokens;
  readonly onSessionEnded: jest.Mock<void, []>;
}
function harness(replies: readonly Reply[], tokenSource: Tokens = tokens()): Harness {
  const http: RecordingFetch = recordingFetch(...replies);
  const onSessionEnded: jest.Mock<void, []> = jest.fn<void, []>();
  const api: HttpApi = new HttpApi({ apiUrl: API_URL, fetch: http.fetch, tokens: tokenSource.source, onSessionEnded });
  return { api, http, tokens: tokenSource, onSessionEnded };
}
/** Resolves to what the promise rejects with, so a test can check the error's type and fields together. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("Expected the call to reject, but it resolved");
}
async function apiErrorOf(promise: Promise<unknown>): Promise<ApiError> {
  const error: unknown = await rejectionOf(promise);
  if (error instanceof ApiError) return error;
  throw new Error(`Expected an ApiError, got ${String(error)}`, { cause: error });
}
/** Each Api_Client call, with a 2xx body it accepts, so a case can run against every route. */
const CALLS: readonly {
  readonly name: string;
  readonly call: (api: HttpApi) => Promise<unknown>;
  readonly ok: unknown;
}[] = [
    { name: "listCourts", call: (api: HttpApi) => api.listCourts(), ok: COURTS_RESPONSE },
    { name: "getPreferences", call: (api: HttpApi) => api.getPreferences(), ok: PREFERENCES_RESPONSE },
    {
      name: "savePreferences",
      call: (api: HttpApi) => api.savePreferences(PREFERENCES_BODY),
      ok: PREFERENCES_RESPONSE,
    },
    { name: "listNotifications", call: (api: HttpApi) => api.listNotifications(), ok: NOTIFICATIONS_PAGE },
  ];
describe("R11.1 URLs from apiUrl and ROUTES", () => {
  it("sends GET to apiUrl + ROUTES.courts", async () => {
    const { api, http } = harness([{ status: 200, json: COURTS_RESPONSE }]);
    await api.listCourts();
    expect(http.requests.map((request) => request.url)).toEqual([`${API_URL}${ROUTES.courts}`]);
    expect(http.requests[0]?.url).toBe("https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com/courts");
    expect(http.requests[0]?.init.method ?? "GET").toBe("GET");
  });
  it("sends GET to apiUrl + ROUTES.preferences", async () => {
    const { api, http } = harness([{ status: 200, json: PREFERENCES_RESPONSE }]);
    await api.getPreferences();
    expect(http.requests.map((request) => request.url)).toEqual([`${API_URL}${ROUTES.preferences}`]);
    expect(http.requests[0]?.init.method ?? "GET").toBe("GET");
  });
  it("sends PUT to apiUrl + ROUTES.preferences", async () => {
    const { api, http } = harness([{ status: 200, json: PREFERENCES_RESPONSE }]);
    await api.savePreferences(PREFERENCES_BODY);
    expect(http.requests.map((request) => request.url)).toEqual([`${API_URL}${ROUTES.preferences}`]);
    expect(http.requests[0]?.init.method).toBe("PUT");
  });
  it("sends GET to apiUrl + ROUTES.notifications with no query string for the first page", async () => {
    const { api, http } = harness([{ status: 200, json: NOTIFICATIONS_PAGE }]);
    await api.listNotifications();
    expect(http.requests.map((request) => request.url)).toEqual([`${API_URL}${ROUTES.notifications}`]);
    expect(http.requests[0]?.init.method ?? "GET").toBe("GET");
  });
  it("passes a cursor as the percent-encoded `cursor` query parameter, so `+`, `/` and `=` survive", async () => {
    const cursor: string = "eyJwayI6InVzZXIjMSJ9+/=";
    const { api, http } = harness([{ status: 200, json: { items: [], nextCursor: null } }]);
    await api.listNotifications(cursor);
    const url: URL = new URL(http.requests[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(`${API_URL}${ROUTES.notifications}`);
    expect(url.search).toBe(`?cursor=${encodeURIComponent(cursor)}`);
    expect(url.searchParams.get("cursor")).toBe(cursor);
  });
});
describe("R11.2 the Bearer ID token", () => {
  it.each(CALLS)("$name sends Authorization: Bearer <ID token> from the token source", async ({ call, ok }) => {
    const { api, http, tokens: source } = harness([{ status: 200, json: ok }]);
    await call(api);
    expect(http.headersOf(0).get("authorization")).toBe(`Bearer ${ID_TOKEN}`);
    expect(source.calls).toEqual([{ forceRefresh: false }]);
  });
  it("reads the token for each request, so a token the Auth_Service has refreshed meanwhile is used", async () => {
    let current: string = "id-token-a";
    const source: TokenSource = { getIdToken: async () => current };
    const http: RecordingFetch = recordingFetch(
      { status: 200, json: COURTS_RESPONSE },
      { status: 200, json: COURTS_RESPONSE },
    );
    const api: HttpApi = new HttpApi({ apiUrl: API_URL, fetch: http.fetch, tokens: source, onSessionEnded: jest.fn() });
    await api.listCourts();
    current = "id-token-b";
    await api.listCourts();
    expect([http.headersOf(0).get("authorization"), http.headersOf(1).get("authorization")]).toEqual([
      "Bearer id-token-a",
      "Bearer id-token-b",
    ]);
  });
  it("makes no request and ends the session when there is no session to take a token from", async () => {
    const { api, http, onSessionEnded } = harness([], tokens(null, null));
    const error: ApiError = await apiErrorOf(api.listCourts());
    expect(error.status).toBe(401);
    expect(http.requests).toHaveLength(0);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });
});
describe("R11.3 2xx bodies are schema-checked", () => {
  it.each(CALLS)("$name resolves to the parsed body", async ({ call, ok }) => {
    const { api } = harness([{ status: 200, json: ok }]);
    await expect(call(api)).resolves.toEqual(ok);
  });
  it("returns the last notifications page with nextCursor null", async () => {
    const lastPage: NotificationsResponse = { items: NOTIFICATIONS_PAGE.items, nextCursor: null };
    const { api } = harness([{ status: 200, json: lastPage }]);
    await expect(api.listNotifications("some-cursor")).resolves.toEqual(lastPage);
  });
  // `call` indexes CALLS: 0 courts, 1 get preferences, 2 save preferences, 3 notifications.
  const SCHEMA_FAILURES: readonly { readonly name: string; readonly reply: Reply; readonly call: number }[] = [
    { name: "courts without limits", reply: { status: 200, json: { courts: COURTS_RESPONSE.courts } }, call: 0 },
    {
      name: "courts with an http booking template",
      reply: {
        status: 200,
        json: {
          ...COURTS_RESPONSE,
          courts: [
            {
              id: "x",
              name: "X",
              providerName: "X",
              bookingUrlTemplate: "http://example.com/{date}",
              lat: 51.5,
              lng: -0.1,
              area: "X",
              courtCount: 1,
            },
          ],
        },
      },
      call: 0,
    },
    {
      name: "preferences with an unknown key",
      reply: { status: 200, json: { ...PREFERENCES_RESPONSE, admin: true } },
      call: 1,
    },
    {
      name: "saved preferences with no courts",
      reply: { status: 200, json: { ...PREFERENCES_RESPONSE, courts: [] } },
      call: 2,
    },
    {
      name: "notifications without nextCursor",
      reply: { status: 200, json: { items: NOTIFICATIONS_PAGE.items } },
      call: 3,
    },
    { name: "a body that isn't JSON", reply: { status: 200, text: "<html>Bad gateway</html>" }, call: 0 },
    { name: "a JSON null body", reply: { status: 200, json: null }, call: 1 },
  ];
  it.each(SCHEMA_FAILURES)("rejects $name with a ContractError, not an ApiError", async ({ reply, call }) => {
    const { api } = harness([reply]);
    const error: unknown = await rejectionOf(CALLS[call]?.call(api) ?? Promise.resolve());
    expect(error).toBeInstanceOf(ContractError);
    expect(error).not.toBeInstanceOf(ApiError);
  });
});
describe("R11.4 ApiError from non-2xx answers", () => {
  it("carries the status, message and details of an ErrorResponse body", async () => {
    const { api } = harness([
      { status: 400, json: { message: "Invalid preferences", details: ["courts: unknown court x"] } },
    ]);
    const error: ApiError = await apiErrorOf(api.savePreferences(PREFERENCES_BODY));
    expect(error).toBeInstanceOf(Error);
    expect({ status: error.status, message: error.message, details: error.details }).toEqual({
      status: 400,
      message: "Invalid preferences",
      details: ["courts: unknown court x"],
    });
  });
  it.each([
    { status: 403, message: "Email address not verified" },
    { status: 429, message: "Too Many Requests" },
    { status: 500, message: "Internal server error" },
    { status: 503, message: "Service Unavailable" },
  ])("$status with { message } gives that message and no details", async ({ status, message }) => {
    const { api } = harness([{ status, json: { message } }]);
    const error: ApiError = await apiErrorOf(api.listCourts());
    expect({ status: error.status, message: error.message, details: error.details }).toEqual({
      status,
      message,
      details: undefined,
    });
  });
  it("turns API Gateway's own {\"message\":\"Unauthorized\"} into an ApiError once the repeat also fails", async () => {
    const { api } = harness([UNAUTHORIZED, UNAUTHORIZED]);
    const error: ApiError = await apiErrorOf(api.getPreferences());
    expect({ status: error.status, message: error.message, details: error.details }).toEqual({
      status: 401,
      message: "Unauthorized",
      details: undefined,
    });
  });
  it.each([
    { name: "a body that isn't JSON", reply: { status: 502, text: "<html>Bad gateway</html>" } },
    { name: "a body that fails ErrorResponse", reply: { status: 502, json: { error: "upstream" } } },
    { name: "an empty body", reply: { status: 504, text: "" } },
  ])("still gives an ApiError with the status and a non-empty message for $name", async ({ reply }) => {
    const { api } = harness([reply]);
    const error: ApiError = await apiErrorOf(api.listCourts());
    expect(error.status).toBe(reply.status);
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.details).toBeUndefined();
  });
  it("rejects with a NetworkError carrying the cause when fetch itself fails", async () => {
    const failure: TypeError = new TypeError("Failed to fetch");
    const { api, onSessionEnded } = harness([{ reject: failure }]);
    const error: unknown = await rejectionOf(api.listCourts());
    expect(error).toBeInstanceOf(NetworkError);
    expect(error).not.toBeInstanceOf(ApiError);
    expect((error as NetworkError).cause).toBe(failure);
    expect(onSessionEnded).not.toHaveBeenCalled();
  });
});
describe("R11.5 404 preferences", () => {
  it("GET /me/preferences answering 404 resolves to null (first run)", async () => {
    const { api } = harness([{ status: 404, json: { message: "Preferences not found" } }]);
    await expect(api.getPreferences()).resolves.toBeNull();
  });
  it.each([
    { name: "listCourts", call: (api: HttpApi) => api.listCourts() },
    { name: "savePreferences", call: (api: HttpApi) => api.savePreferences(PREFERENCES_BODY) },
    { name: "listNotifications", call: (api: HttpApi) => api.listNotifications() },
  ])("a 404 from $name is still an ApiError", async ({ call }) => {
    const { api } = harness([{ status: 404, json: { message: "Not found" } }]);
    const error: ApiError = await apiErrorOf(call(api));
    expect(error.status).toBe(404);
  });
});
describe("R11.6 one forced refresh and one repeat on 401", () => {
  it("refreshes the token, repeats the request with the new token and resolves to its body", async () => {
    const { api, http, tokens: source, onSessionEnded } = harness([
      UNAUTHORIZED,
      { status: 200, json: COURTS_RESPONSE },
    ]);
    await expect(api.listCourts()).resolves.toEqual(COURTS_RESPONSE);
    expect(http.requests.map((request) => request.url)).toEqual([
      `${API_URL}${ROUTES.courts}`,
      `${API_URL}${ROUTES.courts}`,
    ]);
    expect([http.headersOf(0).get("authorization"), http.headersOf(1).get("authorization")]).toEqual([
      `Bearer ${ID_TOKEN}`,
      `Bearer ${REFRESHED_ID_TOKEN}`,
    ]);
    expect(source.calls).toEqual([{ forceRefresh: false }, { forceRefresh: true }]);
    expect(onSessionEnded).not.toHaveBeenCalled();
  });
  it("repeats a PUT with the same method and body", async () => {
    const { api, http } = harness([UNAUTHORIZED, { status: 200, json: PREFERENCES_RESPONSE }]);
    await expect(api.savePreferences(PREFERENCES_BODY)).resolves.toEqual(PREFERENCES_RESPONSE);
    expect(http.requests.map((request) => request.init.method)).toEqual(["PUT", "PUT"]);
    expect(http.requests[1]?.init.body).toBe(http.requests[0]?.init.body);
  });
  it("ends the session after a second 401, with exactly two requests", async () => {
    const { api, http, tokens: source, onSessionEnded } = harness([UNAUTHORIZED, UNAUTHORIZED]);
    const error: ApiError = await apiErrorOf(api.listNotifications());
    expect(error.status).toBe(401);
    expect(http.requests).toHaveLength(2);
    expect(source.calls).toEqual([{ forceRefresh: false }, { forceRefresh: true }]);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });
  it("ends the session without repeating when the refresh reports no session", async () => {
    const { api, http, onSessionEnded } = harness([UNAUTHORIZED], tokens(ID_TOKEN, null));
    const error: ApiError = await apiErrorOf(api.getPreferences());
    expect(error.status).toBe(401);
    expect(http.requests).toHaveLength(1);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });
  it("gives the repeat's own error when the repeat fails some other way, without ending the session", async () => {
    const { api, http, onSessionEnded } = harness([
      UNAUTHORIZED,
      { status: 500, json: { message: "Internal server error" } },
    ]);
    const error: ApiError = await apiErrorOf(api.listCourts());
    expect(error.status).toBe(500);
    expect(http.requests).toHaveLength(2);
    expect(onSessionEnded).not.toHaveBeenCalled();
  });
  it.each([400, 403, 404, 429, 500])("doesn't refresh or repeat on %i", async (status: number) => {
    const { api, http, tokens: source, onSessionEnded } = harness([{ status, json: { message: "No" } }]);
    await rejectionOf(api.listCourts());
    expect(http.requests).toHaveLength(1);
    expect(source.calls).toEqual([{ forceRefresh: false }]);
    expect(onSessionEnded).not.toHaveBeenCalled();
  });
});
describe("R11.7 the PUT body passes PreferencesBody", () => {
  it("sends the body as JSON with Content-Type application/json", async () => {
    const { api, http } = harness([{ status: 200, json: PREFERENCES_RESPONSE }]);
    await api.savePreferences(PREFERENCES_BODY);
    expect(http.headersOf(0).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(http.requests[0]?.init.body))).toEqual(PREFERENCES_BODY);
  });
  it.each([
    { name: "an unknown key", body: { ...PREFERENCES_BODY, email: "someone@example.com" } },
    { name: "a non-boolean active", body: { ...PREFERENCES_BODY, active: "yes" } },
    {
      name: "a window with a missing field",
      body: { ...PREFERENCES_BODY, dayTimeWindows: [{ day: 1, hourStart: 9 }] },
    },
  ])("rejects a body with $name with a ContractError and sends nothing", async ({ body }) => {
    const { api, http } = harness([{ status: 200, json: PREFERENCES_RESPONSE }]);
    const error: unknown = await rejectionOf(api.savePreferences(body as unknown as PreferencesBody));
    expect(error).toBeInstanceOf(ContractError);
    expect(http.requests).toHaveLength(0);
  });
});
