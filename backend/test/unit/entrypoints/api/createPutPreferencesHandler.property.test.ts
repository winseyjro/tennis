// Property tests for the put-preferences handler (design "Correctness Properties", Properties 3 and 4): a real
// SavePreferences with a FixedClock on the in-memory repository, invoked with the HTTP API fixture event and a Lambda
// context, as in the example tests beside this file. The Router turns the route's Web Response into a payload-2.0
// structured result, so the oracles read statusCode, headers and the body string of that result.
//
// The policy is small (4 catalogue courts, at most 3 courts, at most 20 subscription rows), so generated bodies reach
// both caps; the generators and the harness sit above the describe blocks so a later property can reuse them.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";
import { ErrorResponse, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import { SavePreferences } from "../../../../src/application/use-cases/SavePreferences";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import type { CourtId } from "../../../../src/domain/courts/CourtId";
import type { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import {
  type PreferencePolicy,
  Preferences,
  type PreferencesInput,
} from "../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { UserId } from "../../../../src/domain/shared/UserId";
import type { ApiHandler } from "../../../../src/entrypoints/api/createGetPreferencesHandler";
import { createPutPreferencesHandler } from "../../../../src/entrypoints/api/createPutPreferencesHandler";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { testCourt } from "../../application/courts";
import { uuidArb } from "../../domain/arbitraries";
import {
  emailArb,
  type GeneratedPreferences,
  nameArb,
  preferencesArb,
  type WindowLiteral,
  windowsArb,
} from "../../domain/preferences/arbitraries";
import { lambdaContext } from "../handlerFixtures";
import { httpEvent } from "./httpEvents";

const RUNS = 100;
const NOW: Date = new Date("2026-12-27T10:00:00.000Z");
const CONTEXT: Context = lambdaContext("TennisDev-App-PutPreferences");
/** The most users stored before a run: enough for several bystanders, small enough to keep runs fast. */
const MAX_STORED_USERS = 4;

/** The test catalogue, as strings for the generators. Not the production COURTS, so COURTS can change freely. */
const CATALOGUE_IDS: readonly string[] = [
  "highbury-tennis",
  "tufnell-park-tennis",
  "clissold-park-tennis",
  "finsbury-park-tennis",
];
const MAX_COURTS = 3;
const MAX_SUBSCRIPTION_ROWS = 20;
const POLICY: PreferencePolicy = {
  catalogue: new CourtCatalogue(CATALOGUE_IDS.map(testCourt)),
  maxCourts: MAX_COURTS,
  maxSubscriptionRows: MAX_SUBSCRIPTION_ROWS,
};

/** A well-formed court ID outside the catalogue, and one that isn't a court ID at all. */
const UNKNOWN_COURT: string = "no-such-court";
const MALFORMED_COURT: string = "Not A Court!";
/** The fixture's Authorization header carries this, so a log line holding the token would show it. */
const TOKEN_TEXT: string = "EXAMPLE-ID-TOKEN-PAYLOAD";
/** Shorter generated strings are skipped by the log check, since they can occur in log text by chance. */
const MIN_CHECKED_LENGTH = 8;

/** A body that passes the Preferences_Body schema: catalogue courts, well-formed windows, a boolean. */
interface ValidBody {
  readonly courts: readonly string[];
  readonly dayTimeWindows: readonly WindowLiteral[];
  readonly active: boolean;
}

type BodyKind = "valid" | "domain-invalid" | "schema-invalid" | "not-json";

/** The request body as sent: JSON text, other text, or null for a request with no body. */
interface BodyCase {
  readonly kind: BodyKind;
  readonly text: string | null;
}

/**
 * 1–3 short windows on distinct days, 1–3 hours each, so 1–3 courts give 1–27 rows and the row cap of 20 is met on
 * both sides. windowsArb's whole-week windows nearly always exceed it.
 */
const smallWindowsArb: fc.Arbitrary<WindowLiteral[]> = fc
  .uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 3 })
  .chain((days: number[]) =>
    fc.tuple(
      ...days.map((day: number) =>
        fc
          .record({ hourStart: fc.integer({ min: 0, max: 21 }), hours: fc.integer({ min: 1, max: 3 }) })
          .map(({ hourStart, hours }): WindowLiteral => ({ day, hourStart, hourEnd: hourStart + hours })),
      ),
    ),
  );

