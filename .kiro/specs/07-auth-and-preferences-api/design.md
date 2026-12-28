# Design Document: 07-auth-and-preferences-api

## Overview

S07 adds the user-facing half of the system. After S07:

1. **Accounts.** Each Stateful stack holds a Cognito user pool on the Essentials plan, with email as the username,
   optional TOTP, and one public SPA client that signs in with SRP. Dev's client also allows the admin password flow,
   so the CLI can get a token for the evidence (D2).
2. **API.** Each App stack holds an HTTP API with three routes, `GET /me/preferences`, `PUT /me/preferences` and
   `GET /me/notifications`. A Cognito JWT authorizer pinned to the SPA client guards every route, the `$default` stage
   is throttled to 2 requests a second (burst 10) and writes JSON access logs.
3. **Handlers.** One Lambda per route, each a one-route Powertools HTTP `Router`. `entrypoints/shared/auth.ts` accepts
   only ID tokens (`token_use` `id`) and reads `sub`, `email`, `name` and `email_verified`. The handlers run
   `GetPreferences` (AP-09), `SavePreferences` (AP-10) and `ListNotifications` (AP-11) against the S04 repositories.
4. **Contracts.** `packages/api-contracts` holds the Zod schemas of the request body, the two response bodies and the
   error body. The handlers parse requests with them; S10's SPA imports the same types.
5. **Sync.** A `SubscriptionSync` Lambda in `NotificationEngine` reads the UserPreferences stream from
   `TRIM_HORIZON`, decodes each record with `decodePreferencesChange`, and runs `SyncSubscriptions` (AP-12, AP-13), so
   a user's CourtSubscription rows follow every save, pause and deletion. Failed records go to `SyncFailures`.
6. **Evidence and docs.** You deploy both dev stacks, sign up a test user, call the API with curl, and check the
   subscription rows. The architecture docs, README and plan are updated at close-out.

The polling path doesn't change, and no table is changed or replaced.

## Scope

- **Stateful stack:** new `UserAuth` construct (user pool, SPA client). `StatefulStack` exposes `auth`.
- **App stack:** new `PreferencesApi` construct (HTTP API, stage, access-log group, authorizer, three functions,
  routes). `NotificationEngine` gains `SubscriptionSync`, its stream mapping and `SyncFailures`.
- **Config:** `StageConfig` gains `siteOrigins` and `adminPasswordAuth`.
- **Backend config:** `PreferencesApiEnv`, `NotificationsApiEnv`, `SubscriptionSyncEnv` in `config/env.ts`;
  `config/preferencePolicy.ts` with the two caps.
- **Entrypoints:** `entrypoints/api/` (three entries, three factories, `mappers.ts`); `entrypoints/engine/`
  (subscription-sync entry and factory); `entrypoints/shared/auth.ts` and `httpErrors.ts`.
- **Composition:** one builder per use case: `getPreferences.ts`, `savePreferences.ts`, `listNotifications.ts`,
  `syncSubscriptions.ts`.
- **Application:** route names in the doc comments of `GetPreferences`, `SavePreferences` and `ListNotifications`.
- **Package:** `packages/api-contracts` gets its schemas and its first tests.
- **Dependencies:** `@aws-lambda-powertools/event-handler` 2.38.0 and `@tennis/api-contracts` in the backend, `zod`
  4.6.7 in api-contracts.
- **Deploy (user-run):** `TennisDev-Stateful` and `TennisDev-App`.
- **Close-out:** INFRASTRUCTURE.md, SOFTWARE_ARCHITECTURE.md, DATA_MODEL.md, README.md, SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- **The SPA** (S10), its sign-up screens and its token refresh. S10 must refresh with `GetTokensFromRefreshToken`
  (D5) and checks Amplify JS against refresh-token rotation (INFRASTRUCTURE.md §12 item 11).
- **CloudFront origin in CORS** (S09). Prod has no CORS configuration until then (D21).
- **The notifier, the stream-handler's matching and SES** (S06).
- **Alarms** on `SyncFailures`, the subscription-sync iterator age and API 5xx (S08, INFRASTRUCTURE.md §6.7 items
  3–6, 8 and 10).
- **Powertools Tracer and custom metrics** (S08). Lambda active tracing stays on, as for every `TennisFunction`.
- **Account deletion flow.** Deleting a UserPreferences item already clears its rows (R11.3); there is no API for it.
- **Managed login, a user pool domain, social sign-in, Cognito triggers** (INFRASTRUCTURE.md §6.2).
- **Cognito email through SES** (`UserPoolEmail.withSES`). The default sender's 50 emails a day is enough for now.
- **Root `SPEC.md` and `ARCHITECTURE.md`** (Q4, D4).
- **Prod deploy:** you decide when; this spec names only the dev stacks (R16.11).

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Tables | Logical IDs and properties unchanged (R15.2) | `DataTables.test.ts` unchanged and passing; Stateful snapshot diff shows only UserAuth and outputs; `cdk diff` shows no table change (any is a stop) |
| Domain, ports, adapters | Unchanged (R15.3) | `git diff --stat main -- backend/src/domain backend/src/application/ports backend/src/adapters` is empty |
| Use cases | Only the three route doc comments (R15.4) | `git diff main -- backend/src/application/use-cases` |
| Polling path | Code, schedules, queues, mappings and IAM unchanged (R15.5) | `NotificationEngine.test.ts` S02/S05 cases; App snapshot diff |
| Dependencies | Only the three of R15.6 | `package.json` diffs; `workspace.test.ts` |
| Fakes | Existing behaviour unchanged (R15.7) | `recordingFakes.test.ts`, contract runs on the fakes |
| S01–S05 tests | Names and expected outcomes unchanged except the "Existing tests that change" table (R15.8) | Test diff review |
| App snapshots | Only S07 resources, metadata, Stateful-output parameters and `S3Key` (R15.9) | Snapshot diff review |
| `legacy/`, `har/`, `docs/reference/`, root `SPEC.md`, `ARCHITECTURE.md` | Untouched (R15.1) | `git diff --stat` |
| Legacy stack | Not deployed or edited (R15.10) | `git diff --stat -- legacy/` |

## References

- [requirements.md](./requirements.md): R1–R17 and the Q1–Q4 answers.
- [INFRASTRUCTURE.md](../../../docs/architecture/INFRASTRUCTURE.md): §2 (stacks, weak references, StageConfig), §4
  (constructs), §5 (`TennisFunction`), §6.2 (`UserAuth`), §6.3 (`PreferencesApi`), §6.4 (stream event sources,
  subscription-sync column), §7 (IAM table), §8 (cdk-nag plan), §9 (tests), §10 (deploy), §11 (cost), §12 items 1, 6,
  11 and 12.
- [SOFTWARE_ARCHITECTURE.md](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md): §5.1 (use cases), §6.2 rule 6
  (cursor owner), §6.3 (stream decoders), §7 (entry files, factories, `auth.ts`, `httpErrors.ts`, api-contracts), §8
  (layer rules), §9 (testing).
- [DATA_MODEL.md](../../../docs/architecture/DATA_MODEL.md): §3.1, §3.2, §3.4; §4 AP-09 to AP-13; §5 (stream fan-out);
  §8 Q1 (row cap).
- [SPEC_IMPLEMENTATION_PLAN.md](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md): S07 entry; S03 and S04 scope
  changes and hand-offs.
