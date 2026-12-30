// The three ways an Api_Client call can fail (S10 R11.3, R11.4, R12.5). They are separate classes, not one error with
// a kind, so the retry policy and the screens can tell them apart with instanceof: only an ApiError has a status,
// and neither a ContractError nor a NetworkError is an ApiError.

/** The API answered with a non-2xx status (R11.4). `details` comes from an ErrorResponse body, such as a 400's. */
export class ApiError extends Error {
  override readonly name: string = "ApiError";

  constructor(
    readonly status: number,
    message: string,
    readonly details?: readonly string[],
  ) {
    super(message);
  }
}

/**
 * A request or response broke the shared contract: a 2xx body that fails its schema, or a body the client was about
 * to send that fails PreferencesBody (R11.3, R11.7). Repeating the request won't help, so it is never retried.
 */
export class ContractError extends Error {
  override readonly name: string = "ContractError";
}

/** The request never got an HTTP answer: `fetch` rejected or the body couldn't be read (R12.5). */
export class NetworkError extends Error {
  override readonly name: string = "NetworkError";

  constructor(options?: { readonly cause?: unknown }) {
    super("The request didn't reach CourtPing. Check your connection and try again.", options);
  }
}
