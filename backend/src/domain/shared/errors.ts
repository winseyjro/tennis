/**
 * The one error type the domain throws for invalid input. Adapters reuse it when stored or received data fails its
 * schema, so callers can tell bad data apart from transport failures.
 */
export class ValidationError extends Error {
  // The worker logs an error's name (R8.3); without this it would read "Error".
  override readonly name: string = "ValidationError";

  constructor(
    message: string,
    /** One entry per failing field, for logs. */
    readonly details: readonly string[] = [],
  ) {
    super(message);
  }
}