- [03-domain-model design](../03-domain-model/design.md): D10, D11 (caps and `name` handed to S07), D15, D19.
- [04-persistence-adapters design](../04-persistence-adapters/design.md): D3, D5, D7, D9, D13; this document's format.
- [05-court-polling design](../05-court-polling/design.md): D9 (root docs left alone), D15 (entry-file rules).
- Cognito: [settings you can't change](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-updating.html)
  lists the user pool ID, `AliasAttributes`/`UsernameAttributes`, username case sensitivity, the client secret,
  required attributes and custom-attribute deletion, and says SMS can't be turned off once on; the
  [refresh token guide](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html)
  says rotation isn't compatible with `REFRESH_TOKEN_AUTH` and needs `GetTokensFromRefreshToken`;
  [pricing](https://aws.amazon.com/cognito/pricing/) gives Essentials 10,000 free MAUs a month, then $0.015 per MAU.
  (Paraphrased.)
- API Gateway: [JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)
  check `aud`, or `client_id` when there is no `aud`, against the configured audience, and pass the claims to Lambda
  in `requestContext.authorizer.jwt.claims`; the page notes that nothing standard tells an access token from an ID
  token; [pricing](https://aws.amazon.com/api-gateway/pricing/) gives HTTP APIs about $1 per million requests and
  a 12-month free tier for new accounts only. (Paraphrased.)
- Powertools: [HTTP event handler](https://docs.aws.amazon.com/powertools/typescript/latest/features/event-handler/http/)
  supports HTTP API events, returns Web `Response` objects as given, and answers a failed built-in `validation` with
  422. (Paraphrased.)

## Confirmed facts

Checked in the repository on branch `spec/07-auth-and-preferences-api` (main at `8c3fcb9`), and in the installed
packages.

- **Use cases.** `GetPreferences.execute(userId)` throws `NotFoundError` when nothing is stored.
  `SavePreferences.execute(input)` runs `Preferences.create(input, policy)` before `save(preferences, clock.now())`
  and returns the saved `Preferences`. `ListNotifications.execute(userId, cursor?)` asks for 20
  (`NOTIFICATIONS_PAGE_SIZE`) and passes the cursor through. `SyncSubscriptions.execute(userId, current)` calls
  `apply` only when something differs and rejects `current` for another user. Their doc comments name the routes
  `/preferences` and `/notifications`; INFRASTRUCTURE.md §6.3 and DATA_MODEL.md §4 use `/me/preferences` and
  `/me/notifications` (D7).
- **Domain.** `PreferencesInput` is `{ userId, email, name?, courts: string[], windows: DayTimeWindowProps[], active }`.
  `Preferences.create` collects every problem into one `ValidationError` with `details`. `name` is optional (S03 D11).
  `UserId.of` accepts lowercase UUIDs only.
- **Repositories.** `DynamoPreferencesRepository` (AP-05, AP-09, AP-10), `DynamoSubscriptionRepository` (AP-04,
  AP-12, AP-13; AP-12 queries `SubscriptionsByUser`, `SUBSCRIPTIONS_BY_USER` in `courtSubscriptionKeys.ts`) and
  `DynamoNotificationRepository` (AP-07, AP-08, AP-11) exist and pass their contract suites on DynamoDB Local. Cursor
  errors are `ValidationError("Invalid page request", [reason])`, with no user ID in the reason.
- **Decoder.** `decodePreferencesChange(record)` returns `{ userId, current }`, with `current` null for REMOVE, and
  throws `ValidationError` for a bad record. Fixtures `preferences-insert.json`, `preferences-modify.json` and
  `preferences-remove.json` exist.
- **Entry-file rules.** `entrypoint-layout.test.ts` lists the three engine entries, requires each to import only its
  factory, one builder and the logger, allows exactly one entrypoints → adapters import (stream-handler →
  `decodeSlotChange`), and forbids factories from importing `composition/`, `config/`, `adapters/`, the SDK or the
  Logger.
- **Workspace tests.** `workspace.test.ts` R2.6 requires `packages/api-contracts/src/index.ts` to be exactly
  `export {};`, and R10.7 requires the backend's runtime dependencies to equal a fixed list, each pinned exactly.
- **`table.grant` on a table with a GSI.** In aws-cdk-lib 2.279.0, `TableV2`'s grant adds `${tableArn}/index/*`
  whenever the table has an index (`table-v2-base.js`). CourtSubscription has `SubscriptionsByUser`, so a
  `table.grant` would put `index/*` on the sync role. This settles INFRASTRUCTURE.md §12 item 12 (D18).
- **Refresh-token rotation.** `UserPoolClient` with `refreshTokenRotationGracePeriod` sets
  `RefreshTokenRotation: { Feature: ENABLED, RetryGracePeriodSeconds }` and leaves `ALLOW_REFRESH_TOKEN_AUTH` out of
  `ExplicitAuthFlows` (`user-pool-client.js`), matching Cognito's rule (D5, RI1).
- **S3 on-failure destination.** `aws-lambda-event-sources` has `S3OnFailureDestination`
  (`s3-onfailuire-destination.js`). This settles §12 item 6; S07 doesn't use it (D19).
- **cdk-nag 3.1.0.** `AwsSolutions-APIG4` checks `AWS::ApiGatewayV2::Route` `AuthorizationType` (JWT is compliant).
  `AwsSolutions-COG4` checks REST `AWS::ApiGateway::Method` only, so it doesn't apply. `APIG1` checks HTTP API stage
  access logs. `APIG2`, `APIG3` and `APIG6` check REST resources only. `COG2` (MFA not required) is a warning and
  `COG8` (not Plus) an error, both on `CfnUserPool`. This settles §12 item 1 (D26).
- **Powertools.** `@aws-lambda-powertools/event-handler` 2.38.0 exists, matching the installed Logger and Batch
  2.38.0. Its only required peer is `@standard-schema/spec` (types only), which npm installs with it. Without a
  `logger` option, the `Router` logs only warnings and errors, to `console`. `reqCtx.event` is the Lambda event; its
  doc says a later major leaves it undefined only for requests that don't come from a Lambda event.
- **Infrastructure tests.** `NotificationEngine.test.ts` counts functions (3), queues (4), mappings (2) and
  acknowledgements; `app.test.ts` compares an exact resource-type list per stack; `bundles.test.ts` builds the
  `NotificationEngine` with three functions; four test files build `StageConfig` literals. Each of these changes
  (see "Existing tests that change").

## Settings fixed at creation (check at gate 1)

These can't be changed once the resource exists. Changing them means a new user pool (every account lost, every
user signs up again, and the `sub`, which is the UserPreferences key, changes) or a new client (new client ID, so
the authorizer audience and the SPA config change).

| Setting | Value | CloudFormation | Requirement |
|---|---|---|---|
| Sign-in identifier | Email address is the username; no aliases, no preferred username, no phone | `UsernameAttributes: ["email"]`, no `AliasAttributes` | R1.2 |
| Case sensitivity | Case-insensitive (`Alice@x.com` = `alice@x.com`) | `UsernameConfiguration.CaseSensitive: false` | R1.3 |
| Required attributes | `email` only | `Schema`: `email` `Required: true` | R1.4 |
| `email` | Mutable | `Schema`: `email` `Mutable: true` | R1.4 |
| `name` | Optional, mutable (Q1) | `Schema`: `name` `Required: false`, `Mutable: true` | R1.4 |
| Custom attributes | None (a custom attribute can never be deleted) | no `custom:` entries in `Schema` | R1.5 |
| SMS | Never turned on (it can't be turned off again) | no `SmsConfiguration`, no SMS role | R1.12 |
| Client secret | None (public client) | `GenerateSecret: false` | R2.1 |

Everything else (feature plan, MFA, password policy, recovery, auth flows, token validity, rotation, attribute
permissions, deletion protection) can be changed later with an update.

## Architecture

### After S07

```mermaid
flowchart LR
    subgraph Stateful["TennisDev-Stateful / TennisProd-Stateful"]
        UP_POOL["UserAuth/UserPool<br/>Essentials, email username"]
        SPA["UserAuth/SpaClient<br/>SRP, no secret, no OAuth"]
        PREFS[("UserPreferences<br/>stream NEW_AND_OLD")]
        SUBS[("CourtSubscription<br/>GSI SubscriptionsByUser")]
        HIST[("NotificationHistory")]
    end
    subgraph App["TennisDev-App / TennisProd-App"]
        subgraph API["PreferencesApi"]
            HTTP["HttpApi + $default stage<br/>2 rps, burst 10, access logs"]
            AUTHZ["JWT authorizer<br/>issuer pool, audience SpaClient"]
            GET["GetPreferences λ"]
            PUT["PutPreferences λ"]
            LIST["ListNotifications λ"]
        end
        subgraph ENG["NotificationEngine"]
            SYNC["SubscriptionSync λ"]
            SF["SyncFailures (SQS)"]
            POLL["polling path (unchanged)"]
        end
    end
    Browser["SPA (S10) / curl"] -- "ID token" --> HTTP
    HTTP --> AUTHZ
    AUTHZ -. "JWKS" .-> UP_POOL
    HTTP -- "GET /me/preferences" --> GET
    HTTP -- "PUT /me/preferences" --> PUT
    HTTP -- "GET /me/notifications" --> LIST
    GET -- "AP-09 GetItem" --> PREFS
    PUT -- "AP-10 UpdateItem" --> PREFS
    LIST -- "AP-11 Query" --> HIST
    PREFS -- "stream TRIM_HORIZON" --> SYNC
    SYNC -- "AP-12 Query GSI" --> SUBS
    SYNC -- "AP-13 BatchWriteItem" --> SUBS
    SYNC -. "on failure" .-> SF
```

### One API request

```mermaid
sequenceDiagram
    participant C as Client
    participant G as HTTP API ($default)
    participant A as JWT authorizer
    participant H as handler (Router)
    participant U as use case
    participant R as repository
    C->>G: PUT /me/preferences, Authorization: <ID token>
    G->>G: stage throttle (2 rps, burst 10)
    G->>A: validate signature, iss, aud = SpaClient, exp
    alt token invalid or missing
        A-->>C: 401 (API Gateway)
    else valid
        G->>H: payload 2.0 event with jwt.claims
        H->>H: auth.ts: token_use = id, sub, email, email_verified
        alt not an ID token / bad claims
            H-->>C: 401 Error_Response
        else email not verified (PUT only)
            H-->>C: 403 Error_Response
        else
            H->>H: JSON.parse + PreferencesBody schema
            H->>U: SavePreferences.execute({ userId: sub, email, name, ... })
            U->>U: Preferences.create (policy: COURTS, 10, 50)
            U->>R: save (AP-10)
            R-->>U: ok
            H-->>C: 200 Preferences_Response
        end
    end
```

### Subscription sync

```mermaid
sequenceDiagram
    participant S as UserPreferences stream
    participant M as event source mapping
    participant Y as SubscriptionSync λ
    participant D as decodePreferencesChange
    participant SS as SyncSubscriptions
    participant CS as CourtSubscription
    participant F as SyncFailures
    S->>M: records (TRIM_HORIZON, batch ≤ 10)
    M->>Y: batch
    loop each record, in stream order
        Y->>D: decode(record)
        D-->>Y: { userId, current | null }
        Y->>SS: execute(userId, current)
        SS->>CS: AP-12 keysFor (GSI)
        SS->>CS: AP-13 apply(add, remove) only if they differ
        Y->>Y: log "subscriptions synced" / "subscription sync failed"
    end
    Y-->>M: batchItemFailures
    M->>M: retry from first failure, bisect (≤ 5 retries, ≤ 24 h)
    M--)F: shard and sequence range after the last retry
```

## Components and Interfaces

### `packages/api-contracts`

```ts
// packages/api-contracts/src/routes.ts
export const ROUTES = { preferences: "/me/preferences", notifications: "/me/notifications" } as const;

// packages/api-contracts/src/preferences.ts
export const DayTimeWindowBody = z.object({ day: z.number(), hourStart: z.number(), hourEnd: z.number() }).strict();
export const PreferencesBody = z
  .object({
    courts: z.array(z.string().max(64)).max(50),
    dayTimeWindows: z.array(DayTimeWindowBody).max(168),
    active: z.boolean(),
  })
  .strict();
export type PreferencesBody = z.infer<typeof PreferencesBody>;

export const DayTimeWindowView = z
  .object({
    day: z.number().int().min(0).max(6),
    hourStart: z.number().int().min(0).max(23),
    hourEnd: z.number().int().min(1).max(24),
  })
  .strict();
export const PreferencesResponse = z
  .object({
    email: z.string().min(1).max(254),
    name: z.string().min(1).max(256).optional(),
    courts: z.array(z.string().min(1).max(64)).min(1).max(50),
    dayTimeWindows: z.array(DayTimeWindowView).min(1).max(168),
    active: z.boolean(),
  })
  .strict();

// packages/api-contracts/src/notifications.ts
export const NotificationSlot = z
  .object({ courtId: z.string().min(1).max(64), date: z.iso.date(), startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) })
  .strict();
export const NotificationView = z
  .object({
    sentAt: z.iso.datetime(),
    slots: z.array(NotificationSlot).min(1).max(1000),
    slotCount: z.number().int().min(1).max(1000),
    deliveryStatus: z.enum(["sent", "failed", "bounced"]),
  })
  .strict();
export const NotificationsResponse = z
  .object({ items: z.array(NotificationView).max(100), nextCursor: z.string().min(1).max(512).nullable() })
  .strict();
export const NotificationsQuery = z.object({ cursor: z.string().min(1).max(512).optional() });

// packages/api-contracts/src/errors.ts
export const ErrorResponse = z
  .object({ message: z.string().min(1).max(1000), details: z.array(z.string().max(1000)).max(500).optional() })
  .strict();

// packages/api-contracts/src/index.ts re-exports all of the above and their inferred types.
```

The request body schema checks **shape only**: types, unknown keys and array lengths (D13). Integer and range rules,
the catalogue, repeats, overlaps and the caps stay in `Preferences.create`, so every rule has one message and one
test. The array bounds only limit parse work: 50 is five times `maxCourts`, and 168 (7 × 24) is the most windows
that can exist without two overlapping. The response schemas are stricter, because the handlers build those bodies
from valid domain objects and a test checks every one. `NotificationsQuery` isn't strict, because the handler reads
`cursor` and ignores other parameters. `package.json` gains `"dependencies": { "zod": "4.6.7" }`; the tsconfig keeps
no Node types (R10.6).

### `entrypoints/shared/auth.ts`

```ts
export interface CallerIdentity {
  readonly userId: UserId;
  readonly email: string;
  readonly name: string | undefined;   // the `name` claim when it is a string
  readonly emailVerified: boolean;     // claim true or "true" (D11)
}
export type IdentityResult =
  | { readonly ok: true; readonly identity: CallerIdentity }
  | { readonly ok: false; readonly reason: string };   // fixed text, never a claim value

/** The caller from an HTTP API payload-2.0 event's JWT claims. The only place identity is read (§7). */
export function identityFrom(event: unknown): IdentityResult;
```

Checks, in order: `requestContext.authorizer.jwt.claims` is an object; `token_use` is `"id"` (else reason
`"an ID token is required"`); `sub` passes `UserId.of`; `email` is a non-empty string. Each failure is a 401
(R5.2, R5.3). The reason goes into the warn log and the Error_Response message, and never holds a claim value.

### `entrypoints/shared/httpErrors.ts`

```ts
export function jsonResponse(status: number, body: unknown): Response;   // content-type: application/json
export function errorResponse(status: number, message: string, details?: readonly string[]): Response;
/** ValidationError → 400 { message, details }, NotFoundError → 404 { message }, anything else → 500. */
export function toErrorResponse(error: unknown): { status: 400 | 404 | 500; response: Response };
```

A 500 body is exactly `{ "message": "Internal server error" }` (R9.1). `details` is omitted when the error has none.

### `entrypoints/api/mappers.ts`

```ts
export function toPreferencesInput(identity: CallerIdentity, body: PreferencesBody): PreferencesInput;
export function toPreferencesResponse(preferences: Preferences): PreferencesResponse;
export function toNotificationsResponse(page: Page<Notification>): NotificationsResponse;
export function bodyIssues(error: z.ZodError): string[];   // "<path>: <message>", as itemErrors.ts writes them
```

`toPreferencesInput` takes `userId`, `email` and `name` from the identity and `courts`, `dayTimeWindows` (as
`windows`) and `active` from the body (R5.5). `toPreferencesResponse` omits `name` when it is undefined. Slots become
`{ courtId, date, startTime }` from `SlotId`; `sesMessageId` is never mapped (R8.6).

### API handler factories

```ts
// entrypoints/api/createGetPreferencesHandler.ts (the other two have the same shape)
export interface GetPreferencesHandlerDeps {
  readonly getPreferences: Pick<GetPreferences, "execute">;
  readonly logger: LogSink;
}
export type ApiHandler = (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context,
) => Promise<APIGatewayProxyStructuredResultV2>;
export function createGetPreferencesHandler(deps: GetPreferencesHandlerDeps): ApiHandler;

export interface PutPreferencesHandlerDeps { readonly savePreferences: Pick<SavePreferences, "execute">; readonly logger: LogSink }
export interface ListNotificationsHandlerDeps { readonly listNotifications: Pick<ListNotifications, "execute">; readonly logger: LogSink }
```

Each factory builds one `Router` with one route (`app.get(ROUTES.preferences, …)` and so on) and a `notFound`
handler that answers 404 with an Error_Response, and returns
`async (event, context) => { deps.logger.addContext(context); return app.resolve(event, context); }` (R9.5). The
route handler:

1. `identityFrom(reqCtx.event)`; on failure, log `request rejected` (warn: `routeKey`, `status` 401, `reason`) and
   return 401.
2. PUT only: `emailVerified` false → `request rejected` (403) and return 403 (R5.4).
3. PUT only: read `reqCtx.req.text()`; an empty or non-JSON body is 400 with message `Invalid request body` and
   detail `body must be a JSON object` (R7.2); `PreferencesBody.safeParse` failure is 400 with
   `bodyIssues(error)` (R7.3).
4. LIST only: `NotificationsQuery.safeParse` of the query parameters; a failure is 400 (R8.3).
5. Run the use case. A thrown error goes through `toErrorResponse`. A 4xx is logged as `request rejected` (warn:
   `routeKey`, `status`, the error's `name` and `message`, not its details, D12); a 500 as `request failed` (error:
   `routeKey` and the error, R9.1).
6. Success: PUT logs `preferences saved` (info: `userId`, `courts`, `windows`, `active` as counts and flag, R9.3)
   and every route returns `jsonResponse(200, <mapped body>)`.

The route handler catches every error itself, so the `Router` never builds an error body or logs on its own (D10).
No `validation` option is used, because the Router would answer 422 (D9). Factories import the Router, `auth.ts`,
`httpErrors.ts`, `mappers.ts`, `@tennis/api-contracts`, the use-case types and `LogSink`, and nothing the layout
rules forbid (R14.2).

### Subscription-sync handler factory

```ts
// entrypoints/engine/createSubscriptionSyncHandler.ts
export interface SubscriptionSyncDeps {
  /** Structural, so the factory needs no adapter import; decodePreferencesChange fits it. */
  readonly decode: (record: DynamoDBRecord) => { readonly userId: UserId; readonly current: Preferences | null };
  readonly syncSubscriptions: Pick<SyncSubscriptions, "execute">;
  readonly logger: LogSink;
}
export type SubscriptionSyncHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;
export function createSubscriptionSyncHandler(deps: SubscriptionSyncDeps): SubscriptionSyncHandler;
```

Per record: `decode`, then `syncSubscriptions.execute(userId, current)`, then `subscriptions synced` (info: `userId`,
`eventName`, `added`, `removed`, R11.7). Any error: `subscription sync failed` (error: `eventID`, `sequenceNumber`,
`error` as name and message, R11.6), then rethrow so Powertools reports the record. A new
`BatchProcessor(EventType.DynamoDBStreams)` per invocation, with `processInParallel: false` (R11.5, D16).

### Entry files and composition

```ts
// entrypoints/api/get-preferences.ts
export const handler: ApiHandler = createGetPreferencesHandler({ getPreferences: buildGetPreferences(), logger });
// entrypoints/api/put-preferences.ts
export const handler: ApiHandler = createPutPreferencesHandler({ savePreferences: buildSavePreferences(), logger });
// entrypoints/api/list-notifications.ts
export const handler: ApiHandler = createListNotificationsHandler({ listNotifications: buildListNotifications(), logger });
// entrypoints/engine/subscription-sync.ts (D20: the decoder import, as stream-handler.ts does)
export const handler: SubscriptionSyncHandler = createSubscriptionSyncHandler({
  decode: decodePreferencesChange,
  syncSubscriptions: buildSyncSubscriptions(),
  logger,
});
```

```ts
// composition/savePreferences.ts (the other three follow the same pattern)
export function buildSavePreferences(env: PreferencesApiEnv = loadEnv(PreferencesApiEnv)): SavePreferences {
  return new SavePreferences(
    new DynamoPreferencesRepository(new DynamoTable(documentClient(), env.USER_PREFERENCES_TABLE)),
    preferencePolicy(),   // { catalogue: new CourtCatalogue(COURTS), maxCourts: MAX_COURTS, maxSubscriptionRows: MAX_SUBSCRIPTION_ROWS }
    systemClock,
  );
}
```

| Builder | Use case | Repository | Env schema | Variable |
|---|---|---|---|---|
| `buildGetPreferences` | `GetPreferences` | `DynamoPreferencesRepository` | `PreferencesApiEnv` | `USER_PREFERENCES_TABLE` |
| `buildSavePreferences` | `SavePreferences` | `DynamoPreferencesRepository` | `PreferencesApiEnv` | `USER_PREFERENCES_TABLE` |
| `buildListNotifications` | `ListNotifications` | `DynamoNotificationRepository` | `NotificationsApiEnv` | `NOTIFICATION_HISTORY_TABLE` |
| `buildSyncSubscriptions` | `SyncSubscriptions` | `DynamoSubscriptionRepository` | `SubscriptionSyncEnv` | `COURT_SUBSCRIPTION_TABLE` |

`config/preferencePolicy.ts` exports `MAX_COURTS = 10` and `MAX_SUBSCRIPTION_ROWS = 50` and nothing else (R7.5,
D14). `composition/savePreferences.ts` builds the policy object next to the catalogue, so `config/` holds only
values, as `courtLimit.ts` does.

### `UserAuth` (StatefulStack)

```ts
export interface UserAuthProps { readonly config: StageConfig }
export class UserAuth extends Construct {
  readonly userPool: UserPool;
  readonly spaClient: UserPoolClient;
  constructor(scope: Construct, id: string, props: UserAuthProps) {
    super(scope, id);
    const { retainData, adminPasswordAuth } = props.config;
    this.userPool = new UserPool(this, "UserPool", {
      featurePlan: FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: true,
      signInAliases: { email: true },                       // fixed at creation
      signInCaseSensitive: false,                            // fixed at creation
      standardAttributes: {                                  // fixed at creation
        email: { required: true, mutable: true },
        fullname: { required: false, mutable: true },        // CDK's name for `name` (Q1, D1)
      },
      autoVerify: { email: true },
      keepOriginal: { email: true },
      passwordPolicy: { minLength: 12, requireLowercase: true, requireUppercase: true, requireDigits: true, requireSymbols: true },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      mfa: Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false, email: false },   // CDK's default with mfa set is SMS
      enableSmsRole: false,
      email: UserPoolEmail.withCognito(),
      deletionProtection: retainData,
      removalPolicy: retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    this.spaClient = new UserPoolClient(this, "SpaClient", {
      userPool: this.userPool,
      generateSecret: false,                                 // fixed at creation
      authFlows: { userSrp: true, adminUserPassword: adminPasswordAuth },
      disableOAuth: true,
      supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      refreshTokenRotationGracePeriod: Duration.seconds(10), // drops ALLOW_REFRESH_TOKEN_AUTH (D5)
      idTokenValidity: Duration.minutes(60),
      accessTokenValidity: Duration.minutes(60),
      refreshTokenValidity: Duration.days(30),
      readAttributes: new ClientAttributes().withStandardAttributes({ email: true, emailVerified: true, fullname: true }),
      writeAttributes: new ClientAttributes().withStandardAttributes({ email: true, fullname: true }),
    });
    // cdk-nag acknowledgements on the pool: COG2 and COG8 (D26).
  }
}
```

The client is a sibling of the pool (`UserAuth/SpaClient`), not a child from `addClient`, so its path is fixed by
R2.1 alone. `StatefulStack` adds `readonly auth: StatefulAuth` (`{ userPool: IUserPool; spaClient: IUserPoolClient }`)
next to `tables`, so `DataTables.test.ts`'s check of the `tables` keys stays as it is (R3.1). The two logical IDs are
captured at the first synthesis and locked in `UserAuth.test.ts` and `app.test.ts` (R1.17). `RequireRetention` is
unchanged; `UserAuth.test.ts` checks the pool's retention for all four `retainData`/stage combinations, as
`DataTables.test.ts` does for tables.

### `PreferencesApi` (AppStack)

```ts
export interface PreferencesApiProps {
  readonly config: StageConfig;
  readonly userPool: IUserPool;
  readonly spaClient: IUserPoolClient;
  readonly userPreferences: ITableV2;
  readonly notificationHistory: ITableV2;
}
export class PreferencesApi extends Construct {
  constructor(scope: Construct, id: string, props: PreferencesApiProps) {
    // Functions: GetPreferences, PutPreferences (USER_PREFERENCES_TABLE), ListNotifications (NOTIFICATION_HISTORY_TABLE),
    // each a TennisFunction with a 10 s timeout (R14.1).
    // Grants: userPreferences.grant(get, "dynamodb:GetItem"); userPreferences.grant(put, "dynamodb:UpdateItem");
    //         notificationHistory.grant(list, "dynamodb:Query")  — neither table has an index, so no index/* (R13.1–R13.3).
    const authorizer = new HttpUserPoolAuthorizer("Cognito", props.userPool, { userPoolClients: [props.spaClient] });
    const api = new HttpApi(this, "Api", {
      apiName: `${Stack.of(this).stackName}-Preferences`,          // display name only (D22)
      createDefaultStage: false,
      defaultAuthorizer: authorizer,
      ...(props.config.siteOrigins.length > 0 && {
        corsPreflight: {
          allowOrigins: [...props.config.siteOrigins],
          allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.PUT, CorsHttpMethod.OPTIONS],
          allowHeaders: ["authorization", "content-type"],
          maxAge: Duration.hours(1),
        },
      }),
    });
    const accessLogs = new LogGroup(this, "AccessLogs", { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY });
    new HttpStage(this, "Default", {
      httpApi: api,
      stageName: "$default",
      autoDeploy: true,
      throttle: { rateLimit: 2, burstLimit: 10 },                  // Q3, D3
      accessLogSettings: { destination: new LogGroupLogDestination(accessLogs), format: AccessLogFormat.custom(ACCESS_LOG_FORMAT) },
    });
    api.addRoutes({ path: "/me/preferences", methods: [HttpMethod.GET], integration: new RouteScopedLambdaIntegration("GetPreferences", get.fn) });
    api.addRoutes({ path: "/me/preferences", methods: [HttpMethod.PUT], integration: new RouteScopedLambdaIntegration("PutPreferences", put.fn) });
    api.addRoutes({ path: "/me/notifications", methods: [HttpMethod.GET], integration: new RouteScopedLambdaIntegration("ListNotifications", list.fn) });
  }
}
```

`RouteScopedLambdaIntegration` is an unexported subclass of `HttpLambdaIntegration` in `PreferencesApi.ts`. It keeps payload
format 2.0 and overrides `completeBind`, so each function gets exactly one `AWS::Lambda::Permission`, whose
`SourceArn` is the route's own `routeArn` (`<api>/*/<METHOD><path>`) (R4.8). In aws-cdk-lib 2.279.0 the default
permission is `<api>/*/*<path>`, with any method, and `scopePermissionToRoute: false` gives an API-wide `<api>/*/*/*`
one instead (found in task 12.1, settled in 12.2). The route paths are literals in
the construct; `PreferencesApi.test.ts` reads `ROUTES` from `packages/api-contracts/src/routes.ts` with the TypeScript
parser (as `NotificationEngine.test.ts` reads env schema names) and checks they match. `AccessLogFormat` comes from
`aws-cdk-lib/aws-apigateway`, as INFRASTRUCTURE.md §6.3 shows. The construct, stage, log group, authorizer and route
IDs are fixed and never renamed.

### `NotificationEngine` additions

```ts
export interface NotificationEngineProps {
  readonly config: StageConfig;
  readonly courtAvailability: ITableV2;
  readonly userPreferences: ITableV2;    // S07: stream source of SubscriptionSync
  readonly courtSubscription: ITableV2;  // S07: AP-12, AP-13
}
// ...after the existing resources, which stay as they are:
const syncFailures = this.queue("SyncFailures", { retentionPeriod: FAILURE_RETENTION });   // + AwsSolutions-SQS3 ack
const subscriptionSync = new TennisFunction(this, "SubscriptionSync", {
  entry: entry("engine/subscription-sync"),
  timeout: Duration.seconds(60),                                    // D17
  environment: { COURT_SUBSCRIPTION_TABLE: props.courtSubscription.tableName },
});
// Hand-written, because courtSubscription.grant would add <arn>/index/* (D18).
subscriptionSync.fn.addToRolePolicy(new PolicyStatement({ actions: ["dynamodb:BatchWriteItem"], resources: [props.courtSubscription.tableArn] }));
subscriptionSync.fn.addToRolePolicy(new PolicyStatement({
  actions: ["dynamodb:Query"],
  resources: [`${props.courtSubscription.tableArn}/index/SubscriptionsByUser`],
}));
subscriptionSync.fn.addEventSource(new DynamoEventSource(props.userPreferences, {
  startingPosition: StartingPosition.TRIM_HORIZON,   // a missed change means a user silently gets no alerts
  batchSize: 10,
  bisectBatchOnError: true,
  reportBatchItemFailures: true,
  retryAttempts: 5,
  maxRecordAge: Duration.hours(24),
  parallelizationFactor: 1,                          // keeps per-user order
  onFailure: new SqsDlq(syncFailures),
}));
```

`SyncFailures` is created after `StreamHandlerFailures`, and the new function, statements and mapping after the
schedules, so every existing construct ID and its logical ID stay the same. The `SubscriptionsByUser` name in the
statement is checked against `SUBSCRIPTIONS_BY_USER` in `courtSubscriptionKeys.ts` by the TypeScript parser in
`NotificationEngine.test.ts`.

### `AppStack`, `StatefulStack` and `StageConfig`

```ts
// infrastructure/lib/config.ts
export interface StageConfig {
  readonly stage: StageName;
  readonly env: { readonly account: string; readonly region: string };
  readonly alarms: boolean;
  readonly retainData: boolean;
  /** CORS allow-list for the API (S07). S09 adds the CloudFront URL. */
  readonly siteOrigins: readonly string[];
  /** Allows ALLOW_ADMIN_USER_PASSWORD_AUTH on the SPA client so the CLI can get a token (S07 Q2). Dev only. */
  readonly adminPasswordAuth: boolean;
}
// prod: siteOrigins [], adminPasswordAuth false; dev: siteOrigins ["http://localhost:5173"], adminPasswordAuth true
```

`AppStackProps` gains `readonly auth: StatefulAuth`, and `buildApp()` passes `stateful.auth`. `AppStack` passes
the tables and the auth props as R3.2 lists. All references stay weak (`Fn::GetStackOutput`), so the Stateful stacks
gain one output for each value the App stack reads: the pool ID (the authorizer's issuer is built from it and the
region), the client ID (the audience), and the names, ARNs and stream ARN of the tables it uses. The exact output
list is captured at the first synthesis and checked in `app.test.ts`.

## Data Models

### HTTP responses

| Route | Status | Body | When |
|---|---|---|---|
| `GET /me/preferences` | 200 | Preferences_Response | stored (R6.1, R6.2) |
| | 404 | `{ "message": "No preferences saved for user <sub>" }` | never saved (R6.3) |
| `PUT /me/preferences` | 200 | Preferences_Response of the saved preferences | saved (R7.1) |
| | 400 | `{ "message": "Invalid request body", "details": [...] }` | not JSON, or schema failure (R7.2, R7.3) |
| | 400 | `{ "message": "Invalid preferences for user <sub>", "details": [...] }` | `Preferences.create` rejected it (R7.4) |
| | 403 | `{ "message": "email address not verified" }` | `email_verified` not true (R5.4) |
| `GET /me/notifications` | 200 | Notifications_Response | (R8.1, R8.5) |
| | 400 | `{ "message": "Invalid request", "details": ["cursor must be 1-512 characters"] }` | query fails (R8.3) |
| | 400 | `{ "message": "Invalid page request", "details": [<reason>] }` | cursor malformed or another user's (R8.4) |
| all | 401 | `{ "message": "an ID token is required" }` (or the other fixed reasons) | not an ID token, bad claims (R5.2, R5.3) |
| all | 500 | `{ "message": "Internal server error" }` | anything else (R9.1) |
| all | 401 | API Gateway's `{"message":"Unauthorized"}` | missing, expired or foreign token; never reaches Lambda |
| all | 429 | API Gateway's `{"message":"Too Many Requests"}` | over the stage throttle |

Example PUT body and its response:

```json
{ "courts": ["highbury-tennis", "tufnell-park-tennis"],
  "dayTimeWindows": [{ "day": 6, "hourStart": 10, "hourEnd": 14 }, { "day": 0, "hourStart": 10, "hourEnd": 14 }],
  "active": true }
```

```json
{ "email": "alice@example.com", "name": "Alice",
  "courts": ["highbury-tennis", "tufnell-park-tennis"],
  "dayTimeWindows": [{ "day": 0, "hourStart": 10, "hourEnd": 14 }, { "day": 6, "hourStart": 10, "hourEnd": 14 }],
  "active": true }
```

The response's windows are in `Preferences` order (day, then `hourStart`); courts keep the order given. This body
gives 2 × 8 = 16 subscription rows.

### Token claims read

| Claim | Used for | Rule |
|---|---|---|
| `token_use` | Token type | must be `"id"` (R5.2) |
| `sub` | Caller_Id, every partition key | lowercase UUID (`UserId.of`) (R5.1, R5.3) |
| `email` | Saved email (PUT) | non-empty string (R5.3, R5.5) |
| `name` | Saved name (PUT) | taken when a string, else absent (R5.5) |
| `email_verified` | PUT gate | `true` or `"true"` (R5.4, D11) |

HTTP API passes claims to Lambda as strings, so `email_verified` arrives as `"true"`; the boolean is accepted too, so
a fixture written either way works. The authorizer has already checked signature, issuer, audience and expiry.
With refresh-token rotation on, ID tokens also carry `jti` and `origin_jti`, which nothing reads.

### Log lines

| Lambda | Message | Level | Attributes |
|---|---|---|---|
| API (each) | `request rejected` | warn | `routeKey`, `status` (400/401/403/404), `reason` or `error` (`name`, `message`) |
| API (each) | `request failed` | error | `routeKey`, `error` (name, message, stack) |
| put-preferences | `preferences saved` | info | `userId`, `courts` (count), `windows` (count), `active` |
| subscription-sync | `subscriptions synced` | info | `userId`, `eventName`, `added`, `removed` |
| subscription-sync | `subscription sync failed` | error | `eventID`, `sequenceNumber`, `error` (`name`, `message`) |

No line holds an email, a name, a token, a body or a `ValidationError`'s `details` (R9.4, D12). User IDs are
Cognito `sub`s, not personal data on their own.

### Access-log format (D23)

```json
{ "requestId": "$context.requestId", "requestTimeEpoch": "$context.requestTimeEpoch", "routeKey": "$context.routeKey",
  "status": "$context.status", "responseLength": "$context.responseLength", "responseLatency": "$context.responseLatency",
  "integrationLatency": "$context.integrationLatency", "integrationStatus": "$context.integrationStatus",
  "integrationError": "$context.integrationErrorMessage", "authorizerError": "$context.authorizer.error",
  "sub": "$context.authorizer.claims.sub", "sourceIp": "$context.identity.sourceIp" }
```

### Stage configuration values

| Stage | `siteOrigins` | `adminPasswordAuth` | `retainData` (unchanged) |
|---|---|---|---|
| prod | `[]` | false | true |
| dev | `["http://localhost:5173"]` (Vite's default dev server) | true | false |

### Infrastructure values

| Setting | Value | Requirement |
|---|---|---|
| API functions | 3 × `TennisFunction`, 10 s, 256 MB | R14.1 |
| Stage throttle | 2 requests a second, burst 10 | R4.2 |
| Access logs | own group, 1 month, DESTROY | R4.3 |
| Sync function | `TennisFunction`, 60 s, 256 MB | R12.1 |
| Sync mapping | `TRIM_HORIZON`, batch 10, bisect, partial failures, 5 retries, 24 h, parallelization 1, no filter | R12.2 |
| `SyncFailures` | SSE-SQS, TLS only, 14 days, no consumer | R12.3 |
| User pool retention | prod RETAIN + deletion protection; dev DESTROY, no protection | R1.14, R1.15 |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The properties test `auth.ts`, the mappers and the four handler factories, with the real use cases on the S03
in-memory fakes. The infrastructure criteria (R1–R4, R12–R14) are configuration and are checked with CDK assertions
instead, R15 by diff review, and R16 by your deploy evidence.

Reflection on the prework merged its candidates: R5.1 and R6.1–R6.4 are one isolation property for GET; R5.4, R5.5,
R7.1–R7.4 and R7.7 are one model-based property for PUT, with R9.2, R9.4 and R10.3 as extra oracles in it; R7.6 stays
a separate idempotence property, because R7.7 says nothing about a second save; R5.2, R5.3 and R5.6 are one property
of the identity check; R8.1, R8.4, R8.5 and R8.7 are one property for the list; the two round trips (R10.4, R10.5)
stay separate, because they cover different schemas and mappers; R11.1–R11.3, R11.6 and R11.8 are one model-based
sync property, and R11.4 and R11.9 one idempotence property.

### Property 1: The identity check accepts exactly ID tokens with a valid subject and email

For any claims object (and for events with no claims, a non-object `claims`, or no `authorizer`), with `token_use`
drawn from `"id"`, `"access"`, other strings and non-strings, `sub` from lowercase UUIDs, uppercase UUIDs and other
values, `email` from non-empty strings, empty strings and non-strings, and any `name` and `email_verified`,
`identityFrom` returns `ok: true` exactly when `token_use` is `"id"`, `sub` is a lowercase UUID and `email` is a
non-empty string. On success it returns that `sub` as the `UserId`, `email` unchanged, `name` when it is a string
(otherwise undefined), and `emailVerified` true exactly when the claim is `true` or `"true"`. On failure the reason
contains none of the claim values.

**Validates: Requirements 5.2, 5.3, 5.6**

### Property 2: GET returns the caller's own preferences and nothing else

For any set of users with stored preferences (active or paused), any caller (stored or not), and any request that
also carries other users' IDs in headers, the query string and a body, the Get_Preferences_Handler responds 200 with
exactly `toPreferencesResponse` of the caller's stored preferences when the caller has some, and 404 otherwise. Every
200 body passes the Preferences_Response schema, every 404 body passes the Error_Response schema, every response
has `content-type: application/json`, and the only repository read is for the caller's `sub`.

**Validates: Requirements 5.1, 6.1, 6.2, 6.3, 6.4, 9.2, 10.3**

### Property 3: PUT saves exactly what the domain accepts and nothing else

For any stored preferences of several users, any valid claims with `email_verified` drawn from `true`, `"true"`,
`false`, `"false"`, absent and other values, and any body (non-JSON strings, JSON of any shape, bodies that pass the
schema but break domain rules, and valid bodies, including ones that also carry `email`, `name` or `userId` keys),
the Put_Preferences_Handler:

- responds 403 and changes nothing when `email_verified` isn't true;
- otherwise responds 400 with details and changes nothing when the body isn't JSON, fails the Preferences_Body
  schema, or `Preferences.create` throws for it (the details are exactly the `ValidationError`'s);
- otherwise responds 200, and the caller's stored preferences equal `Preferences.create` of the body with the
  claims' `sub`, `email` and `name`, while every other user's are unchanged.

Every response has `content-type: application/json`, every 200 body passes the Preferences_Response schema and every
error body the Error_Response schema, and no recorded log line contains the generated email, name or body text.

**Validates: Requirements 5.4, 5.5, 7.1, 7.2, 7.3, 7.4, 7.7, 9.2, 9.4, 10.3**

### Property 4: Saving the same body twice changes nothing but the time

For any valid body and claims, saving the body twice through the Put_Preferences_Handler gives two 200 responses with
equal bodies, and the stored preferences after the second save equal those after the first.

**Validates: Requirements 7.6**

### Property 5: The list returns the caller's own pages, and a foreign or broken cursor is refused

For any notifications stored for two distinct users A and B, paging through A's history with the
List_Notifications_Handler returns every one of A's notifications exactly once, newest first, at most 20 per page,
each mapped as `toNotificationsResponse` maps it, and none of B's. Sending any cursor from A's pages as B, or any
string that isn't a cursor the repository issued for B, responds 400 with an Error_Response and returns no
notification. Every 200 body passes the Notifications_Response schema.

**Validates: Requirements 5.1, 8.1, 8.4, 8.5, 8.7, 9.2, 10.3**

### Property 6: A preferences response round-trips through a request body

For any valid `Preferences` whose courts are all in the catalogue (from `preferencesArb`, filtered, since a
restored off-catalogue court is one `Preferences.create` rejects by S03 D6), `toPreferencesResponse` gives a body
that passes the Preferences_Response schema, and its `courts`, `dayTimeWindows` and `active`, sent back as a
Preferences_Body with the same `sub`, `email` and `name`, give `Preferences` equal to the original.

**Validates: Requirements 10.4**

### Property 7: A notifications response round-trips to the stored slots

For any page of valid `Notification`s and any next cursor (or none), `toNotificationsResponse` gives a body that
passes the Notifications_Response schema, holds the items in the page's order with `sentAt` equal to
`toISOString()`, `slotCount` and `deliveryStatus` unchanged, and each slot, rebuilt with `SlotId.of`, equals the
notification's `SlotId` at the same position. The body has no `sesMessageId` key at any level.

**Validates: Requirements 8.5, 8.6, 10.5**

### Property 8: After a batch, each user's rows match their last processed record

For any starting rows for several users and any batch of stream records for those users (INSERT and MODIFY with
active or paused images, REMOVE, records that fail to decode, and records whose `apply` is made to fail), the
Subscription_Sync handler, when at least one record succeeds, reports exactly the failed records' sequence numbers in
`batchItemFailures`, and when every record fails, rejects with `FullBatchFailureError` (Powertools 2.38). In both
cases, afterwards each user's rows equal the Desired_Keys of that user's last successfully processed record in the batch, or the
starting rows when none succeeded. No recorded log line contains an email address or name from the images.

**Validates: Requirements 11.1, 11.2, 11.3, 11.6, 11.8, 9.4**

### Property 9: Processing a batch again changes nothing

For any batch of decodable records whose syncs succeed, processing it a second time returns no `batchItemFailures` and
leaves every user's rows unchanged: equal to their rows after the first run, which are the Desired_Keys of that
user's last record in the batch. The second run may make `apply` calls, because the records replay in stream order
(D16) against the rows stored at that point: a REMOVE then an INSERT for one user removes the rows and adds them back.

**Validates: Requirements 11.4, 11.9**

## Error Handling

| Scenario | Where | Response | Recovery |
|---|---|---|---|
| No token, bad signature, wrong issuer or audience, expired | JWT authorizer | 401 from API Gateway; Lambda isn't invoked | Client signs in again |
| Access token (or any non-ID token) | `auth.ts` | 401 `an ID token is required`, warn log | SPA sends the ID token |
| Claims missing, `sub` not a lowercase UUID, no email | `auth.ts` | 401, warn log | none: a Cognito ID token always has them |
| `email_verified` not true on PUT | put handler | 403, warn log | User verifies their email |
| Body empty, not JSON, schema failure | put handler | 400 with details, no write | Client fixes the body |
| Domain rule broken (unknown court, cap, overlap…) | `Preferences.create` | 400 with every detail, no write | Client fixes the body |
| Never saved | `GetPreferences` | 404 | SPA shows an empty form |
| Cursor empty or over 512 characters | list handler | 400, no read | Client drops the cursor |
| Cursor malformed or another user's | repository | 400 `Invalid page request` | Client starts from page 1 |
| Corrupt stored item (hand-edited) | repository mapper | 400 on GET or list (D12), warn log names the item key | Fix the item |
| DynamoDB error, any other error | handler | 500 `Internal server error`, error log | Client retries; S08 alarm on 5xx |
| Over the stage throttle | API Gateway | 429 | Client backs off |
| Stream record can't be decoded | sync handler | record in `batchItemFailures` by its `SequenceNumber`, error log; others continue. A record with no `dynamodb` section is reported as `""`, which Lambda reads as a whole-batch failure | Retried 5 times (bisected), then metadata to `SyncFailures`; the next save repairs the rows |
| `keysFor` or `apply` fails (throttling, `UnprocessedItems` after 6 tries) | sync handler | as above | Reconcile repairs on retry (DATA_MODEL.md AP-13) |
| Every record of a batch fails | sync handler | Powertools throws `FullBatchFailureError` instead of returning `batchItemFailures`; each record's error line is still written | Lambda retries the whole batch (bisected), then as for a record that can't be decoded |
| Record older than 24 h | event source mapping | metadata to `SyncFailures` | Next save repairs the rows |
| Sync function times out | Lambda | whole batch retried, bisected | as above |

## Testing Strategy

Unit tests and property tests run in the `unit` project with no Docker; integration tests in the `integration`
project on DynamoDB Local; infrastructure tests with `aws-cdk-lib/assertions` in the infrastructure workspace. New
files use S07 requirement numbers in their names, for example `describe("R5.2 an access token gets 401", ...)`. New
blocks in existing files are prefixed `S07`. Existing cases change only as "Existing tests that change" lists.

### Unit tests

- **Contracts** (`packages/api-contracts/test/contracts.test.ts`): the exports (R10.1); unknown keys rejected in each
  schema; each bound accepted at its limit and rejected one past it (R10.2); `ErrorResponse` with and without
  `details`; the package's dependencies are exactly `zod`, and no source file imports a `node:` module (R10.6).
- **`auth.ts`** (`backend/test/unit/entrypoints/shared/auth.test.ts`): the fixture ID-token claims; an access token;
  each missing claim; uppercase `sub`; `email_verified` as `"true"`, `true`, `"false"`; `name` absent and non-string.
- **`httpErrors.ts`**: `ValidationError` with and without details, `NotFoundError`, a plain `Error`, a thrown string;
  content type; the exact 500 body (R9.1, R9.2).
- **Mappers**: the DATA_MODEL.md §3.1 example as a response; an absent `name` omitted; a notification page with a
  `null` and a non-null cursor; no `sesMessageId` (R8.6).
- **Handler factories** (one file each under `backend/test/unit/entrypoints/api/`), with fixture events
  `backend/test/fixtures/events/http-get-preferences.json`, `http-put-preferences.json` and
  `http-list-notifications.json` (HTTP API payload 2.0, ID-token claims as strings), and `RecordingLogSink`:
  - every route: access token → 401 and no use-case call (R5.2); no claims → 401 (R5.3); a use case that throws
    `Error` → 500 and `request failed` (R9.1); `addContext` called first (R9.5);
  - GET: 200 with the stored body, 200 for paused, 404 (R6.1–R6.3);
  - PUT: 403 for `email_verified` `"false"` (R5.4); empty body, `"not json"` and `[]` → 400 (R7.2); an `email` key in
    the body → 400 (R5.5, R7.3); an unknown court → 400 with the domain detail (R7.4); success → 200 and
    `preferences saved` with counts only (R7.1, R9.3); the saved email and name come from the claims (R5.5);
  - LIST: no cursor → first page and `limit` 20 (R8.1); a cursor is passed unchanged to a recording use case (R8.2);
    `cursor=` and a 513-character cursor → 400 with no call, 512 characters accepted (R8.3); a rejected cursor → 400
    (R8.4).
- **Sync handler** (`createSubscriptionSyncHandler.test.ts`): the three preferences fixtures (INSERT, MODIFY, REMOVE)
  with an in-memory subscription repository; a paused image removes every row (R11.2); a batch whose second record
  fails to decode but keeps its `SequenceNumber` reports only that sequence number and still syncs the third (R11.6);
  a record with no `dynamodb` section is reported as `{ itemIdentifier: "" }`, which Lambda treats as a whole-batch
  failure; records run one after another
  (a held `keysFor` keeps the second record from starting, R11.5); `subscriptions synced` fields (R11.7).
- **Config and composition**: the three env schemas name their variable; `MAX_COURTS` 10 and
  `MAX_SUBSCRIPTION_ROWS` 50 (R7.5); each builder constructs its use case from an explicit env without touching
  AWS, as `composition/checkCourtAvailability.test.ts` does.
- **Architecture**: `entrypoint-layout.test.ts` covers the four new entries and factories (R14.2, R14.3).

### Property-based tests

**Library:** fast-check 5.0.1 (`import * as fc from "fast-check"`), already a root dev dependency. Each property is
one test with `numRuns: 100` and a comment tag `Feature: 07-auth-and-preferences-api, Property N: <title>`. Oracles
are written as plain conditions and loops over the generated data, not by calling the code under test. Generators
reuse `backend/test/unit/domain/preferences/arbitraries.ts` (`preferencesArb`, `PREFERENCES_CATALOGUE`, `uuidArb`)
and the notification arbitraries of S03; the PUT property uses a policy with small caps (for example 3 courts, 20
rows) so the cap branch is reached. `fc.record` builds null-prototype objects, so expected values are written as
plain literals.

| Property | File |
|---|---|
| 1 | `backend/test/unit/entrypoints/shared/auth.property.test.ts` |
| 2 | `backend/test/unit/entrypoints/api/createGetPreferencesHandler.property.test.ts` |
| 3, 4 | `backend/test/unit/entrypoints/api/createPutPreferencesHandler.property.test.ts` |
| 5 | `backend/test/unit/entrypoints/api/createListNotificationsHandler.property.test.ts` |
| 6, 7 | `backend/test/unit/entrypoints/api/mappers.property.test.ts` |
| 8, 9 | `backend/test/unit/entrypoints/engine/createSubscriptionSyncHandler.property.test.ts` |

### Integration tests (DynamoDB Local)

- `backend/test/integration/preferencesApi.test.ts`: the put and get handlers built on `DynamoPreferencesRepository`
  against the UserPreferences fixture table: 404, PUT, GET with the same body, PUT again with no `name` claim removes
  the stored name; the list handler on `DynamoNotificationRepository`: 25 stored notifications page as 20 + 5, and
  the first page's cursor sent as another user gives 400.
- `backend/test/integration/subscriptionSync.test.ts`: save preferences with `DynamoPreferencesRepository`, read the
  stored item back, wrap it in an INSERT stream record (marshalled as DynamoDB JSON), run the sync handler on
  `DynamoSubscriptionRepository`, and check the `SubscriptionsByUser` rows; then a MODIFY to paused removes them, and
  a REMOVE on fresh rows removes them.

### Infrastructure tests

- `infrastructure/test/UserAuth.test.ts`: every R1 and R2 setting as a template property, including the
  fixed-at-creation table above; retention and deletion protection for all four `retainData`/stage combinations
  (R1.14, R1.15); `ExplicitAuthFlows` for `adminPasswordAuth` true and false (R2.2, R2.3); the COG2 and COG8
  acknowledgements; logical-ID locks (R1.17).
- `infrastructure/test/PreferencesApi.test.ts`: the API, stage, throttle, access-log format (parsed, exact keys) and
  log group (R4.1–R4.3); the authorizer's issuer and audience and every route's authorizer (R4.4); CORS with and
  without origins (R4.5, R4.6); route keys equal `ROUTES` read from api-contracts; the three permissions' source ARNs
  (R4.8); the three functions' timeouts and environments, each set to exactly what its env schema reads (R14.1); each
  role's statements with `Match.objectEquals` (R13.1–R13.3, R13.6).
- `infrastructure/test/NotificationEngine.test.ts`, S07 blocks: the sync function, its mapping, `SyncFailures`, its
  queue policy and SQS3 acknowledgement, and the sync role's exact statements, with the index name read from
  `courtSubscriptionKeys.ts` (R12, R13.4, R13.5).
- `infrastructure/test/app.test.ts`: the per-stack resource lists, the Stateful → App references for the pool, client
  and tables (R3), no `Fn::ImportValue`, logical-ID locks for the pool and client in both Stateful stacks.
- `infrastructure/test/config.test.ts`: `siteOrigins` and `adminPasswordAuth` per stage (R2.4, R4.7).
- `infrastructure/test/bundles.test.ts`: the four new bundles load and export `handler`; the get-preferences bundle,
  invoked with the GET fixture minus its claims, answers 401; the sync bundle, invoked with one record that fails to
  decode but keeps its `SequenceNumber`, rejects with Powertools' `FullBatchFailureError`, because every record of the
  batch failed (R14.4, D30). Neither invoke reaches the network.
- `nag.test.ts` (unchanged) and `npm run synth` show no error (R14.5).

### Coverage

Unchanged. The `domain/` threshold still applies, and S07 changes nothing there. `application/` stays reported
without a threshold.

### Requirements traceability

| Requirement | Design element | Checked by |
|---|---|---|
| R1 User pool | `UserAuth`, fixed-at-creation table, D1, D26 | `UserAuth.test.ts`, `app.test.ts`, R16.3 |
| R2 SPA client | `UserAuth`, D2, D5, D6 | `UserAuth.test.ts`, `config.test.ts`, R16.3 |
| R3 Wiring | `StatefulStack.auth`, `AppStack` | `app.test.ts` |
| R4 API | `PreferencesApi`, D3, D21–D23 | `PreferencesApi.test.ts`, R16.5, R16.6 |
| R5 Identity | `auth.ts`, D11 | Property 1, handler tests, Properties 2, 3, 5, R16.6 |
| R6 GET | get handler | Property 2, unit and integration tests, R16.5 |
| R7 PUT | put handler, mappers, `preferencePolicy.ts`, D9, D13, D14 | Properties 3, 4, unit and integration tests, R16.5 |
| R8 List | list handler, mappers | Properties 5, 7, unit and integration tests, R16.9 |
| R9 Errors and logs | `httpErrors.ts`, D12 | handler tests, Properties 2, 3, 5, 8 |
| R10 Contracts | `packages/api-contracts`, D13 | contracts tests, Properties 6, 7 |
| R11 Sync | sync handler, D16, D20 | Properties 8, 9, unit and integration tests, R16.7, R16.8, R16.10 |
| R12 Sync infrastructure | `NotificationEngine`, D15, D17, D19 | `NotificationEngine.test.ts` |
| R13 IAM | grants, D18 | `PreferencesApi.test.ts`, `NotificationEngine.test.ts`, R16.2 |
| R14 Functions, bundles, compliance | entry files, D26, D30 | `entrypoint-layout.test.ts`, `bundles.test.ts`, `nag.test.ts`, synth |
| R15 Must not change | "Must not change", "Existing tests that change" | diff review in the checkpoints, snapshot review |
| R16 Dev evidence | "Deploy evidence" | your recorded output |
| R17 Docs | D27 | review, `npm run verify` |

### Deploy evidence (user-run, R16)

All commands are yours, after the agent's `npm run build` and `npm run verify`. `cdk` commands run from
`infrastructure/`; the others from anywhere. Tokens and the test password stay in your shell: paste status codes,
bodies and counts, never a token or password.

1. **Before the deploy (optional, carried over from S05).** `CourtCheckDlq` may still hold S05's `no-such-court`
   message; read its count with `get-queue-attributes` and purge it if it is 1, so later queue checks start at 0.
2. **Diff:** `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`. Expected: Stateful adds
   `AWS::Cognito::UserPool` and `AWS::Cognito::UserPoolClient` and outputs, and shows no `AWS::DynamoDB::GlobalTable`
   change; App adds the PreferencesApi resources, `SubscriptionSync`, its mapping and `SyncFailures`, and changes
   `Code.S3Key` on the orchestrator and worker (their bundles import `config/env.ts`). Anything marked "requires
   replacement", any removed resource, or any table change is a stop (R16.1).
3. **Deploy:** `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`. Check the IAM prompt
   against R13 before approving (R16.2). Both stacks end `UPDATE_COMPLETE`.
4. **IDs:** `aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-Stateful
   --region eu-west-2` for the pool and client IDs and the CourtSubscription table name;
   the same for `TennisDev-App` for the API ID (`AWS::ApiGatewayV2::Api`), the `SyncFailures` URL and the
   `SubscriptionSync` log group.
5. **Pool and client settings (R16.3):** `aws-vault exec tennis -- aws cognito-idp describe-user-pool
   --user-pool-id <pool> --region eu-west-2` and `describe-user-pool-client --user-pool-id <pool> --client-id <client>`.
   Record `UsernameAttributes`, `UsernameConfiguration`, the `email` and `name` schema entries, `UserPoolTier`,
   `MfaConfiguration` (with `get-user-pool-mfa-config` for the TOTP-only second factor), `GenerateSecret` absent (no
   `ClientSecret`), `ExplicitAuthFlows`, `AllowedOAuthFlowsUserPoolClient` false, token validities and
   `RefreshTokenRotation`.
6. **Test user (R16.4):** `aws-vault exec tennis -- aws cognito-idp sign-up --client-id <client> --username <your
   address> --password '<pw>' --user-attributes Name=email,Value=<your address> Name=name,Value='S07 Test'
   --region eu-west-2`, then `confirm-sign-up --client-id <client> --username <your address>
   --confirmation-code <code from the email>`, then `admin-get-user --user-pool-id <pool> --username <your
   address>` (expect `UserStatus` `CONFIRMED`, `email_verified` `true`, and note `sub`).
7. **Tokens:** `read -r ID_TOKEN ACCESS_TOKEN <<< "$(aws-vault exec tennis -- aws cognito-idp admin-initiate-auth
   --user-pool-id <pool> --client-id <client> --auth-flow ADMIN_USER_PASSWORD_AUTH --auth-parameters
   USERNAME=<your address>,PASSWORD='<pw>' --region eu-west-2 --query
   'AuthenticationResult.[IdToken,AccessToken]' --output text)"`.
8. **Calls (R16.5, R16.6, R16.9):** with `API=https://<api id>.execute-api.eu-west-2.amazonaws.com`:
   `curl -sS -w '\n%{http_code}\n' -H "Authorization: $ID_TOKEN" "$API/me/preferences"` (404);
   `curl -sS -w '\n%{http_code}\n' -X PUT -H "Authorization: $ID_TOKEN" -H 'content-type: application/json'
   --data '<the Data Models example body>' "$API/me/preferences"` (200); the GET again (200, same body); the GET with
   `$ACCESS_TOKEN` (401) and with no header (401); `"$API/me/notifications"` (200, `{"items":[],"nextCursor":null}`)
   and `"$API/me/notifications?cursor=not-a-cursor"` (400).
9. **Rows (R16.7, R16.8):** 60 seconds after the PUT, `aws-vault exec tennis -- aws dynamodb query --table-name
   <CourtSubscription> --index-name SubscriptionsByUser --key-condition-expression 'userId = :u'
   --expression-attribute-values '{":u":{"S":"<sub>"}}' --region eu-west-2` lists the 16 rows of the example body.
   PUT the same body with `"active": false`; 60 seconds later the query returns `Count` 0.
10. **Queues and logs (R16.10):** `get-queue-attributes --queue-url <SyncFailures> --attribute-names
    ApproximateNumberOfMessages` is 0; `aws logs filter-log-events --log-group-name <SubscriptionSync group>
    --filter-pattern '{ $.message = "subscriptions synced" }' --start-time <ms before step 8>` shows one line per save
    (`added` 16, then `removed` 16).
11. **Clean-up:** `admin-delete-user --user-pool-id <pool> --username <your address>`, and `aws dynamodb delete-item`
    of the test user's UserPreferences item (a REMOVE record, which the sync handles with no rows left to remove).

Steps 2–11 need no waiting beyond the two 60-second pauses, so they can run in one sitting; each step's evidence is
recorded on its own, so any of steps 5–11 can be deferred without blocking the others.

## Decisions

D1–D4 record the gate-1 answers to Q1–Q4. D5 records the requirements issue RI1. D6–D30 were made while designing.

| ID | Decision | Why |
|---|---|---|
| D1 | **(Q1)** `email` required and mutable, `name` optional and mutable, no custom attributes. Fixed at creation. | S03 D11 handed the choice to S07, and the domain treats `name` as optional. Optional keeps sign-up (CLI included) working without a name; nothing needs one. This departs from INFRASTRUCTURE.md §6.2's `fullname: { required: true }`, which the close-out updates. |
| D2 | **(Q2)** `StageConfig.adminPasswordAuth`: dev true, prod false. Dev's client adds `ALLOW_ADMIN_USER_PASSWORD_AUTH`. | The CLI can't do SRP. `admin-initiate-auth` needs IAM credentials, so the flow isn't open to the public, and prod stays SRP-only. Auth flows can be changed later. |
| D3 | **(Q3)** Stage throttle 2 requests a second, burst 10 (INFRASTRUCTURE.md §6.3 said 10/20). | Cuts the worst-case month from about $60 to about $21 (Cost). 10 users need far less: a page load is 2 requests. |
| D4 | **(Q4)** Root `SPEC.md` and `ARCHITECTURE.md` stay unchanged; the plan's S07 scope changes record that SPEC.md FR4 ("No API Gateway or public endpoints") and the "manual DynamoDB edits" non-goal are now wrong. | Precedent (S01 Q1, S05 D9): S00 rewrites both. A partial edit would leave the rest of SPEC.md stale. |
| D5 | **(RI1)** The client has refresh-token rotation and no `ALLOW_REFRESH_TOKEN_AUTH`; refreshes go through `GetTokensFromRefreshToken`. | Cognito doesn't allow `REFRESH_TOKEN_AUTH` on a rotating client, and CDK leaves the flow out when rotation is set. S10 must refresh with `GetTokensFromRefreshToken` (Amplify JS support is §12 item 11). Rotation can be turned off later if Amplify can't. |
| D6 | The client reads `email`, `email_verified` and `name`, and writes `email` and `name`. | An ID token carries only attributes the client can read. Without `email_verified` the PUT check (R5.4) could never pass. Users must not set `email_verified` themselves, so it isn't writable. |
| D7 | Routes `/me/preferences` and `/me/notifications`; the three use-case doc comments are corrected from `/preferences` and `/notifications`. | INFRASTRUCTURE.md §6.3 and DATA_MODEL.md §4 use `/me/…`; `/me` makes it plain that the path never names a user. |
| D8 | One Lambda per route, each with a one-route Powertools `Router`. | INFRASTRUCTURE.md §6.3 and §7 plan three functions with one grant each, which keeps least privilege per route. The Router gives event parsing and Web `Response` handling, as the plan asks. |
| D9 | The Router's `validation` option isn't used; handlers parse the body with `PreferencesBody.safeParse` and answer 400. | The built-in validation answers 422, while AP-10 and SOFTWARE_ARCHITECTURE.md §7 say 400 for invalid input. One status for every invalid request is simpler for the SPA. |
| D10 | Route handlers return Web `Response`s and catch every error themselves; identity comes from `reqCtx.event`. | The Router then never builds an error body or logs on its own, so every response and log line has our shape. `reqCtx.event` is the Lambda event in 2.x, and the deprecation only affects requests that don't come from a Lambda event. If a later major drops it, `auth.ts` moves to the request store. |
| D11 | `email_verified` counts as true when the claim is `true` or `"true"`. Only PUT checks it (403). | HTTP API passes JWT claims to Lambda as strings. PUT copies the email into preferences that the notifier sends to, so only a verified address may be saved; reading your own data needs no verified address. |
| D12 | `ValidationError` → 400, `NotFoundError` → 404, anything else → 500, in every handler. A 4xx is logged at warn with the error's name and message but not its details; a 500 at error with the stack. | SOFTWARE_ARCHITECTURE.md §7 maps errors this way. Details can echo body values (a court ID the user typed), so they go to the client but not the log. A corrupt stored item also gives 400; it can only come from a hand edit, and the warn line names the item key. |
| D13 | The contract checks shape and bounds only; values are checked by `Preferences.create`. Request bounds: court IDs ≤ 64 characters, ≤ 50 courts, ≤ 168 windows, numbers for window fields. | Each rule then has one message and one set of tests. The bounds only stop a huge body from costing parse time; 50 is five times `maxCourts`, and 168 non-overlapping windows is the most a week can hold. |
| D14 | `MAX_COURTS = 10`, `MAX_SUBSCRIPTION_ROWS = 50` in `backend/src/config/preferencePolicy.ts`. This answers DATA_MODEL.md §8 Q1. | `MAX_COURTS` is DATA_MODEL.md's suggested value. With 3 catalogue courts and no repeats allowed, it can't bite yet; the row cap can (3 courts × 17 hours = 51). The row cap was DATA_MODEL.md's 500 until the user lowered it to 50 after task 14 (2026-12-28): with open sign-up, a script alternating two maximal sets makes the sync remove and add every row on each save, about 1,000 rows at 500 and about 100 at 50. 50 still covers all three courts for 16 hours a week. See "Cost" for the remaining worst case. |
| D15 | `SubscriptionSync` and `SyncFailures` live in `NotificationEngine`. | INFRASTRUCTURE.md §4 lists subscription-sync among the engine's five functions, next to the stream-handler's mapping and failure queue. |
| D16 | The sync handler processes records one after another (`processInParallel: false`). | Two records for one user in one batch must apply in stream order; in parallel, the older image's `apply` could land last and leave old rows. The mapping's parallelization factor 1 already keeps shard order between batches. |
| D17 | Sync timeout 60 s (INFRASTRUCTURE.md §5 says 10 s for "others"). | A full replacement at the original row cap of 500 was 1,000 requests in 40 chunks; with `DynamoTable.batchWrite`'s worst-case backoff (1.55 s a chunk, DATA_MODEL.md AP-13) one record could need about 60 s. At the current cap of 50 (D14) it is about 100 requests in 4 chunks, so 60 s has room to spare; the timeout wasn't changed. Normal records take well under a second, and a timeout only fails the batch, which is bisected and retried. |
| D18 | The sync's CourtSubscription permissions are two hand-written statements: `BatchWriteItem` on the table ARN, `Query` on `<arn>/index/SubscriptionsByUser`. | `TableV2.grant` adds `<arn>/index/*` whenever the table has an index (Confirmed facts), which §7 rules out. This settles §12 item 12. |
| D19 | The sync's on-failure destination is `SqsDlq(SyncFailures)`, not `S3OnFailureDestination`. | The S3 class exists (§12 item 6 settled), but a bucket adds a resource, cdk-nag findings and a retention question for little: the sync reconciles, so the user's next save repairs anything a lost record left, and SQS's shard and sequence metadata lets the record be re-read for 24 hours. |
| D20 | The subscription-sync entry imports `decodePreferencesChange` directly, as stream-handler.ts imports `decodeSlotChange`; `entrypoint-layout.test.ts` allows both edges. | SOFTWARE_ARCHITECTURE.md §8 already allows entrypoints to import the stream decoders. Routing the decoder through composition would hide an adapter in a builder for no gain. |
| D21 | CORS: dev allows `http://localhost:5173`; prod has no CORS configuration until S09 adds the CloudFront URL. | There is no site in prod yet, and an empty allow-list in CloudFormation isn't useful. 5173 is Vite's default dev port (S10 uses Vite). |
| D22 | `apiName` is `<stack name>-Preferences`. | `HttpApi` would otherwise name both stages' APIs "Api" in the console. API names aren't unique identifiers, so this isn't a physical name in the sense of INFRASTRUCTURE.md §2. |
| D23 | Access-log fields as in Data Models, including `sub` and `sourceIp`, and no token, body or email. | Enough to trace a request and investigate abuse (the Q3 risk) for a month. `$context.requestId` is required by API Gateway. |
| D24 | No `CfnOutput`s are added for the pool, client or API IDs; the evidence reads them from `describe-stack-resources`. | Follows INFRASTRUCTURE.md §10's existing practice. The weak references still create the Stateful outputs the App stack reads. |
| D25 | You deploy both dev stacks in one `cdk deploy TennisDev-Stateful TennisDev-App` after `npm run build` and `npm run verify`. Any table change or replacement in the diff is a stop. | As in S04 and S05. The user pool is a new resource, so nothing existing is replaced. |
| D26 | New cdk-nag acknowledgements: `AwsSolutions-COG2` (optional TOTP is enough for this app) and `AwsSolutions-COG8` (Plus has no free tier) on `UserAuth/UserPool`; `AwsSolutions-SQS3` on `NotificationEngine/SyncFailures`; each new `TennisFunction`'s own IAM4 and IAM5. APIG1 and APIG4 comply; COG4 doesn't apply to HTTP APIs. | INFRASTRUCTURE.md §8's plan, checked against cdk-nag 3.1.0's rules (Confirmed facts). This settles §12 item 1. |
| D27 | Close-out edits: INFRASTRUCTURE.md §1 (throttle), §2 (StageConfig fields), §6.2 (as built, fixed-at-creation table, `name` optional, no refresh flow), §6.3 (as built, 2/10, CORS, access-log fields), §6.4 (sync column as built), §7 and §8 (new roles and acknowledgements), §10 (S07 deploy notes and the evidence commands), §11 (Cognito, HTTP API, worst case), §12 items 1, 6 and 12 settled and 11 handed to S10; SOFTWARE_ARCHITECTURE.md §5.1, §6.1, §6.3, §7; DATA_MODEL.md AP-09 to AP-13 as built, §8 Q1 answered, status line; README.md (routes, dev token, curl); SPEC_IMPLEMENTATION_PLAN.md S07 done with scope changes (D3, D4, D5, D17) and hand-offs to S06 (the notifier reads preferences only the API writes), S09 (add the CloudFront origin to `siteOrigins`) and S10 (ID token, `GetTokensFromRefreshToken`, contracts). | R17 and the project documentation rule. |
| D28 | No log line holds an email, a name, a token, a body or validation details. | R9.4. The ID token itself is personal data and a credential. |
| D29 | Notifications are returned as `{ sentAt, slots: [{ courtId, date, startTime }], slotCount, deliveryStatus }`, without `sesMessageId`. | Structured slots spare the SPA from parsing `court#date#time` strings; the SES ID is internal. |
| D30 | The bundle test invokes the get-preferences bundle with a claim-less event (401) and the sync bundle with one record that fails to decode but keeps its `SequenceNumber` (`FullBatchFailureError`). | Both paths run the real bundle, Router and decoder without any network call, so the permission-model sandbox stays as it is. A record that decodes would need DynamoDB, so the sync batch holds only the failing record, and Powertools 2.38 throws when every record fails instead of returning `batchItemFailures`. |

## Existing tests that change

R15.8 allows exactly these changes. Each task note names the ones it makes.

| File | Case or block | Change | Why |
|---|---|---|---|
| `scripts/test/workspace.test.ts` | `R2.6 api-contracts entry module`: `exports no values`, `contains only an empty export statement` | Replaced by S07 cases: the entry exports exactly the schema and route names, and imports only `zod` and its own files. `exists` stays. | The package gets its content (R10.1, R10.6) |
| `scripts/test/workspace.test.ts` | `R10.7 … backend declares exactly the D16 runtime dependencies` (the `BACKEND_RUNTIME_DEPENDENCIES` list) | The list gains `@aws-lambda-powertools/event-handler` and `@tennis/api-contracts` (pinned `0.0.0`, which passes the exact-pin check). Name unchanged. | R15.6 |
| `backend/test/unit/architecture/entrypoint-layout.test.ts` | `ENTRIES`; `entrypoints/engine holds exactly the three entries and their three factories`; R10.6 `the only entrypoints → adapters import is stream-handler.ts → adapters/dynamodb/streams/decodeSlotChange` | `ENTRIES` gains the four entries, and an entry's single `builder` becomes a list (subscription-sync has a builder and a decoder); the engine-folder case expects four entries and four factories and its name says four; a new S07 case checks `entrypoints/api` holds the three entries, three factories and `mappers.ts`; the R10.6 case expects both decoder edges and its name names both | R14.2, R14.3, D20 |
| `infrastructure/test/NotificationEngine.test.ts` | `FUNCTIONS`; `creates exactly three functions`; `creates exactly four queues` and `QUEUE_IDS`; `creates exactly two mappings and none for the Orchestrator`; the block `S05 R10.5 no new function, queue, table, event source mapping or role` (its counts); the R13.2 acknowledgement list and its `sqs3` count; `CONFIG` and every `new NotificationEngine(…)` | `FUNCTIONS` gains `SubscriptionSync` (60 s, `SubscriptionSyncEnv`, its statements); the counts become 4 functions, 5 queues, 3 mappings, and the names state them; the S05 block's counts become the S07 values and its name says what S07 adds; the acknowledgement list gains the sync function's two and `SyncFailures`' SQS3 (`sqs3` 3); `CONFIG` gains the two fields; constructions gain the two tables | R12, R13.4 |
| `infrastructure/test/NotificationEngine.test.ts` | `R13.2 %s acknowledges exactly the TennisFunction findings plus D23's, once each` (prod and dev) | The acknowledgements it compares are filtered to paths under the engine (`<AppStack>/NotificationEngine/`); name and expected list unchanged (task 12.2, approved by the user) | The case listed every acknowledgement in AppStack, so PreferencesApi's TennisFunction IAM4 and IAM5 acknowledgements (D26) broke it |
| `infrastructure/test/app.test.ts` | the per-stack resource-type lists; the custom stage list in its `StageConfig` literals | The Stateful list gains `AWS::Cognito::UserPool` and `AWS::Cognito::UserPoolClient`; the App list gains the S07 types and counts (captured at the first synthesis and recorded in the task); the literals gain the two fields | R1.16, R4.9, type change |
| `infrastructure/test/bundles.test.ts` | `FUNCTION_IDS`, `CONFIG`, the stack it builds | Gains `SubscriptionSync` and the three API functions; builds `PreferencesApi` next to the engine; two S07 invoke cases (D30) | R14.4 |
| `infrastructure/test/DataTables.test.ts` | its `StageConfig` literals | Gain `siteOrigins` and `adminPasswordAuth` (mechanical; no case changes) | type change |
| `infrastructure/test/__snapshots__/snapshot.test.ts.snap` | the four stage stacks | Regenerated; Stateful entries gain only the UserAuth resources, metadata and outputs (R15.2); App entries only the R15.9 items | R15.2, R15.9 |

If a task finds another existing case that has to change, it stops and asks before editing it, and the table and
R15.8 are updated with the answer, as S05 did for `QueueCourtChecks.test.ts`.

## Existing files that change

| File | Change | Behaviour |
|---|---|---|
| `backend/package.json`, `packages/api-contracts/package.json`, `package-lock.json` | The three dependencies (R15.6) | None |
| `packages/api-contracts/src/index.ts` | Re-exports the new schema modules | New package content |
| `backend/src/config/env.ts` | Three env schemas | None for existing functions; the orchestrator and worker bundles change hash |
| `backend/src/application/use-cases/{GetPreferences,SavePreferences,ListNotifications}.ts` | Route names in doc comments (D7) | None |
| `infrastructure/lib/config.ts` | Two `StageConfig` fields and their values | New settings |
| `infrastructure/lib/app.ts` | Passes `stateful.auth` to `AppStack` | Wiring |
| `infrastructure/lib/stacks/StatefulStack.ts` | Creates `UserAuth`, exposes `auth` | New resources |
| `infrastructure/lib/stacks/AppStack.ts` | Creates `PreferencesApi`, passes the new tables to the engine | New resources |
| `infrastructure/lib/constructs/NotificationEngine.ts` | Two props, `SyncFailures`, `SubscriptionSync`, its statements and mapping | New resources only |
| The tests in "Existing tests that change" | As listed | None |
| Docs in D27 | Close-out | None |

## Cost

Estimates for 10 users. Prices are us-east-1 list prices; eu-west-2 prices weren't checked separately, as in
INFRASTRUCTURE.md §11.

| Item | Normal month | Basis |
|---|---|---|
| Cognito Essentials | $0 | At most about 20 MAUs across both pools, against 10,000 free; $0.015 per MAU above that |
| Cognito emails | $0 | Default sender, at most 50 a day for the account |
| HTTP API | ~$0.003 | About 3,000 requests at $1 per million; the 12-month free tier applies only to new accounts |
| Lambda (3 API functions + sync) | $0 | About 3,150 invocations, inside the free tier the worker shares |
| DynamoDB | < $0.01 | A few hundred reads and writes; a full replacement at the row cap of 50 is about 100 write units (table + GSI) |
| Streams read by Lambda | $0 | Free |
| CloudWatch Logs | < $0.01 | About 3,000 access-log lines a month |
| X-Ray | $0 | About 3,000 traces against 100,000 free |
| `SyncFailures` | $0 | No consumer, so no idle polling |
| **Total** | **about $0.01 a month** | |

**£5 flag: the worst case exceeds £5.** Self sign-up is open, so anyone can get an ID token. At the D3 throttle of 2
requests a second sustained for a month (about 5.2 million requests): HTTP API ~$5.2, Lambda requests ~$1.0, DynamoDB
reads ~$0.7, access logs ~$1.5 and X-Ray ~$13 (Lambda's default sampling records about 1.05 requests a second at this
rate), so about **$21 a month**. The documented 10/20 would have allowed about $60. No throttle keeps the worst case
under £5 while active tracing is on. The backstops are S08's $6 budget alerts and the access logs' `sub` and
`sourceIp`, which identify the account to disable. Whether API Gateway bills requests that its authorizer rejects or
that the throttle refuses wasn't checked; the figures assume it does.

**Sync writes (added 2026-12-28, after task 14).** The figures above leave out the subscription sync's writes. A
script alternating its PUT between two maximal preference sets makes the sync remove and add every row on each save.
With `MAX_SUBSCRIPTION_ROWS` at 50 (D14) that is about 100 rows a save, a tenth of the 1,000 rows at the earlier 500.
The worst case is still bounded only by the PUT stage throttle (2 rps, burst 10, D3), so it stays above £5, at about a
tenth of task 13.2's estimate at 500. There is no per-user save limit. The user accepted this risk for S07, with S08's
budget alert as the backstop.

## Risks

- **Abuse cost** (Cost above). Watch the access-log volume once S08's budget exists; if it happens, disable the
  account (`admin-disable-user`) and consider lowering the throttle further.
- **Cognito's 50 emails a day.** A burst of fake sign-ups could use up the day's verification emails, so a real user
  couldn't confirm until the next day. Moving to `UserPoolEmail.withSES` fixes it (out of scope).
- **Long names.** Cognito allows a 2,048-character `name`; the domain allows 256. A user with a longer name gets a
  400 on every PUT, with a detail naming `name`, until they shorten it in their account.
- **Corrupt stored items** give 400 rather than 500 (D12).
- **Two saves within a second.** The GSI read in AP-12 may miss rows the previous sync just wrote; DATA_MODEL.md
  AP-12 accepts this, the notifier re-checks preferences, and the next save repairs it.
- **A user's last record fails for good.** Their rows stay stale until their next save. `SyncFailures` holds the
  shard and sequence range; S08's DLQ alarm will report it.
- **Refresh-token rotation and Amplify JS** (D5): S10 checks; rotation can be turned off without a new client.
- **`reqCtx.event` deprecation** (D10).
- **Weak references.** If the pool or a table were ever replaced, the App stack would keep the old IDs until it is
  redeployed (INFRASTRUCTURE.md §2). Nothing in S07 replaces either.

## Requirements issues found while designing

- **RI1 (applied).** R2.2 first asked for `ALLOW_REFRESH_TOKEN_AUTH`, which Cognito doesn't allow on a client with
  refresh-token rotation (R2.7), and which CDK drops when rotation is set. R2.2 now leaves it out and says why (D5).

## Open questions

None. Q1–Q4 were answered at gate 1 (D1–D4).