/** Distinct catalogue courts within maxCourts, and windows that don't overlap; only the row cap can still fail. */
const validBodyArb: fc.Arbitrary<ValidBody> = fc
  .record({
    courts: fc.shuffledSubarray([...CATALOGUE_IDS], { minLength: 1, maxLength: MAX_COURTS }),
    dayTimeWindows: fc.oneof({ arbitrary: smallWindowsArb, weight: 3 }, { arbitrary: windowsArb, weight: 1 }),
    active: fc.boolean(),
  })
  .map((b): ValidBody => ({ courts: b.courts, dayTimeWindows: b.dayTimeWindows, active: b.active }));

type Mutation = (body: ValidBody) => Record<string, unknown>;

/** Windows the schema accepts (three numbers) and DayTimeWindow.of rejects. */
const BAD_WINDOWS: readonly WindowLiteral[] = [
  { day: 7, hourStart: 10, hourEnd: 12 },
  { day: -1, hourStart: 10, hourEnd: 12 },
  { day: 1.5, hourStart: 10, hourEnd: 12 },
  { day: 2, hourStart: 12, hourEnd: 12 },
  { day: 2, hourStart: 14, hourEnd: 10 },
  { day: 3, hourStart: 0, hourEnd: 25 },
  { day: 3, hourStart: 9.5, hourEnd: 11 },
];

/** Changes that keep the body's shape but break a Preferences.create rule. */
const DOMAIN_MUTATIONS: readonly Mutation[] = [
  (b) => ({ ...b, courts: [...b.courts, UNKNOWN_COURT] }),
  (b) => ({ ...b, courts: [MALFORMED_COURT, ...b.courts] }),
  (b) => ({ ...b, courts: [...b.courts, ...b.courts.slice(0, 1)] }),
  (b) => ({ ...b, courts: [...CATALOGUE_IDS] }),
  (b) => ({ ...b, courts: [] }),
  (b) => ({ ...b, dayTimeWindows: [] }),
  // A copy of the first window overlaps it.
  (b) => ({ ...b, dayTimeWindows: [...b.dayTimeWindows, ...b.dayTimeWindows.slice(0, 1)] }),
  ...BAD_WINDOWS.map((bad: WindowLiteral): Mutation => (b) => ({ ...b, dayTimeWindows: [...b.dayTimeWindows, bad] })),
];

function without(body: ValidBody, key: keyof ValidBody): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([k]: [string, unknown]) => k !== key));
}

/** Changes that break the Preferences_Body schema: identity keys, wrong types, missing keys, bounds. */
const SCHEMA_MUTATIONS: readonly Mutation[] = [
  (b) => ({ ...b, email: "mallory@example.com" }),
  (b) => ({ ...b, name: "Mallory Marker" }),
  (b) => ({ ...b, userId: "ffffffff-0000-4000-8000-000000000000" }),
  (b) => ({ ...b, active: "true" }),
  (b) => ({ ...b, courts: b.courts.join(",") }),
  (b) => ({ ...b, courts: [42] }),
  (b) => ({ ...b, dayTimeWindows: null }),
  (b) => ({ ...b, dayTimeWindows: b.dayTimeWindows.map((w: WindowLiteral) => ({ ...w, day: String(w.day) })) }),
  (b) => ({ ...b, dayTimeWindows: b.dayTimeWindows.map((w: WindowLiteral) => ({ ...w, note: "Marker window" })) }),
  (b) => without(b, "courts"),
  (b) => without(b, "dayTimeWindows"),
  (b) => without(b, "active"),
  (b) => ({ ...b, courts: Array.from({ length: 51 }, (_: unknown, i: number) => `court-number-${i}`) }),
  (b) => ({ ...b, courts: [...b.courts, `long-${"x".repeat(60)}`] }),
];

/**
 * A valid body with `minDomain`–3 domain mutations applied in turn, so several problems in one body are reported
 * together, then one schema mutation when `schema` is set. Domain mutations keep `courts` an array of strings and
 * `dayTimeWindows` an array of windows, so each can read what the one before it left; a schema mutation can break
 * that shape, so it comes last and only once.
 */
