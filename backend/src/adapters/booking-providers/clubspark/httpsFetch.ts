import type { ClientRequest, IncomingMessage } from "node:http";
import https, { type RequestOptions } from "node:https";

import type { Fetch } from "../better/BetterApiClient";

/** The shape of `https.request` the transport calls: a URL, options and a response callback. */
export type RequestFunction = (
  url: string | URL,
  options: RequestOptions,
  callback?: (response: IncomingMessage) => void,
) => ClientRequest;

// Statuses whose Response must have a null body; the Response constructor throws for any other body.
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set<number>([101, 204, 205, 304]);

/**
 * A `Fetch` built on `node:https` for ClubSpark's GET requests (S12 D15).
 *
 * Why not global `fetch`: probes from a developer machine on 2026-12-30 showed that Cloudflare in front of
 * clubspark.lta.org.uk answers Node's `fetch` (undici) with a 403 challenge (`cf-mitigated: challenge`, cf-ray
 * `a724b22069bc3840-LHR`), while curl, `node:https` and `node:http2` get 200 with the same headers. Raw Node TLS got
 * 200 with no ALPN and the 403 challenge when it offered ALPN `http/1.1`, as undici does (cf-ray
 * `a724b845bc01ca24-LHR`, `a724b86d6e9137aa-LHR`). So Cloudflare challenges that TLS ClientHello, not the headers.
 * `https.request` offers no ALPN, so this transport sets none. Clubspark authorised the app in writing, and the
 * requests still say what they are (D11); this only avoids a handshake Cloudflare's bot rules misjudge.
 *
 * The request function is looked up on each call, `https.request` unless one is injected, so tests can replace it
 * after modules load and fail on any live request (R13.1). No `accept-encoding` is sent, so the body arrives
 * uncompressed. The body is collected in full before the Response is built; the `signal` covers the request and
 * the body, so an abort at any point rejects.
 */
export function createHttpsFetch(requestImpl?: RequestFunction): Fetch {
  return (input: string, init: RequestInit): Promise<Response> =>
    new Promise<Response>((resolve: (response: Response) => void, reject: (reason: unknown) => void) => {
      const signal: AbortSignal | undefined = init.signal ?? undefined;
      if (signal?.aborted === true) {
        reject(signal.reason);
        return;
      }
      if (init.body !== undefined && init.body !== null) {
        reject(new TypeError("httpsFetch sends no request body"));
        return;
      }

      // Node's `signal` option destroys the request on abort; this listener also settles the promise when the
      // abort comes after the response head, while the body is still arriving. It is added once the request
      // exists, and nothing between the `aborted` check above and that point can abort.
      const onAbort = (): void => {
        reject(signal?.reason);
        request.destroy();
      };
      const settle =
        <T>(settler: (value: T) => void) =>
          (value: T): void => {
            signal?.removeEventListener("abort", onAbort);
            settler(value);
          };
      const done: (response: Response) => void = settle(resolve);
      const fail: (reason: unknown) => void = settle(reject);

      const send: RequestFunction = requestImpl ?? https.request;
      // A throw here (a bad URL, or a test's guard) rejects the promise, because it runs inside the executor.
      const request: ClientRequest = send(
        input,
        { method: init.method ?? "GET", headers: outgoingHeaders(init.headers), signal },
        (message: IncomingMessage): void => {
          const chunks: Buffer[] = [];
          message.on("data", (chunk: Buffer) => chunks.push(chunk));
          message.on("error", fail);
          message.on("close", () => {
            if (!message.complete) fail(new Error("response closed before it was complete"));
          });
          message.on("end", () => {
            try {
              done(toResponse(message, Buffer.concat(chunks)));
            } catch (error: unknown) {
              // The Response constructor throws for a status outside 200–599 or an invalid header.
              fail(error);
            }
          });
        },
      );
      request.on("error", fail);
      signal?.addEventListener("abort", onAbort, { once: true });
      request.end();
    });
}

/** The ClubSpark client's default transport. */
export const httpsFetch: Fetch = createHttpsFetch();

function outgoingHeaders(headers: RequestInit["headers"]): Record<string, string> {
  if (headers === undefined) return {};
  if (headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  // A plain object keeps the names as the caller wrote them.
  return { ...(headers as Record<string, string>) };
}

function toResponse(message: IncomingMessage, body: Buffer): Response {
  const status: number = message.statusCode ?? 0;
  const headers: Headers = new Headers();
  // rawHeaders keeps repeated headers (set-cookie) as separate entries, in pairs of name and value.
  for (let i: number = 0; i + 1 < message.rawHeaders.length; i += 2) {
    headers.append(message.rawHeaders[i] ?? "", message.rawHeaders[i + 1] ?? "");
  }
  return new Response(NULL_BODY_STATUSES.has(status) ? null : new Uint8Array(body), {
    status,
    statusText: message.statusMessage ?? "",
    headers,
  });
}
