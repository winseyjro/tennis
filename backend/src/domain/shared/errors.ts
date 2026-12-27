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

/** A requested thing doesn't exist (GetPreferences with no saved preferences). S07 maps it to 404. */
export class NotFoundError extends Error {
  // Set explicitly so handlers can tell it from ValidationError (a 400) by name, as with ValidationError.
  override readonly name: string = "NotFoundError";

  constructor(message: string) {
    super(message);
  }
}
