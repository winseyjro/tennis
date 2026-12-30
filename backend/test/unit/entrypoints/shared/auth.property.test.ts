// Feature: 07-auth-and-preferences-api, Property 1: The identity check accepts exactly ID tokens with a valid subject and email
// **Validates: Requirements 5.2, 5.3, 5.6**
//
// auth.test.ts pins the fixtures and one case per refusal. This test changes the five claims the check reads, together
// and independently, over the fixture's ID token, and also sends events that carry no claims object at all. The oracle
// restates the rule as plain conditions: accepted exactly when token_use is "id", sub matches its own lowercase-UUID
// pattern (not UserId's) and email is a non-empty string.
//
// Each claim mixes a valid branch with near misses ("access", uppercase or padded UUIDs, empty strings, non-strings,
// absent) and the valid branch carries most of the weight, so about a quarter of the runs are accepted.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { identityFrom, type IdentityResult } from "../../../../src/entrypoints/shared/auth";
import { uuidArb } from "../../domain/arbitraries";
import { httpEvent } from "../api/httpEvents";

const RUNS = 100;

const LOWERCASE_UUID: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Claim values shorter than this aren't checked against the reason: a value like "id" or "e" can sit inside an
 * ordinary word of a fixed reason ("valid" holds "id") without the reason quoting anything. Generated strings of six
 * or more characters matching a reason by chance is negligible, and every UUID and email is longer.
 */
const MIN_CHECKED_LENGTH = 6;

/** Values that aren't strings, as a hand-written event or a changed authorizer could carry them. */
const nonStringArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.integer(),
  fc.double(),
  fc.boolean(),
  fc.constant(null),
  fc.array(fc.string(), { maxLength: 2 }),
  fc.dictionary(fc.string(), fc.string(), { maxKeys: 2 }),
);

// `undefined` stands for an absent claim: httpEvent removes a claim set to undefined.
const absentArb: fc.Arbitrary<undefined> = fc.constant(undefined);

const tokenUseArb: fc.Arbitrary<unknown> = fc.oneof(
  { arbitrary: fc.constant("id"), weight: 8 },
  { arbitrary: fc.constantFrom("access", "ID", "id ", ""), weight: 1 },
  { arbitrary: fc.string(), weight: 1 },
  { arbitrary: nonStringArb, weight: 1 },
  { arbitrary: absentArb, weight: 1 },
);

/** Lowercase UUIDs, their uppercase forms, near misses that differ by one change, other values and absence. */
const subArb: fc.Arbitrary<unknown> = fc.oneof(
  { arbitrary: uuidArb, weight: 8 },
  { arbitrary: uuidArb.map((uuid: string): string => uuid.toUpperCase()), weight: 1 },
  {
    arbitrary: fc.oneof(
      fc
        .tuple(uuidArb, fc.constantFrom("\n", " ", "0"))
        .map(([uuid, suffix]: [string, string]): string => `${uuid}${suffix}`),
      uuidArb.map((uuid: string): string => ` ${uuid}`),
      uuidArb.map((uuid: string): string => uuid.slice(1)),
      uuidArb.map((uuid: string): string => uuid.replace(/-/g, "")),
    ),
    weight: 1,
  },
  { arbitrary: fc.string(), weight: 1 },
  { arbitrary: nonStringArb, weight: 1 },
  { arbitrary: absentArb, weight: 1 },
);

const emailArb: fc.Arbitrary<unknown> = fc.oneof(
  { arbitrary: fc.emailAddress(), weight: 4 },
  { arbitrary: fc.string({ minLength: 1 }), weight: 4 },
  { arbitrary: fc.constant(""), weight: 1 },
  { arbitrary: nonStringArb, weight: 1 },
  { arbitrary: absentArb, weight: 1 },
);

const nameArb: fc.Arbitrary<unknown> = fc.oneof(fc.string(), nonStringArb, absentArb);

const emailVerifiedArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(true, "true", false, "false", "TRUE", "True", " true", "1", 1),
  fc.string(),
  nonStringArb,
  absentArb,
);

/** The five claims the identity check reads; the fixture's other claims (aud, iss, exp, ...) stay as they are. */
interface ClaimChoices {
  readonly token_use: unknown;
  readonly sub: unknown;
  readonly email: unknown;
  readonly name: unknown;
  readonly email_verified: unknown;
}

