// HTTP API payload-2.0 events for the API handler tests (tasks 4–6): the hand-written fixtures in
// backend/test/fixtures/events/, changed only where a case needs it, so every other field stays what API Gateway
// would send. The fixtures carry a Cognito ID token's claims as strings, because HTTP API passes JWT claims that way.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { loadEventFixture } from "../handlerFixtures";

export type HttpFixture =
  | "http-get-preferences"
  | "http-put-preferences"
  | "http-list-notifications"
  // S10: GET /courts, with the same caller as the other fixtures.
  | "http-list-courts";

/** The caller behind every fixture: their `sub`, `email` and `name` claims. */
export const FIXTURE_SUB: string = "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23";
export const FIXTURE_EMAIL: string = "alice@example.com";
export const FIXTURE_NAME: string = "Alice";

/** The body of http-put-preferences.json, parsed (design "Data Models" example). */
export const FIXTURE_PUT_BODY: Readonly<Record<string, unknown>> = {
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 6, hourStart: 10, hourEnd: 14 },
    { day: 0, hourStart: 10, hourEnd: 14 },
  ],
  active: true,
};

export interface HttpEventChanges {
  /**
   * Merged over the fixture's claims. A key set to `undefined` is removed; any other value, a non-string included,
   * replaces the claim, so a case can send `email_verified: true` or `name: 42`.
   */
  readonly claims?: Readonly<Record<string, unknown>>;
  /** True removes `requestContext.authorizer`, as for a request that carries no JWT claims at all. */
  readonly withoutAuthorizer?: boolean;
  /** A string replaces the body; null removes it, as API Gateway sends a request with no body. */
  readonly body?: string | null;
  /** Merged over the fixture's headers; a header set to `undefined` is removed. */
  readonly headers?: Readonly<Record<string, string | undefined>>;
  /**
   * Replaces `queryStringParameters` and `rawQueryString` together, since the Router builds the request URL from
   * `rawQueryString`. Null or `{}` removes both, as API Gateway omits the parameters when there is no query string.
   */
  readonly query?: Readonly<Record<string, string>> | null;
}

/** A fresh copy of the fixture with the given changes; nothing is shared between calls. */
export function httpEvent(name: HttpFixture, changes: HttpEventChanges = {}): APIGatewayProxyEventV2WithJWTAuthorizer {
  // loadEventFixture parses the file on every call, so the result is already a copy.
  const event = loadEventFixture(name) as APIGatewayProxyEventV2WithJWTAuthorizer;

  if (changes.claims !== undefined) {
    // Claims may be set to values outside @types/aws-lambda's claim type, because the identity check must cope.
    const claims: Record<string, unknown> = event.requestContext.authorizer.jwt.claims;
    for (const [key, value] of Object.entries(changes.claims)) {
      if (value === undefined) delete claims[key];
      else claims[key] = value;
    }
  }

  if (changes.withoutAuthorizer === true) {
    delete (event.requestContext as { authorizer?: unknown }).authorizer;
  }

  if (changes.headers !== undefined) {
    for (const [key, value] of Object.entries(changes.headers)) {
      if (value === undefined) delete event.headers[key];
      else event.headers[key] = value;
    }
  }

  if (changes.body !== undefined) {
    if (changes.body === null) {
      delete event.body;
      delete event.headers["content-length"];
    } else {
      event.body = changes.body;
      event.isBase64Encoded = false;
      event.headers["content-length"] = String(Buffer.byteLength(changes.body, "utf8"));
    }
  }

  if (changes.query !== undefined) {
    if (changes.query === null || Object.keys(changes.query).length === 0) {
      delete event.queryStringParameters;
      event.rawQueryString = "";
    } else {
      event.queryStringParameters = { ...changes.query };
      event.rawQueryString = new URLSearchParams({ ...changes.query }).toString();
    }
  }

  return event;
}