function mutatedArb(minDomain: number, schema: boolean): fc.Arbitrary<Record<string, unknown>> {
  const last: fc.Arbitrary<Mutation[]> = schema
    ? fc.constantFrom(...SCHEMA_MUTATIONS).map((m: Mutation): Mutation[] => [m])
    : fc.constant<Mutation[]>([]);
  return fc
    .record({
      body: validBodyArb,
      domain: fc.array(fc.constantFrom(...DOMAIN_MUTATIONS), { minLength: minDomain, maxLength: 3 }),
      last,
    })
    .map(({ body, domain, last: final }): Record<string, unknown> =>
      [...domain, ...final].reduce<ValidBody>(
        (current: ValidBody, mutate: Mutation) => mutate(current) as unknown as ValidBody,
        body,
      ) as unknown as Record<string, unknown>,
    );
}

function parsesAsJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const notJsonArb: fc.Arbitrary<string | null> = fc.oneof(
  fc.constant(null),
  fc.constantFrom("", " ", "not json", "{", "{courts: []}", "undefined", "NaN", "{'courts':[]}"),
  fc.string({ minLength: 1, maxLength: 40 }).filter((text: string) => !parsesAsJson(text)),
  // A valid body cut short, as a dropped connection would send it.
  validBodyArb.map((body: ValidBody): string => JSON.stringify(body).slice(0, -1)),
);

const bodyCaseArb: fc.Arbitrary<BodyCase> = fc.oneof(
  {
    arbitrary: validBodyArb.map((b: ValidBody): BodyCase => ({ kind: "valid", text: JSON.stringify(b) })),
    weight: 4,
  },
  {
    arbitrary: mutatedArb(1, false).map((b): BodyCase => ({ kind: "domain-invalid", text: JSON.stringify(b) })),
    weight: 2,
  },
  {
    arbitrary: fc.oneof(
      { arbitrary: mutatedArb(0, true), weight: 3 },
      // JSON of any shape: arrays, strings, numbers, null and unrelated objects.
      { arbitrary: fc.jsonValue({ maxDepth: 2 }), weight: 1 },
    ).map((value: unknown): BodyCase => ({ kind: "schema-invalid", text: JSON.stringify(value) })),
    weight: 2,
  },
  { arbitrary: notJsonArb.map((text: string | null): BodyCase => ({ kind: "not-json", text })), weight: 1 },
);

/**
 * The `email_verified` claim: the two accepted forms most of the time, so most runs reach the body checks, otherwise
 * a refused value. Undefined removes the claim.
 */
const emailVerifiedArb: fc.Arbitrary<unknown> = fc.oneof(
  { arbitrary: fc.constantFrom<unknown>(true, "true"), weight: 4 },
  { arbitrary: fc.constantFrom<unknown>(false, "false", undefined, "TRUE", "True", "yes", "1", 1, null), weight: 1 },
);

interface Scenario {
  /** Every user stored before the request, the caller among them in most runs. */
  readonly stored: readonly GeneratedPreferences[];
  readonly callerSub: string;
  readonly email: string;
  readonly name: string | undefined;
  readonly emailVerified: unknown;
  readonly body: BodyCase;
}

/** 0–4 stored users, and a caller who is one of them (so has prior preferences) or someone with nothing stored. */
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
        : fc.oneof({ arbitrary: fc.constantFrom(...storedIds), weight: 2 }, { arbitrary: unstored, weight: 1 });
    return fc
      .record({
        callerSub: caller,
        email: emailArb,
        name: nameArb,
        emailVerified: emailVerifiedArb,
        body: bodyCaseArb,
      })
      .map(
        (r): Scenario => ({
          stored,
          callerSub: r.callerSub,
          email: r.email,
          name: r.name,
          emailVerified: r.emailVerified,
          body: r.body,
        }),
      );
  });

interface Harness {
  readonly journal: string[];
  readonly repository: InMemoryPreferencesRepository;
  readonly logger: RecordingLogSink;
  readonly handler: ApiHandler;
}

