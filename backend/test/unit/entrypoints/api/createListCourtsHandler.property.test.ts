// Property test for the list-courts handler (S10 R2.2): the courts body is the same for every caller, because the
// catalogue and caps aren't anyone's data. A real ListCourts on the production catalogue and policy values, invoked
// with the HTTP API fixture event and a Lambda context, as in the example tests beside this file.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { CourtsResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { bookingUrlTemplate } from "../../../../src/adapters/booking-providers/better/BetterProvider";
import { ListCourts } from "../../../../src/application/use-cases/ListCourts";
import { MAX_COURTS, MAX_SUBSCRIPTION_ROWS } from "../../../../src/config/preferencePolicy";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { COURTS } from "../../../../src/domain/courts/courts";
import { type ApiHandler, createListCourtsHandler } from "../../../../src/entrypoints/api/createListCourtsHandler";
import { RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { uuidArb } from "../../domain/arbitraries";
import { emailArb, nameArb } from "../../domain/preferences/arbitraries";
import { lambdaContext } from "../handlerFixtures";
import { httpEvent } from "./httpEvents";

const RUNS = 100;
const FUNCTION_NAME: string = "TennisDev-App-ListCourts";

/** The claims of an ID token the S07 identity check accepts, and request values a caller controls. */
interface Caller {
  readonly sub: string;
  readonly email: string;
  /** Undefined removes the claim, as Cognito omits `name` when the user gave none. */
  readonly name: string | undefined;
  /** Undefined removes the claim; HTTP API passes it as a string. */
  readonly emailVerified: "true" | "false" | undefined;
  readonly username: string;
  readonly header: string;
  readonly query: string;
}

const callerArb: fc.Arbitrary<Caller> = fc.record({
  sub: uuidArb,
  email: emailArb,
  name: nameArb,
  emailVerified: fc.constantFrom("true" as const, "false" as const, undefined),
  username: fc.oneof(uuidArb, fc.string({ minLength: 1, maxLength: 40 })),
  header: fc.string({ maxLength: 40 }),
  query: fc.string({ minLength: 1, maxLength: 40 }),
});

function handler(): ApiHandler {
  return createListCourtsHandler({
    listCourts: new ListCourts({
      catalogue: new CourtCatalogue(COURTS),
      maxCourts: MAX_COURTS,
      maxSubscriptionRows: MAX_SUBSCRIPTION_ROWS,
    }),
    bookingUrlTemplate,
    logger: new RecordingLogSink(),
  });
}

/** The body the fixture caller gets: every generated caller's body must be this string, byte for byte. */
async function fixtureBody(): Promise<string> {
  const result: APIGatewayProxyStructuredResultV2 = await handler()(
    httpEvent("http-list-courts"),
    lambdaContext(FUNCTION_NAME),
  );
  expect(result.statusCode).toBe(200);
  expect(CourtsResponse.safeParse(JSON.parse(result.body ?? "")).success).toBe(true);
  return result.body ?? "";
}

// Feature: 10-frontend-app, R2.2 property: the courts body doesn't depend on the caller
// **Validates: Requirements 2.2, 2.4**
//
// Not one of the design's numbered properties: tasks.md 2.3 asks for it. The expected body is the fixture caller's,
// itself checked against the R2.2 literal in createListCourtsHandler.test.ts.
describe("Feature: 10-frontend-app, R2.2 property: the courts body doesn't depend on the caller", () => {
  it("R2.2 R2.4 answers every valid ID token with 200, the same body and the same Cache-Control", async () => {
    const expected: string = await fixtureBody();

    await fc.assert(
      fc.asyncProperty(callerArb, async (caller: Caller) => {
        const event: APIGatewayProxyEventV2WithJWTAuthorizer = httpEvent("http-list-courts", {
          // A claim set to undefined is removed by httpEvent.
          claims: {
            sub: caller.sub,
            email: caller.email,
            name: caller.name,
            email_verified: caller.emailVerified,
            "cognito:username": caller.username,
          },
          headers: { "x-user-id": caller.header },
          query: { userId: caller.query },
        });

        const result: APIGatewayProxyStructuredResultV2 = await handler()(event, lambdaContext(FUNCTION_NAME));

        expect(result.statusCode).toBe(200);
        expect(result.headers?.["cache-control"]).toBe("private, max-age=3600");
        expect(result.body).toBe(expected);
      }),
      { numRuns: RUNS },
    );
  });
});
