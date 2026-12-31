import { type NotFoundError as RouteNotFoundError, Router } from "@aws-lambda-powertools/event-handler/http";
import type { RequestContext } from "@aws-lambda-powertools/event-handler/types";
import { ROUTES } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import type { CourtList, ListCourts } from "../../application/use-cases/ListCourts";
import type { Court } from "../../domain/courts/Court";
import { identityFrom, type IdentityResult } from "../shared/auth";
import { errorResponse, jsonResponse, toErrorResponse } from "../shared/httpErrors";
import type { LogSink } from "../shared/observability";
import type { ApiHandler } from "./createGetPreferencesHandler";
import { toCourtsResponse } from "./mappers";

// Re-exported so list-courts.ts can annotate its handler while importing only its own factory (R14.2).
export type { ApiHandler };

/** The body of the 404 the Router's notFound handler answers: fixed, so the response never echoes the path. */
const ROUTE_NOT_FOUND_MESSAGE: string = "Not found";
// The catalogue changes only with a deploy, so the SPA may reuse the body for an hour (S10 R2.4). Private, because
// the route sits behind the authorizer and a shared cache must not answer a caller who hasn't signed in.
const CACHE_CONTROL: string = "private, max-age=3600";

export interface ListCourtsHandlerDeps {
  readonly listCourts: Pick<ListCourts, "execute">;
  /** The booking template builder, passed in by the composition builder because entrypoints may not import adapters. */
  readonly bookingUrlTemplate: (venue: Court["venue"]) => string;
  readonly logger: LogSink;
}

/**
 * The list-courts handler (S10 R2), built from its use case, template builder and logger so tests can run it without
 * composition. Same shape as the S07 handlers: one Router, one route that returns Web Responses and catches every
 * error itself, and no `validation` option, because the Router would answer 422.
 */
export function createListCourtsHandler(deps: ListCourtsHandlerDeps): ApiHandler {
  // No `logger` option: the Router then logs only its own warnings and errors to console, and with every error
  // caught below and a notFound handler registered, none of those paths carries request data.
  const app: Router = new Router();

  app.get(ROUTES.courts, async (reqCtx: RequestContext): Promise<Response> => {
    const routeKey: string = routeKeyOf(reqCtx);
    try {
      // The body is the same for every caller, but the route still requires an ID token, as the S07 routes do (R2.3).
      const caller: IdentityResult = identityFrom(reqCtx.event);
      if (!caller.ok) {
        deps.logger.warn("request rejected", { routeKey, status: 401, reason: caller.reason });
        return errorResponse(401, caller.reason);
      }
      const list: CourtList = deps.listCourts.execute();
      const response: Response = jsonResponse(200, toCourtsResponse(list, deps.bookingUrlTemplate));
      // Only on the 200: a cached 401 or 500 would outlive the sign-in or fix that should clear it.
      response.headers.set("cache-control", CACHE_CONTROL);
      return response;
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

/** The HTTP API route key (`GET /courts`), so log lines name the route as the access log does. */
function routeKeyOf(reqCtx: RequestContext): string {
  if (reqCtx.responseType === "ApiGatewayV2") return reqCtx.event.routeKey;
  // Only a payload-2.0 event has a route key; anything else is named by its method and path.
  return `${reqCtx.req.method} ${new URL(reqCtx.req.url).pathname}`;
}

/**
 * The response for an error thrown while handling the request, and its log line. The error is logged as a plain
 * object, because Powertools would log every own property of an Error instance; a 500 adds the stack for debugging.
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