/** The handler on a real SavePreferences, over an in-memory repository holding `initial` and journalling calls. */
function harness(initial: readonly Preferences[]): Harness {
  const journal: string[] = [];
  const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({ journal, initial });
  const logger: RecordingLogSink = new RecordingLogSink();
  const handler: ApiHandler = createPutPreferencesHandler({
    savePreferences: new SavePreferences(repository, POLICY, new FixedClock(NOW)),
    logger,
  });
  return { journal, repository, logger, handler };
}

/** The PUT event for a scenario's caller, claims and body. httpEvent removes a claim set to undefined. */
function putEvent(scenario: Scenario): APIGatewayProxyEventV2WithJWTAuthorizer {
  return httpEvent("http-put-preferences", {
    claims: {
      sub: scenario.callerSub,
      email: scenario.email,
      name: scenario.name,
      email_verified: scenario.emailVerified,
    },
    body: scenario.body.text,
  });
}

/** The fields of two Preferences that differ, by name, so a mismatch names its field. */
function differences(actual: Preferences, expected: Preferences): string[] {
  const found: string[] = [];
  if (actual.userId.value !== expected.userId.value) found.push("userId");
  if (actual.email !== expected.email) found.push("email");
  if (actual.name !== expected.name) found.push("name");
  if (actual.active !== expected.active) found.push("active");
  if (actual.courts.length !== expected.courts.length) {
    found.push("courts.length");
  } else {
    expected.courts.forEach((courtId: CourtId, i: number) => {
      if (actual.courts[i]?.value !== courtId.value) found.push(`courts[${i}]`);
    });
  }
  if (actual.windows.length !== expected.windows.length) {
    found.push("windows.length");
  } else {
    expected.windows.forEach((window: DayTimeWindow, i: number) => {
      const other: DayTimeWindow | undefined = actual.windows[i];
      if (other?.day !== window.day || other.hourStart !== window.hourStart || other.hourEnd !== window.hourEnd) {
        found.push(`windows[${i}]`);
      }
    });
  }
  return found;
}

/** The response body a Preferences should give, written out field by field as a plain literal. */
function responseLiteral(preferences: Preferences): Record<string, unknown> {
  return {
    email: preferences.email,
    ...(preferences.name === undefined ? {} : { name: preferences.name }),
    courts: preferences.courts.map((courtId: CourtId) => courtId.value),
    dayTimeWindows: preferences.windows.map((w: DayTimeWindow) => ({
      day: w.day,
      hourStart: w.hourStart,
      hourEnd: w.hourEnd,
    })),
    active: preferences.active,
  };
}

/** What the handler must answer, worked out from the scenario in the order the design's PUT steps run. */
type Expected =
  | { readonly status: 403 }
  | { readonly status: 400; readonly body: { message: string; details: string[] } }
  | { readonly status: 400; readonly body: "schema" }
  | { readonly status: 200; readonly preferences: Preferences };

function expectedOutcome(scenario: Scenario): Expected {
  if (scenario.emailVerified !== true && scenario.emailVerified !== "true") return { status: 403 };
  let value: unknown;
  try {
    // API Gateway sends no body as an absent field, which the handler reads as empty text.
    value = JSON.parse(scenario.body.text ?? "");
  } catch {
    return { status: 400, body: { message: "Invalid request body", details: ["body must be a JSON object"] } };
  }
  const parsed = PreferencesBody.safeParse(value);
  if (!parsed.success) return { status: 400, body: "schema" };
  // Identity from the claims, choices from the body (R5.5), built here rather than with the handler's mapper.
  const input: PreferencesInput = {
    userId: UserId.of(scenario.callerSub),
    email: scenario.email,
    ...(scenario.name === undefined ? {} : { name: scenario.name }),
    courts: parsed.data.courts,
    windows: parsed.data.dayTimeWindows,
    active: parsed.data.active,
  };
  try {
    return { status: 200, preferences: Preferences.create(input, POLICY) };
  } catch (error: unknown) {
    if (!(error instanceof ValidationError)) throw error;
    return { status: 400, body: { message: error.message, details: [...error.details] } };
  }
}

/** Every recorded line as text, Errors included with their name, message and stack. */
function logText(logger: RecordingLogSink): string {
  return JSON.stringify(logger.entries, (_key: string, value: unknown): unknown =>
    value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value,
  );
}

/** Every string value in a parsed JSON body, at any depth. */
function stringLeaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringLeaves);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(stringLeaves);
  return [];
}

