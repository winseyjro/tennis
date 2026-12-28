import { type NotFoundError as RouteNotFoundError, Router } from "@aws-lambda-powertools/event-handler/http";
import type { RequestContext } from "@aws-lambda-powertools/event-handler/types";
import { ROUTES } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import type { GetPreferences } from "../../application/use-cases/GetPreferences";
import type { Preferences } from "../../domain/preferences/Preferences";
import { identityFrom, type IdentityResult } from "../shared/auth";
import { errorResponse, jsonResponse, toErrorResponse } from "../shared/httpErrors";
import type { LogSink } from "../shared/observability";
import { toPreferencesResponse } from "./mappers";

/** The body of the 404 the Router's notFound handler answers: fixed, so the response never echoes the path. */
const ROUTE_NOT_FOUND_MESSAGE: string = "Not found";

export interface GetPreferencesHandlerDeps {
  readonly getPreferences: Pick<GetPreferences, "execute">;
  readonly logger: LogSink;
}

/** The Lambda signature of every API handler: an HTTP API payload-2.0 event in, a structured result out. */
export type ApiHandler = (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context,
) => Promise<APIGatewayProxyStructuredResultV2>;

/**
 * The get-preferences handler (AP-09), built from its use case and logger so tests can run it without composition.
 * One Router with one route: the route handler returns Web Responses and catches every error itself, so the Router
 * never builds an error body or writes a log line of its own (D10). No `validation` option, because the Router would
 * answer a failed validation with 422 (D9).
 */
export function createGetPreferencesHandler(deps: GetPreferencesHandlerDeps): ApiHandler {
  // No `logger` option: the Router then logs only its own warnings and errors to console, and with every error
  // caught below and a notFound handler registered, none of those paths carries request data (R9.4).
  const app: Router = new Router();

  app.get(ROUTES.preferences, async (reqCtx: RequestContext): Promise<Response> => {
    const routeKey: string = routeKeyOf(reqCtx);
    try {
      // Identity comes only from the authorizer's claims on the Lambda event (R5.1, D10).
      const caller: IdentityResult = identityFrom(reqCtx.event);
      if (!caller.ok) {
        deps.logger.warn("request rejected", { routeKey, status: 401, reason: caller.reason });
        return errorResponse(401, caller.reason);
      }
      const preferences: Preferences = await deps.getPreferences.execute(caller.identity.userId);
      return jsonResponse(200, toPreferencesResponse(preferences));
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

/** The HTTP API route key (`GET /me/preferences`), so log lines name the route as the access log does. */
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
