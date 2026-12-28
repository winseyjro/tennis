import { type NotFoundError as RouteNotFoundError, Router } from "@aws-lambda-powertools/event-handler/http";
import type { RequestContext } from "@aws-lambda-powertools/event-handler/types";
import { PreferencesBody, ROUTES } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import type { SavePreferences } from "../../application/use-cases/SavePreferences";
import type { Preferences } from "../../domain/preferences/Preferences";
import { identityFrom, type IdentityResult } from "../shared/auth";
import { errorResponse, jsonResponse, toErrorResponse } from "../shared/httpErrors";
import type { LogSink } from "../shared/observability";
import type { ApiHandler } from "./createGetPreferencesHandler";
import { bodyIssues, toPreferencesInput, toPreferencesResponse } from "./mappers";

// Re-exported so put-preferences.ts can annotate its handler while importing only its own factory (R14.2).
export type { ApiHandler };

/** The body of the 404 the Router's notFound handler answers: fixed, so the response never echoes the path. */
const ROUTE_NOT_FOUND_MESSAGE: string = "Not found";

const EMAIL_NOT_VERIFIED_MESSAGE: string = "email address not verified";
const INVALID_BODY_MESSAGE: string = "Invalid request body";
const NOT_A_JSON_OBJECT_DETAIL: string = "body must be a JSON object";

export interface PutPreferencesHandlerDeps {
  readonly savePreferences: Pick<SavePreferences, "execute">;
  readonly logger: LogSink;
}

/**
 * The put-preferences handler (AP-10), built from its use case and logger so tests can run it without composition.
 * One Router with one route: the route handler returns Web Responses and catches every error itself, so the Router
 * never builds an error body or writes a log line of its own (D10). The body is checked with `safeParse` rather than
 * the Router's `validation` option, because that option answers a failed validation with 422 (D9).
 */
export function createPutPreferencesHandler(deps: PutPreferencesHandlerDeps): ApiHandler {
  // No `logger` option: the Router then logs only its own warnings and errors to console, and with every error
  // caught below and a notFound handler registered, none of those paths carries request data (R9.4).
  const app: Router = new Router();

  app.put(ROUTES.preferences, async (reqCtx: RequestContext): Promise<Response> => {
    const routeKey: string = routeKeyOf(reqCtx);
    try {
      // Identity comes only from the authorizer's claims on the Lambda event (R5.1, D10).
      const caller: IdentityResult = identityFrom(reqCtx.event);
      if (!caller.ok) {
        deps.logger.warn("request rejected", { routeKey, status: 401, reason: caller.reason });
        return errorResponse(401, caller.reason);
      }
      // The email is copied into preferences the notifier sends to, so only a verified address is saved (D11, R5.4).
      if (!caller.identity.emailVerified) {
        deps.logger.warn("request rejected", { routeKey, status: 403, reason: EMAIL_NOT_VERIFIED_MESSAGE });
        return errorResponse(403, EMAIL_NOT_VERIFIED_MESSAGE);
      }

      const json: { readonly ok: true; readonly value: unknown } | { readonly ok: false } = parseJson(
        await reqCtx.req.text(),
      );
      if (!json.ok) {
        // The reason is fixed text: the body, or a parser message quoting it, must never reach the log (R9.4).
        deps.logger.warn("request rejected", { routeKey, status: 400, reason: NOT_A_JSON_OBJECT_DETAIL });
        return errorResponse(400, INVALID_BODY_MESSAGE, [NOT_A_JSON_OBJECT_DETAIL]);
      }
      const body = PreferencesBody.safeParse(json.value);
      if (!body.success) {
        // The details name the failing fields and can echo body values, so they go to the client only (D12).
        deps.logger.warn("request rejected", { routeKey, status: 400, reason: INVALID_BODY_MESSAGE });
        return errorResponse(400, INVALID_BODY_MESSAGE, bodyIssues(body.error));
      }

      const saved: Preferences = await deps.savePreferences.execute(toPreferencesInput(caller.identity, body.data));
      // Counts and the flag only: the email, name and court IDs stay out of the log (R9.3, R9.4).
      deps.logger.info("preferences saved", {
        userId: saved.userId.value,
        courts: saved.courts.length,
        windows: saved.windows.length,
        active: saved.active,
      });
      return jsonResponse(200, toPreferencesResponse(saved));
    } catch (error: unknown) {
      return failureResponse(deps.logger, routeKey, error);
    }
  });

  // API Gateway sends this function only its own route, so this answers events that reach it some other way.
  app.notFound(async (error: RouteNotFoundError, reqCtx: RequestContext): Promise<Response> => {
    deps.logger.warn("request rejected", {
      routeKey: routeKeyOf(reqCtx),
      status: 404,
      error: { name: error.name, message: error.message },
    });
    return errorResponse(404, ROUTE_NOT_FOUND_MESSAGE);
  });

  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
    context: Context,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    deps.logger.addContext(context);
    return app.resolve(event, context);
  };
}

// A result rather than a throw, so a parse failure can't reach failureResponse and log the parser's message.
function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** The HTTP API route key (`PUT /me/preferences`), so log lines name the route as the access log does. */
function routeKeyOf(reqCtx: RequestContext): string {
  if (reqCtx.responseType === "ApiGatewayV2") return reqCtx.event.routeKey;
  // Only a payload-2.0 event has a route key; anything else is named by its method and path.
  return `${reqCtx.req.method} ${new URL(reqCtx.req.url).pathname}`;
}

/**
 * The response for an error thrown while handling the request, and its log line (D12). A 4xx is logged with the
 * error's name and message only: a ValidationError's details can echo body values, and Powertools would log every
 * own property of an Error instance. A 500 adds the stack for debugging (R9.1).
 */
function failureResponse(logger: LogSink, routeKey: string, error: unknown): Response {
  const { status, response } = toErrorResponse(error);
  const { name, message, stack } = describeError(error);
  if (status === 500) {
    logger.error("request failed", { routeKey, error: { name, message, stack } });
  } else {
    logger.warn("request rejected", { routeKey, status, error: { name, message } });
  }
  return response;
}

// Anything can be thrown in JavaScript; the log line needs a name and a message either way.
function describeError(error: unknown): { name: string; message: string; stack: string | undefined } {
  if (error instanceof Error) return { name: error.name, message: error.message, stack: error.stack };
  return { name: "Error", message: String(error), stack: undefined };
}