/**
 * What no log line may hold (R9.4): the claims' email and name, the token, the body text and each string in the
 * body. Short generated strings are left out, because a value like "a" occurs in any log line by chance.
 */
function forbiddenInLogs(scenario: Scenario): string[] {
  const forbidden: string[] = [scenario.email, TOKEN_TEXT];
  if (scenario.name !== undefined && scenario.name.trim().length > 0) forbidden.push(scenario.name);
  const text: string | null = scenario.body.text;
  if (text !== null) {
    if (text.length >= MIN_CHECKED_LENGTH) forbidden.push(text);
    if (parsesAsJson(text)) {
      forbidden.push(
        ...stringLeaves(JSON.parse(text)).filter((leaf: string) => leaf.length >= MIN_CHECKED_LENGTH),
      );
    }
  }
  return forbidden;
}

/** The forbidden strings found in the log text, raw or as JSON.stringify escapes them. */
function leaks(log: string, forbidden: readonly string[]): string[] {
  return forbidden.filter((value: string) => log.includes(value) || log.includes(JSON.stringify(value).slice(1, -1)));
}

// Feature: 07-auth-and-preferences-api, Property 3: PUT saves exactly what the domain accepts and nothing else
// **Validates: Requirements 5.4, 5.5, 7.1, 7.2, 7.3, 7.4, 7.7, 9.2, 9.4, 10.3**
//
// Model-based: the expected answer is worked out from the scenario alone (the email_verified claim, JSON.parse, the
// Preferences_Body schema, then Preferences.create of the body with the claims' sub, email and name), and the store
// is checked against it afterwards: on 200 the caller holds exactly what create returned and every other user is
// untouched; on any 4xx every user, the caller included, holds what they held before and nothing was read or saved.
describe("Feature: 07-auth-and-preferences-api, Property 3: PUT saves exactly what the domain accepts and nothing else", () => {
  it("R5.4 R5.5 R7.1–R7.4 R7.7 R9.2 R9.4 R10.3 answers 403, 400 or 200 as the claims, schema and domain decide, and stores only a 200's preferences", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario: Scenario) => {
        const before: Map<string, Preferences> = new Map<string, Preferences>();
        for (const g of scenario.stored) before.set(g.preferences.userId.value, g.preferences);
        const h: Harness = harness([...before.values()]);

        const result: APIGatewayProxyStructuredResultV2 = await h.handler(putEvent(scenario), CONTEXT);
        const expected: Expected = expectedOutcome(scenario);

        // R9.2: every response is JSON with the content type set.
        expect(result.statusCode).toBe(expected.status);
        expect(result.headers?.["content-type"]).toBe("application/json");
        expect(typeof result.body).toBe("string");
        const body: unknown = JSON.parse(result.body ?? "");

        if (expected.status === 200) {
          // R7.1, R7.7, R10.3: the response is the saved preferences, and only the caller's item was written.
          expect(body).toStrictEqual(responseLiteral(expected.preferences));
          expect(PreferencesResponse.safeParse(body).success).toBe(true);
          expect(h.journal).toEqual([`save preferences ${scenario.callerSub}`]);
          expect(h.repository.saves.map((s) => s.at)).toEqual([NOW]);
          const stored: Preferences | null = await h.repository.get(UserId.of(scenario.callerSub));
          expect(stored).not.toBeNull();
          if (stored !== null) expect(differences(stored, expected.preferences)).toEqual([]);
        } else {
          // R5.4, R7.2–R7.4, R7.7: a 4xx is an Error_Response and nothing was read or saved.
          expect(ErrorResponse.safeParse(body).success).toBe(true);
          expect(h.journal).toEqual([]);
          expect(h.repository.saves).toEqual([]);
          if (expected.status === 403) {
            expect(body).toStrictEqual({ message: "email address not verified" });
          } else if (expected.body === "schema") {
            // R7.3: the details name the failing fields; their wording is the mapper's, checked in its own tests.
            expect(body).toMatchObject({ message: "Invalid request body" });
            const details: unknown = (body as { details?: unknown }).details;
            expect(Array.isArray(details) && details.length > 0).toBe(true);
          } else {
            // R7.2 for text that isn't JSON; R7.4 for a body create rejects: exactly the ValidationError's details.
            expect(body).toStrictEqual(expected.body);
          }
          const callerBefore: Preferences | undefined = before.get(scenario.callerSub);
          const callerAfter: Preferences | null = await h.repository.get(UserId.of(scenario.callerSub));
          expect(callerAfter).toBe(callerBefore ?? null);
        }

        // R7.7: every other user's preferences are the instance stored before the request.
        for (const [userId, preferences] of before) {
          if (userId === scenario.callerSub) continue;
          expect(await h.repository.get(UserId.of(userId))).toBe(preferences);
        }

        // R9.4: no log line holds the email, name, token or body text.
        expect(h.logger.entries.length).toBeGreaterThan(0);
        expect(leaks(logText(h.logger), forbiddenInLogs(scenario))).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});

/** The most milliseconds between the two saves. The least is 1, so the second save's time always differs. */
const MAX_GAP_MS = 24 * 60 * 60 * 1000;

// Feature: 07-auth-and-preferences-api, Property 4: Saving the same body twice changes nothing but the time
// **Validates: Requirements 7.6**
//
// The same scenario as Property 3, sent twice with the same claims and body through two handlers that share one
// repository, the second on a clock `gap` ms later. The repository keeps `updatedAt` apart from the Preferences, as
// the `at` of each save, so "every attribute except updatedAt" is the stored Preferences and the time is `at`. A 4xx
// first answer must repeat exactly and leave the store as it was; Property 3 already checks what each answer is.
describe("Feature: 07-auth-and-preferences-api, Property 4: Saving the same body twice changes nothing but the time", () => {
  it("R7.6 gives the same answer to a repeated PUT and stores the same preferences, only updatedAt moving", async () => {
    // Counted so the test fails rather than passes vacuously if the generators stop reaching a 200.
    let saved = 0;
    const gapArb: fc.Arbitrary<number> = fc.integer({ min: 1, max: MAX_GAP_MS });
    await fc.assert(
      fc.asyncProperty(scenarioArb, gapArb, async (scenario: Scenario, gap: number) => {
        const before: Map<string, Preferences> = new Map<string, Preferences>();
        for (const g of scenario.stored) before.set(g.preferences.userId.value, g.preferences);
        const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({
          initial: [...before.values()],
        });
        const later: Date = new Date(NOW.getTime() + gap);
        const handlerAt = (instant: Date): ApiHandler =>
          createPutPreferencesHandler({
            savePreferences: new SavePreferences(repository, POLICY, new FixedClock(instant)),
            logger: new RecordingLogSink(),
          });

        const first: APIGatewayProxyStructuredResultV2 = await handlerAt(NOW)(putEvent(scenario), CONTEXT);
        const afterFirst: Preferences | null = await repository.get(UserId.of(scenario.callerSub));
        const second: APIGatewayProxyStructuredResultV2 = await handlerAt(later)(putEvent(scenario), CONTEXT);
        const afterSecond: Preferences | null = await repository.get(UserId.of(scenario.callerSub));

        // The same status and the same body text, whatever the first answer was.
        expect(second.statusCode).toBe(first.statusCode);
        expect(second.headers?.["content-type"]).toBe("application/json");
        expect(second.body).toBe(first.body);

        if (first.statusCode === 200) {
          saved += 1;
          expect(afterFirst).not.toBeNull();
          expect(afterSecond).not.toBeNull();
          if (afterFirst !== null && afterSecond !== null) {
            expect(differences(afterSecond, afterFirst)).toEqual([]);
            // The response is the stored preferences both times, so the equal bodies are the equal saves.
            expect(JSON.parse(second.body ?? "")).toStrictEqual(responseLiteral(afterSecond));
          }
          // Only updatedAt moves: each save is written at its own clock's time.
          expect(repository.saves.map((s) => s.at)).toEqual([NOW, later]);
        } else {
          // Neither 4xx wrote anything, so the caller holds what they held before both requests.
          expect(repository.saves).toEqual([]);
          expect(afterFirst).toBe(before.get(scenario.callerSub) ?? null);
          expect(afterSecond).toBe(before.get(scenario.callerSub) ?? null);
        }
      }),
      { numRuns: RUNS },
    );
    expect(saved).toBeGreaterThan(0);
  });
});
