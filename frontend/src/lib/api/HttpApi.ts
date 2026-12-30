// The Http_Api_Client (S10 R11): the Api_Client adapter over the S07 HTTP API. It takes `fetch` and a token source
// as options, so its tests run against a recording fetch and no request-mocking library (R11.8).
import "../../config/zodConfig";
import {
  CourtsResponse,
  ErrorResponse,
  NotificationsResponse,
  PreferencesBody,
  PreferencesResponse,
  ROUTES,
} from "@tennis/api-contracts";
import type { Api } from "./Api";
import { ApiError, ContractError, NetworkError } from "./errors";

/** What the client needs from the Auth_Service: the current ID token, or null when there is no session. */
export interface TokenSource {
  getIdToken(options: { forceRefresh: boolean }): Promise<string | null>;
}

export interface HttpApiOptions {
  /** The Runtime_Config `apiUrl`: the HTTP API's origin, with no stage and no trailing slash. */
  readonly apiUrl: string;
  readonly fetch: typeof fetch;
  readonly tokens: TokenSource;
  /** Called once when the session can't be recovered: no token, or a 401 after a forced refresh (R11.6, R9.11). */
  readonly onSessionEnded: () => void;
}

/**
 * The shape of a Zod schema's `safeParse` this file relies on. Written out rather than imported, so the frontend
 * needn't depend on zod directly; the @tennis/api-contracts schemas fit it.
 */
interface Schema<T> {
  safeParse(data: unknown): { readonly success: true; readonly data: T } | { readonly success: false };
}

interface Outgoing {
  readonly method: "GET" | "PUT";
  readonly path: string;
  readonly body?: string;
}

/** The parts of a response the client uses, read in full while network errors can still be told apart. */
interface Answer {
  readonly status: number;
  readonly ok: boolean;
  readonly text: string;
}

const SESSION_ENDED_MESSAGE: string = "Your session has ended. Please sign in again.";

export class HttpApi implements Api {
  private readonly apiUrl: string;

  constructor(private readonly options: HttpApiOptions) {
    // A trailing slash would give "//me/preferences", which API Gateway doesn't route.
    this.apiUrl = options.apiUrl.replace(/\/+$/, "");
  }

  async listCourts(): Promise<CourtsResponse> {
    const answer: Answer = await this.exchange({ method: "GET", path: ROUTES.courts });
    return bodyOf<CourtsResponse>(answer, CourtsResponse, "courts");
  }

  async getPreferences(): Promise<PreferencesResponse | null> {
    const answer: Answer = await this.exchange({ method: "GET", path: ROUTES.preferences });
    // A user who has never saved has no preferences item; the screens send them to /setup (R11.5).
    if (answer.status === 404) return null;
    return bodyOf<PreferencesResponse>(answer, PreferencesResponse, "preferences");
  }

  async savePreferences(body: PreferencesBody): Promise<PreferencesResponse> {
    // The editor validates first, so a failure here is a bug; catching it before sending keeps the API's 400 for
    // what only the backend knows (R11.7).
    const checked = PreferencesBody.safeParse(body);
    if (!checked.success) throw new ContractError("The preferences to save don't match PreferencesBody");
    const answer: Answer = await this.exchange({
      method: "PUT",
      path: ROUTES.preferences,
      body: JSON.stringify(checked.data),
    });
    return bodyOf<PreferencesResponse>(answer, PreferencesResponse, "preferences");
  }

  async listNotifications(cursor?: string): Promise<NotificationsResponse> {
    // Cursors are base64, so `+`, `/` and `=` must be encoded to survive the query string.
    const path: string =
      cursor === undefined ? ROUTES.notifications : `${ROUTES.notifications}?cursor=${encodeURIComponent(cursor)}`;
    const answer: Answer = await this.exchange({ method: "GET", path });
    return bodyOf<NotificationsResponse>(answer, NotificationsResponse, "notifications");
  }

  /**
   * Sends the request with the current ID token. A 401 usually means the token expired between the library's check
   * and API Gateway's, so one forced refresh and one repeat recover it; a second 401 means the session is gone
   * (R11.6).
   */
  private async exchange(request: Outgoing): Promise<Answer> {
    const first: Answer = await this.attempt(request, false);
    if (first.status !== 401) return first;
    const repeat: Answer = await this.attempt(request, true);
    if (repeat.status === 401) this.options.onSessionEnded();
    return repeat;
  }

  private async attempt(request: Outgoing, forceRefresh: boolean): Promise<Answer> {
    const token: string | null = await this.options.tokens.getIdToken({ forceRefresh });
    if (token === null) {
      this.options.onSessionEnded();
      throw new ApiError(401, SESSION_ENDED_MESSAGE);
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (request.body !== undefined) headers["Content-Type"] = "application/json";
    // Called through a local, not as this.options.fetch(...): a browser's fetch throws "Illegal invocation" when
    // `this` is anything but the window or undefined.
    const send: typeof fetch = this.options.fetch;
    try {
      const response: Response = await send(`${this.apiUrl}${request.path}`, {
        method: request.method,
        headers,
        body: request.body,
      });
      // Reading the body inside the try makes a connection dropped mid-body a NetworkError too.
      return { status: response.status, ok: response.ok, text: await response.text() };
    } catch (cause: unknown) {
      throw new NetworkError({ cause });
    }
  }
}

/** The parsed 2xx body, or the ApiError for a non-2xx answer (R11.3, R11.4). */
function bodyOf<T>(answer: Answer, schema: Schema<T>, what: string): T {
  if (!answer.ok) throw apiErrorOf(answer);
  const parsed = schema.safeParse(jsonOf(answer.text));
  if (parsed.success) return parsed.data;
  throw new ContractError(`The ${what} response doesn't match its contract`);
}

function apiErrorOf(answer: Answer): ApiError {
  // The handlers' bodies and API Gateway's own 401 and 429 bodies ({"message": ...}) all pass ErrorResponse; a
  // proxy's HTML error page doesn't, and still needs a message for the screens.
  const parsed = ErrorResponse.safeParse(jsonOf(answer.text));
  return parsed.success
    ? new ApiError(answer.status, parsed.data.message, parsed.data.details)
    : new ApiError(answer.status, `The request failed with status ${answer.status}`);
}

/** The body as JSON, or undefined when it isn't JSON, which every schema then rejects. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
