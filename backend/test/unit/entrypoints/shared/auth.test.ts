import { ErrorResponse } from "@tennis/api-contracts";
import {
  type CallerIdentity,
  identityFrom,
  type IdentityResult,
} from "../../../../src/entrypoints/shared/auth";
import {
  FIXTURE_EMAIL,
  FIXTURE_NAME,
  FIXTURE_SUB,
  type HttpEventChanges,
  type HttpFixture,
  httpEvent,
} from "../api/httpEvents";

const UPPERCASE_SUB: string = FIXTURE_SUB.toUpperCase();

function identityOf(changes: HttpEventChanges = {}): IdentityResult {
  return identityFrom(httpEvent("http-get-preferences", changes));
}

function expectIdentity(result: IdentityResult): CallerIdentity {
  if (!result.ok) throw new Error(`expected an identity, got the reason "${result.reason}"`);
  return result.identity;
}

/**
 * The reason of a refusal, after checking what every reason must be: usable as an Error_Response message (it becomes
 * the 401 body) and free of every claim value the fixture or the case sent.
 */
function expectRefused(result: IdentityResult, sentValues: readonly string[] = []): string {
  if (result.ok) throw new Error(`expected a refusal, got the identity of ${result.identity.userId.value}`);
  const { reason } = result;
  expect(ErrorResponse.safeParse({ message: reason }).success).toBe(true);
  for (const value of [FIXTURE_SUB, UPPERCASE_SUB, FIXTURE_EMAIL, FIXTURE_NAME, ...sentValues]) {
    expect(reason).not.toContain(value);
  }
  return reason;
}

describe("R5.5 identityFrom reads the caller from the fixtures' ID token claims", () => {
  it.each<HttpFixture>(["http-get-preferences", "http-put-preferences", "http-list-notifications"])(
    "%s gives the sub as the user ID, the email, the name and a verified email",
    (fixture: HttpFixture) => {
      const identity: CallerIdentity = expectIdentity(identityFrom(httpEvent(fixture)));

      expect(identity.userId.value).toBe(FIXTURE_SUB);
      expect(identity.email).toBe(FIXTURE_EMAIL);
      expect(identity.name).toBe(FIXTURE_NAME);
      expect(identity.emailVerified).toBe(true);
    },
  );
});

describe("R5.2 a token that isn't an ID token is refused", () => {
  it("an access token (token_use \"access\") gives the reason `an ID token is required`", () => {
    expect(identityOf({ claims: { token_use: "access" } })).toStrictEqual({
      ok: false,
      reason: "an ID token is required",
    });
  });

  it("claims with no token_use give the same reason", () => {
    expect(identityOf({ claims: { token_use: undefined } })).toStrictEqual({
      ok: false,
      reason: "an ID token is required",
    });
  });
});

describe("R5.3 missing or malformed claims are refused with a fixed reason", () => {
  it("an event with no authorizer is refused, with the same reason as no event at all", () => {
    const reason: string = expectRefused(identityOf({ withoutAuthorizer: true }));

    expect(expectRefused(identityFrom(undefined))).toBe(reason);
  });

  it("an uppercase sub is refused, with the same reason as a missing sub or one that isn't a UUID", () => {
    const reason: string = expectRefused(identityOf({ claims: { sub: UPPERCASE_SUB } }));

    expect(expectRefused(identityOf({ claims: { sub: undefined } }))).toBe(reason);
    expect(expectRefused(identityOf({ claims: { sub: "not-a-uuid" } }), ["not-a-uuid"])).toBe(reason);
  });

  it("an empty email is refused, with the same reason as a missing email", () => {
    const reason: string = expectRefused(identityOf({ claims: { email: "" } }));

    expect(expectRefused(identityOf({ claims: { email: undefined } }))).toBe(reason);
  });
});

describe("R5.5/D11 email_verified counts as true only for true and \"true\"", () => {
  it.each<[string, unknown, boolean]>([
    ['the string "true"', "true", true],
    ["the boolean true", true, true],
    ['the string "false"', "false", false],
    ["an absent claim", undefined, false],
  ])("%s gives emailVerified %s", (_label: string, claim: unknown, expected: boolean) => {
    const identity: CallerIdentity = expectIdentity(identityOf({ claims: { email_verified: claim } }));

    expect(identity.emailVerified).toBe(expected);
  });
});

describe("R5.5 the name claim is taken only when it is a string", () => {
  it("an absent name claim gives name undefined", () => {
    const identity: CallerIdentity = expectIdentity(identityOf({ claims: { name: undefined } }));

    expect(identity.name).toBeUndefined();
  });

  it("a non-string name claim gives name undefined", () => {
    const identity: CallerIdentity = expectIdentity(identityOf({ claims: { name: 42 } }));

    expect(identity.name).toBeUndefined();
  });
});
