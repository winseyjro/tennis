import type { ErrorResponse } from "@tennis/api-contracts";
import { NotFoundError, ValidationError } from "../../domain/shared/errors";

// No charset parameter: JSON is UTF-8 by definition (RFC 8259), and R9.2 names the header value exactly.
const JSON_HEADERS: Readonly<Record<string, string>> = { "content-type": "application/json" };

const INTERNAL_ERROR_MESSAGE: string = "Internal server error";

/** A response whose body is `body` as JSON. */
export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/** An Error_Response; the `details` key is left out when no details are given, as a 404 or a 500 has none. */
export function errorResponse(status: number, message: string, details?: readonly string[]): Response {
  const body: ErrorResponse = details === undefined ? { message } : { message, details: [...details] };
  return jsonResponse(status, body);
}

/** ValidationError → 400 { message, details }, NotFoundError → 404 { message }, anything else → 500. */
export function toErrorResponse(error: unknown): { status: 400 | 404 | 500; response: Response } {
  if (error instanceof ValidationError) {
    // A ValidationError with no details (a bad cursor) gets no details key, rather than an empty list.
    const details = error.details.length > 0 ? error.details : undefined;
    return { status: 400, response: errorResponse(400, error.message, details) };
  }
  if (error instanceof NotFoundError) {
    return { status: 404, response: errorResponse(404, error.message) };
  }
  // The error's message can name hosts, tables or keys, so it goes to the error log only, never to the client (R9.1).
  return { status: 500, response: errorResponse(500, INTERNAL_ERROR_MESSAGE) };
}