const claimChoicesArb: fc.Arbitrary<ClaimChoices> = fc.record({
  token_use: tokenUseArb,
  sub: subArb,
  email: emailArb,
  name: nameArb,
  email_verified: emailVerifiedArb,
});

/** Where the claims sit in the event, or what stands in for them when there are none (R5.3). */
type EventShape =
  | { readonly kind: "claims" }
  | { readonly kind: "noAuthorizer" }
  | { readonly kind: "noJwt" }
  | { readonly kind: "claimsNotAnObject"; readonly value: unknown }
  | { readonly kind: "notAnEvent"; readonly value: unknown };

const notAnObjectArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.string(),
  fc.integer(),
  fc.boolean(),
  fc.array(fc.string(), { maxLength: 2 }),
);

const shapeArb: fc.Arbitrary<EventShape> = fc.oneof(
  { arbitrary: fc.constant<EventShape>({ kind: "claims" }), weight: 12 },
  { arbitrary: fc.constant<EventShape>({ kind: "noAuthorizer" }), weight: 1 },
  { arbitrary: fc.constant<EventShape>({ kind: "noJwt" }), weight: 1 },
  {
    arbitrary: notAnObjectArb.map((value: unknown): EventShape => ({ kind: "claimsNotAnObject", value })),
    weight: 1,
  },
  { arbitrary: notAnObjectArb.map((value: unknown): EventShape => ({ kind: "notAnEvent", value })), weight: 1 },
);

interface Built {
  readonly event: unknown;
  /** Every claim value or stand-in value the event carries, for the check that the reason quotes none of them. */
  readonly sentValues: readonly unknown[];
}

function buildEvent(shape: EventShape, choices: ClaimChoices): Built {
  if (shape.kind === "notAnEvent") return { event: shape.value, sentValues: [shape.value] };
  const event = httpEvent("http-get-preferences", {
    claims: {
      token_use: choices.token_use,
      sub: choices.sub,
      email: choices.email,
      name: choices.name,
      email_verified: choices.email_verified,
    },
  });
  const sentValues: unknown[] = Object.values(event.requestContext.authorizer.jwt.claims);
  if (shape.kind === "noAuthorizer") {
    delete (event.requestContext as { authorizer?: unknown }).authorizer;
  } else if (shape.kind === "noJwt") {
    delete (event.requestContext.authorizer as { jwt?: unknown }).jwt;
  } else if (shape.kind === "claimsNotAnObject") {
    (event.requestContext.authorizer.jwt as { claims: unknown }).claims = shape.value;
    sentValues.push(shape.value);
  }
  return { event, sentValues };
}

/** The text a reason would hold if it quoted the value, or undefined when the value is too short to check. */
function checkedText(value: unknown): string | undefined {
  const text: string | undefined =
    typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;
  return text !== undefined && text.length >= MIN_CHECKED_LENGTH ? text : undefined;
}

describe("Property 1: The identity check accepts exactly ID tokens with a valid subject and email", () => {
  it("accepts exactly token_use id, a lowercase-UUID sub and a non-empty email, and returns them unchanged", async () => {
    let accepted = 0;
    let refused = 0;
    await fc.assert(
      fc.property(shapeArb, claimChoicesArb, (shape: EventShape, choices: ClaimChoices) => {
        const { event, sentValues }: Built = buildEvent(shape, choices);
        const result: IdentityResult = identityFrom(event);

        const { token_use: tokenUse, sub, email, name, email_verified: emailVerified } = choices;
        const expectedOk: boolean =
          shape.kind === "claims" &&
          tokenUse === "id" &&
          typeof sub === "string" &&
          LOWERCASE_UUID.test(sub) &&
          typeof email === "string" &&
          email.length > 0;

        expect(result.ok).toBe(expectedOk);
        if (result.ok) {
          accepted += 1;
          expect(result.identity.userId.value).toBe(sub);
          expect(result.identity.email).toBe(email);
          expect(result.identity.name).toBe(typeof name === "string" ? name : undefined);
          expect(result.identity.emailVerified).toBe(emailVerified === true || emailVerified === "true");
        } else {
          refused += 1;
          for (const value of sentValues) {
            const text: string | undefined = checkedText(value);
            if (text !== undefined) expect(result.reason).not.toContain(text);
          }
        }
      }),
      { numRuns: RUNS },
    );
    // A guard on the generators, not on identityFrom: both outcomes must come up, or the property says little.
    expect(accepted).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });
});
