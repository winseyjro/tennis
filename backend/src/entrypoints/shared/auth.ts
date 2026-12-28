import { ValidationError } from "../../domain/shared/errors";
import { UserId } from "../../domain/shared/UserId";

/** The caller, as the JWT authorizer's verified ID token names them. */
export interface CallerIdentity {
  readonly userId: UserId;
  readonly email: string;
  /** The `name` claim when it is a string; Cognito omits it when the user gave none (S07 D1). */
  readonly name: string | undefined;
  /** True when the claim is `true` or `"true"` (D11). */
  readonly emailVerified: boolean;
}

export type IdentityResult =
  | { readonly ok: true; readonly identity: CallerIdentity }
  /** A fixed text that never holds a claim value, because it goes into the warn log and the 401 body (R9.4). */
  | { readonly ok: false; readonly reason: string };

// One reason per check, whatever the bad value was, so the 401 body never echoes what the token sent.
const NO_CLAIMS: string = "the request carries no token claims";
const NOT_AN_ID_TOKEN: string = "an ID token is required";
const BAD_SUB: string = "the token's sub claim is not a valid user ID";
const NO_EMAIL: string = "the token has no email claim";

function refuse(reason: string): IdentityResult {
  return { ok: false, reason };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `requestContext.authorizer.jwt.claims` of the event, or undefined when any step of the path isn't an object. */
function claimsOf(event: unknown): Readonly<Record<string, unknown>> | undefined {
  // The event is untyped because a request can reach the handler without the authorizer's fields (R5.3).
  if (!isRecord(event)) return undefined;
  const { requestContext } = event;
  if (!isRecord(requestContext)) return undefined;
  const { authorizer } = requestContext;
  if (!isRecord(authorizer)) return undefined;
  const { jwt } = authorizer;
  if (!isRecord(jwt)) return undefined;
  const { claims } = jwt;
  return isRecord(claims) ? claims : undefined;
}

/** The sub as a UserId, or undefined when it is missing or not a lowercase UUID. */
function userIdOf(sub: unknown): UserId | undefined {
  if (typeof sub !== "string") return undefined;
  try {
    return UserId.of(sub);
  } catch (error: unknown) {
    // UserId.of's message quotes the value, so only its type is used here.
    if (error instanceof ValidationError) return undefined;
    throw error;
  }
}

/**
 * The caller from an HTTP API payload-2.0 event's JWT claims. The only place identity is read
 * (SOFTWARE_ARCHITECTURE.md §7): no header, path, query or body value is ever consulted (R5.1).
 */
export function identityFrom(event: unknown): IdentityResult {
  const claims = claimsOf(event);
  if (claims === undefined) return refuse(NO_CLAIMS);
  // The authorizer accepts access tokens too, but only the ID token carries the email the PUT saves (R5.2).
  if (claims["token_use"] !== "id") return refuse(NOT_AN_ID_TOKEN);
  const userId = userIdOf(claims["sub"]);
  if (userId === undefined) return refuse(BAD_SUB);
  const email: unknown = claims["email"];
  if (typeof email !== "string" || email.length === 0) return refuse(NO_EMAIL);
  const name: unknown = claims["name"];
  // HTTP API passes JWT claims as strings, so the boolean form only comes from hand-written events (D11).
  const emailVerified: unknown = claims["email_verified"];
  return {
    ok: true,
    identity: {
      userId,
      email,
      name: typeof name === "string" ? name : undefined,
      emailVerified: emailVerified === true || emailVerified === "true",
    },
  };
}
