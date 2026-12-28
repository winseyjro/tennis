// Property test for the get-preferences handler (design "Correctness Properties", Property 2): a real GetPreferences
// on the in-memory repository, invoked with the HTTP API fixture event and a Lambda context, as in the example tests
// beside this file. The Router turns the route's Web Response into a payload-2.0 structured result, so the oracle
// reads statusCode, headers and the body string of that result.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { ErrorResponse, PreferencesResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { GetPreferences } from "../../../../src/application/use-cases/GetPreferences";
import type { Preferences } from "../../../../src/domain/preferences/Preferences";
import {
  type ApiHandler,
  createGetPreferencesHandler,
} from "../../../../src/entrypoints/api/createGetPreferencesHandler";
import { toPreferencesResponse } from "../../../../src/entrypoints/api/mappers";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { uuidArb } from "../../domain/arbitraries";
import { emailArb, type GeneratedPreferences, nameArb, preferencesArb } from "../../domain/preferences/arbitraries";
import { lambdaContext } from "../handlerFixtures";
import { httpEvent } from "./httpEvents";

const RUNS = 100;
const FUNCTION_NAME: string = "TennisDev-App-GetPreferences";
/** The most users stored in one run: enough for several decoys, small enough to keep runs fast. */
const MAX_STORED_USERS = 5;

/** Other users' IDs placed where a handler that read identity from the request instead of the token would find them. */
interface Decoys {
  /** Sent as `x-user-id`, the header a client-chosen identity would most likely use. */
  readonly header: string;
  /** Sent as `x-amzn-oidc-identity`, the header an ALB OIDC integration would set. */
  readonly oidcHeader: string;
  /** Sent as both `userId` and `sub` in the query string. */
  readonly query: string;
  /** Sent as `sub` and `userId` in a JSON body. */
  readonly body: string;
  /** Sent as the `cognito:username` claim, the one claim besides `sub` that names a user. */
  readonly username: string;
}

interface Scenario {
  readonly stored: readonly GeneratedPreferences[];
  readonly callerSub: string;
  /** The token's email and name, which a GET must not show: the response carries what was stored. */
  readonly claimEmail: string;
  readonly claimName: string | undefined;
  readonly decoys: Decoys;
}

/** A user ID other than the caller's: another stored user's most of the time, otherwise a fresh one. */
function decoyArb(storedIds: readonly string[], callerSub: string): fc.Arbitrary<string> {
  const fresh: fc.Arbitrary<string> = uuidArb.filter((id: string) => id !== callerSub);
  const others: string[] = storedIds.filter((id: string) => id !== callerSub);
  if (others.length === 0) return fresh;
  return fc.oneof({ arbitrary: fc.constantFrom(...others), weight: 3 }, { arbitrary: fresh, weight: 1 });
}

/**
 * 0–5 users with stored preferences (active or paused, built through create or restore), and a caller who is one of
 * them most of the time and a user with nothing stored otherwise. Every decoy is someone other than the caller.
 */
const scenarioArb: fc.Arbitrary<Scenario> = fc
  .uniqueArray(preferencesArb(), {
    maxLength: MAX_STORED_USERS,
    selector: (g: GeneratedPreferences): string => g.preferences.userId.value,
  })
  .chain((stored: GeneratedPreferences[]): fc.Arbitrary<Scenario> => {
    const storedIds: string[] = stored.map((g: GeneratedPreferences) => g.preferences.userId.value);
    const unstored: fc.Arbitrary<string> = uuidArb.filter((id: string) => !storedIds.includes(id));
    const caller: fc.Arbitrary<string> =
      storedIds.length === 0
        ? unstored
        : fc.oneof({ arbitrary: fc.constantFrom(...storedIds), weight: 3 }, { arbitrary: unstored, weight: 1 });
    return caller.chain((callerSub: string) =>
      fc.record({
        stored: fc.constant(stored),
        callerSub: fc.constant(callerSub),
        claimEmail: emailArb,
        claimName: nameArb,
        decoys: fc.record({
          header: decoyArb(storedIds, callerSub),
          oidcHeader: decoyArb(storedIds, callerSub),
          query: decoyArb(storedIds, callerSub),
          body: decoyArb(storedIds, callerSub),
          username: decoyArb(storedIds, callerSub),
        }),
      }),
    );
  });

// Feature: 07-auth-and-preferences-api, Property 2: GET returns the caller's own preferences and nothing else
// **Validates: Requirements 5.1, 6.1, 6.2, 6.3, 6.4, 9.2, 10.3**
//
// The expected 200 body is toPreferencesResponse of the caller's stored Preferences, as the property states; the
// mapper itself is checked field by field in Property 6. Whether the caller has preferences is decided from the
// generated list with a loop, not by asking the repository.
describe("Feature: 07-auth-and-preferences-api, Property 2: GET returns the caller's own preferences and nothing else", () => {
  it("R5.1 R6.1–R6.4 R9.2 R10.3 answers 200 with exactly the caller's stored preferences, or 404, and reads only the caller's sub", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario: Scenario) => {
        const journal: string[] = [];
        const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({
          journal,
          initial: scenario.stored.map((g: GeneratedPreferences): Preferences => g.preferences),
        });
        const handler: ApiHandler = createGetPreferencesHandler({
          getPreferences: new GetPreferences(repository),
          logger: new RecordingLogSink(),
        });
        const { decoys } = scenario;
        const event: APIGatewayProxyEventV2WithJWTAuthorizer = httpEvent("http-get-preferences", {
          // A claim set to undefined is removed by httpEvent, so an undefined name sends a token without one.
          claims: {
            sub: scenario.callerSub,
            email: scenario.claimEmail,
            name: scenario.claimName,
            "cognito:username": decoys.username,
          },
          headers: { "x-user-id": decoys.header, "x-amzn-oidc-identity": decoys.oidcHeader },
          query: { userId: decoys.query, sub: decoys.query },
          body: JSON.stringify({ sub: decoys.body, userId: decoys.body }),
        });

        const result: APIGatewayProxyStructuredResultV2 = await handler(event, lambdaContext(FUNCTION_NAME));

        let callerStored: Preferences | undefined;
        for (const g of scenario.stored) {
          if (g.preferences.userId.value === scenario.callerSub) callerStored = g.preferences;
        }

        expect(result.headers?.["content-type"]).toBe("application/json");
        expect(typeof result.body).toBe("string");
        const body: unknown = JSON.parse(result.body ?? "");
        if (callerStored === undefined) {
          expect(result.statusCode).toBe(404);
          expect(ErrorResponse.safeParse(body).success).toBe(true);
          // The 404 names the caller only: no other stored user's ID appears in it.
          for (const g of scenario.stored) {
            expect(result.body).not.toContain(g.preferences.userId.value);
          }
        } else {
          expect(result.statusCode).toBe(200);
          expect(body).toStrictEqual(toPreferencesResponse(callerStored));
          expect(PreferencesResponse.safeParse(body).success).toBe(true);
        }
        expect(journal).toEqual([`get preferences ${scenario.callerSub}`]);
      }),
      { numRuns: RUNS },
    );
  });
});
