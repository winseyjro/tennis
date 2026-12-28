import { type NotFoundError as RouteNotFoundError, Router } from "@aws-lambda-powertools/event-handler/http";
import type { RequestContext } from "@aws-lambda-powertools/event-handler/types";
import { NotificationsQuery, ROUTES } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import type { Page } from "../../application/ports/Page";
import type { ListNotifications } from "../../application/use-cases/ListNotifications";
import type { Notification } from "../../domain/notifications/Notification";
import { identityFrom, type IdentityResult } from "../shared/auth";
import { errorResponse, jsonResponse, toErrorResponse } from "../shared/httpErrors";
import type { LogSink } from "../shared/observability";
import type { ApiHandler } from "./createGetPreferencesHandler";
import { toNotificationsResponse } from "./mappers";

// Re-exported so list-notifications.ts can annotate its handler while importing only its own factory (R14.2).
export type { ApiHandler };

/** The body of the 404 the Router's notFound handler answers: fixed, so the response never echoes the path. */
const ROUTE_NOT_FOUND_MESSAGE: string = "Not found";
const INVALID_QUERY_MESSAGE: string = "Invalid request";
// A fixed text rather than Zod's message, so the 400 body and the log line never echo the cursor (R9.4).
const INVALID_CURSOR_DETAIL: string = "cursor must be 1-512 characters";

export interface ListNotificationsHandlerDeps {
  readonly listNotifications: Pick<ListNotifications, "execute">;
  readonly logger: LogSink;
}

/**
 * The list-notifications handler (AP-11), built from its use case and logger so tests can run it without
 * composition. Same shape as the get-preferences handler: one Router, one route that returns Web Responses and
 * catches every error itself (D10), and no `validation` option, because the Router would answer 422 (D9).
 */
export function createListNotificationsHandler(deps: ListNotificationsHandlerDeps): ApiHandler {
  // No `logger` option: the Router then logs only its own warnings and errors to console, and with every error
  // caught below and a notFound handler registered, none of those paths carries request data (R9.4).
  const app: Router = new Router();

  app.get(ROUTES.notifications, async (reqCtx: RequestContext): Promise<Response> => {
    const routeKey: string = routeKeyOf(reqCtx);
    try {
      // Identity comes only from the authorizer's claims on the Lambda event (R5.1, D10).
      const caller: IdentityResult = identityFrom(reqCtx.event);
      if (!caller.ok) {
        deps.logger.warn("request rejected", { routeKey, status: 401, reason: caller.reason });
        return errorResponse(401, caller.reason);
      }
      const query = NotificationsQuery.safeParse(queryOf(reqCtx));
      if (!query.success) {
        deps.logger.warn("request rejected", { routeKey, status: 400, reason: INVALID_CURSOR_DETAIL });
        return errorResponse(400, INVALID_QUERY_MESSAGE, [INVALID_CURSOR_DETAIL]);
      }
      // The cursor is opaque here: the repository checks it was issued for this caller (R8.2, R8.4).
      const page: Page<Notification> = await deps.listNotifications.execute(caller.identity.userId, query.data.cursor);
      return jsonResponse(200, toNotificationsResponse(page));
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

/**
 * The query parameters as API Gateway decoded them. The event's map is used rather than the request URL's search
 * params, because URLSearchParams would read a literal `+` as a space and change the cursor (R8.2).
 */
function queryOf(reqCtx: RequestContext): Readonly<Record<string, string | undefined>> {
  if (reqCtx.responseType === "ApiGatewayV2") return reqCtx.event.queryStringParameters ?? {};
  // Only a payload-2.0 event comes from API Gateway; anything else is read from its URL.
  return Object.fromEntries(new URL(reqCtx.req.url).searchParams);
}

/** The HTTP API route key (`GET /me/notifications`), so log lines name the route as the access log does. */
function routeKeyOf(reqCtx: RequestContext): string {
  if (reqCtx.responseType === "ApiGatewayV2") return reqCtx.event.routeKey;
  // Only a payload-2.0 event has a route key; anything else is named by its method and path.
  return `${reqCtx.req.method} ${new URL(reqCtx.req.url).pathname}`;
}

/**
 * The response for an error thrown while handling the request, and its log line (D12). A 4xx is logged with the
 * error's name and message only: a ValidationError's details can echo request values, and Powertools would log every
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
