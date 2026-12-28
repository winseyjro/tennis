# Implementation Plan: 07-auth-and-preferences-api

## Overview

S07 is built in TypeScript (strict), from the inside out. The dependencies and the `api-contracts` schemas come
first (task 1), then the backend config (task 2), the shared API code (`auth.ts`, `httpErrors.ts`, mappers, task 3),
the three API handler factories (tasks 4–6), the subscription-sync handler factory (task 7), and the composition
builders and entry files that wire them (task 8). DynamoDB Local integration tests (task 9) and a backend checkpoint
(task 10) follow. The infrastructure comes after: the user pool and stage config (task 11), the HTTP API (task 12),
and the sync function, its mapping and the bundle checks (task 13), then a full checkpoint (task 14), the dev deploy
and its evidence (task 15, USER-RUN), and the documentation close-out with the final verify (task 16).

Conventions:

- **Test first.** Each implementation sub-task is preceded by a sub-task that writes or updates the failing tests
  for it. The normal task agent does both (S00's `test-author` agent is still deferred). An implementation sub-task
  edits no test, except where its own text says so (for example to fill in a logical ID captured at the first
  synthesis).
- **Test names.** New files use S07 requirement numbers, for example
  `describe("R5.2 an access token gets 401", ...)`. New blocks in existing files are prefixed `S07`, for example
  `describe("S07 R12.2 subscription-sync event source mapping", ...)`. Existing S01–S05 cases change only as the
  design's "Existing tests that change" table lists, and each sub-task that makes such a change says which.
- **Unlisted test changes stop the task.** If an existing case outside that table has to change, stop and ask before
  editing it; the table and R15.8 are then updated with the answer (as S05 did for `QueueCourtChecks.test.ts`).
  Mechanical changes R15.8 allows (imports, setup helpers, construct props, `StageConfig` literals) need no question,
  but are listed in the sub-task's notes.
- **Running one test file.** Use `npx jest --selectProjects unit -- <path>` (or `--runTestsByPath <path>`).
  `npx jest --selectProjects unit <path>` runs the whole unit project, because `--selectProjects` reads the path as
  another project name (S05 finding). For integration files: `npx jest --selectProjects integration -- <path>`
  (needs Docker). For infrastructure files: `npm test -w infrastructure -- --runTestsByPath test/<File>.test.ts`.
  Never run Jest in watch mode.
- **No prettier.** Prettier isn't a dependency, and `npx prettier` hangs. Formatting is checked by `npm run lint`.
- **Property tests** use fast-check 5.0.1 with `import * as fc from "fast-check"`, `numRuns: 100`, one test per
  property, and a comment tag `Feature: 07-auth-and-preferences-api, Property N: <title>`. `fc.record` builds
  null-prototype objects, so expected values are written as plain literals. Oracles are plain conditions and loops
  over the generated data. Every property sub-task is required, as in S04 and S05.
- **Snapshots.** Four sub-tasks change what the App or Stateful templates hold: 2.2 (edits `config/env.ts`, which the
  orchestrator and worker bundles import, so only their `S3Key` lines change), 11.2, 12.2 and 13.2. Each regenerates
  the snapshots with `npm test -w infrastructure -- -u` and records what changed. They sit in different dependency
  waves, so the snapshot file is never written by two tasks at once.
- **USER-RUN** steps need the `tennis` aws-vault profile. The user runs them and pastes the output; the agent
  prepares each command with its placeholders filled in and checks the evidence. The agent never runs `aws-vault`
  or any AWS command, never deploys `TennisProd-*`, `TennisAccount` or the legacy stack, and runs `npm run build` and
  `npm run verify` immediately before the deploy. Each evidence sub-task in task 15 records its own result, so any of
  15.4–15.9 can be deferred without blocking the others. Tokens and the test password stay in the user's shell and
  are never pasted or recorded.
- **Never stage or commit.** Changes are left uncommitted for the user to review. In particular, never stage
  `better-d7.json`, any `tasks.meta.json` or `.kiro/specs/00-dev-workflow/`, which were untracked before S07 began.

## Tasks

- [x] 1. Add the dependencies and the API contracts
  - [x] 1.1 Write failing tests for the contracts package and the dependency lists
    - New `packages/api-contracts/test/contracts.test.ts` (unit project), per the design's Testing Strategy: the entry exports exactly `ROUTES`, `DayTimeWindowBody`, `PreferencesBody`, `DayTimeWindowView`, `PreferencesResponse`, `NotificationSlot`, `NotificationView`, `NotificationsResponse`, `NotificationsQuery` and `ErrorResponse` (R10.1); `ROUTES` is `{ preferences: "/me/preferences", notifications: "/me/notifications" }`; each strict schema rejects an unknown key; each bound in the design's `packages/api-contracts` sketch accepted at its limit and rejected one past it (R10.2); `ErrorResponse` with and without `details`; the DATA_MODEL.md §3.1 example as a `PreferencesResponse`; the package's `dependencies` are exactly `{ "zod": "4.6.7" }`, and no file under `packages/api-contracts/src/` imports a `node:` module or anything but `zod` and its own files (R10.6)
    - `scripts/test/workspace.test.ts` (design table rows 1 and 2): in the block `R2.6 api-contracts entry module`, replace the cases `exports no values` and `contains only an empty export statement` with S07 cases checking the export names above and the import rule (keep `exists`); `BACKEND_RUNTIME_DEPENDENCIES` gains `@aws-lambda-powertools/event-handler` and `@tennis/api-contracts`
    - Run `npx jest --selectProjects unit -- packages/api-contracts/test scripts/test/workspace.test.ts`: only these cases fail (the contracts file with "Cannot find module" or missing exports)
    - _Requirements: 10.1, 10.2, 10.6, 15.6_
  - [x] 1.2 Install the dependencies and write the schemas
    - `npm install zod@4.6.7 --save-exact -w packages/api-contracts` and `npm install @aws-lambda-powertools/event-handler@2.38.0 --save-exact -w backend`; add `"@tennis/api-contracts": "0.0.0"` to `backend/package.json` `dependencies` by hand (npm would write `^0.0.0`, which fails the exact-pin check), then `npm install`
    - Check `git diff package-lock.json`: it adds `@aws-lambda-powertools/event-handler`, its dependencies (`@aws/lambda-invoke-store`), the required peer `@standard-schema/spec`, the `node_modules/@tennis/api-contracts` link for the backend, and nothing else; record the added package names here
      - **Recorded (1.2):** `git diff package-lock.json` adds one new package entry, `node_modules/@aws-lambda-powertools/event-handler` 2.38.0 (dependencies `@aws-lambda-powertools/commons` 2.38.0 and `@aws/lambda-invoke-store` 0.3.0; peer `@standard-schema/spec` ^1.1.0, optional peers idempotency, metrics and tracer). The `backend` entry gains `@aws-lambda-powertools/event-handler` 2.38.0 and `@tennis/api-contracts` 0.0.0, and the `packages/api-contracts` entry gains `dependencies: { zod: 4.6.7 }`. Nothing else changes. `@aws-lambda-powertools/commons` 2.38.0, `@aws/lambda-invoke-store` 0.3.0, `@standard-schema/spec` 1.1.0 (a peer of Batch), `zod` 4.6.7 and the `node_modules/@tennis/api-contracts` workspace link were already in the lockfile on `main`, so npm reused them and added no new entries for them (`npm ls`: `@standard-schema/spec` deduped, `zod` deduped, the backend's `@tennis/api-contracts` deduped to `./packages/api-contracts`).
    - Write `packages/api-contracts/src/routes.ts`, `preferences.ts`, `notifications.ts`, `errors.ts` and the re-exporting `index.ts` per the design (shape and bounds only, D13); keep `tsconfig.json`'s `types` as they are (no Node types)
    - No test edited. Run `npm run build`, `npm run lint`, `npx jest --selectProjects unit -- packages/api-contracts/test scripts/test/workspace.test.ts`, then `npm run test:unit`
    - _Requirements: 10.1, 10.2, 10.6, 15.6_

- [x] 2. Add the backend config for the new functions
  - [x] 2.1 Write failing tests for the env schemas and the preference policy
    - `backend/test/unit/config/env.test.ts`, new `S07` block: `PreferencesApiEnv` reads only `USER_PREFERENCES_TABLE`, `NotificationsApiEnv` only `NOTIFICATION_HISTORY_TABLE`, `SubscriptionSyncEnv` only `COURT_SUBSCRIPTION_TABLE`; each rejects a missing or empty value through `loadEnv` with the variable's name and no value in the message
    - New `backend/test/unit/config/preferencePolicy.test.ts`: `MAX_COURTS` is 10, `MAX_SUBSCRIPTION_ROWS` is 50 (500 until the change recorded under 2.2), and they are the module's only exports (R7.5)
    - Run `npx jest --selectProjects unit -- backend/test/unit/config`: only the new cases fail
    - _Requirements: 7.5, 12.1, 14.1_
  - [x] 2.2 Add the three env schemas to `config/env.ts` and create `config/preferencePolicy.ts`
    - Per the design's composition table and D14; nothing in `backend/src` imports `preferencePolicy.ts` until task 8
    - Regenerate the snapshots; the App entries may differ from `main` only in the orchestrator's and worker's `S3Key` lines, and the Stateful entries not at all. Record the diff summary here
      - **Recorded (2.2):** `npm test -w infrastructure -- -u` updated 2 of 5 snapshots. `git diff --stat main -- infrastructure/test/__snapshots__/` is 4 insertions and 4 deletions, all `S3Key` lines: in both `TennisDev-App` and `TennisProd-App`, `NotificationEngineOrchestratorFunction83206A75` goes from `877c6fcf…01eb.zip` to `ba8f35b2…05d0.zip` and `NotificationEngineWorkerFunction868CD230` from `c22148c7…697b.zip` to `6737deae…2e93.zip`. The stream handler's `S3Key` and both Stateful entries are unchanged.
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 7.5, 12.1, 14.1, 15.9_
    - **Changed (post-14, 2026-12-28), user decision:** `MAX_SUBSCRIPTION_ROWS` lowered from 500 to 50; `MAX_COURTS`
      stays 10. Reason: with open sign-up, a script alternating its PUT between two maximal preference sets makes the
      sync remove and add every row on each save, about 1,000 rows at 500 and about 100 at 50. The user accepts the
      remaining worst case (about a tenth of 13.2's estimate, still above £5, bounded only by the 2/10 stage throttle),
      with no per-user save limit for now and S08's budget alert as the backstop (design D14 and "Cost").
      - Files: `backend/src/config/preferencePolicy.ts` (the value and its comments); requirements.md R7.5; design.md
        (the sequence diagram's policy, the composition paragraph, Testing Strategy's config line, D14, D17's sizing
        sentence, the Cost table's DynamoDB row and a new "Sync writes" paragraph); this file (2.1, 8.1 and 16.3 text).
        The records of 10, 13.2 and 14 are left as they were written.
      - Tests changed with the user's approval: `backend/test/unit/config/preferencePolicy.test.ts` expects 50 (case
        renamed `MAX_SUBSCRIPTION_ROWS is 50`, comment updated); `backend/test/unit/composition/savePreferences.test.ts`
        block name says `maxSubscriptionRows 50`, and the row-cap case now sends the three catalogue courts for one
        window, day 1 06:00–23:00 (3 × 17 = 51 rows), and expects exactly
        `["courts × hours gives 51 subscription rows, more than the cap of 50"]` (the format from
        `Preferences.ts` line 126). No other test under `backend/test`, `infrastructure/test` or `scripts/test` pins
        this cap: the other `maxSubscriptionRows` values are each test's own policy (20, 5, 1, 1,000 and
        `GENEROUS_POLICY`'s 504), and `preferencesApi.test.ts` imports the constant and sends a 16-row body.
      - Snapshots: `npm test -w infrastructure -- -u` updated 2 of 5 (`TennisDev-App`, `TennisProd-App`). Against the
        snapshot before this change the diff is 2 insertions and 2 deletions, both the `S3Key` of
        `PreferencesApiPutPreferencesFunctionC23D04E1` (`6f184f2c…8931.zip` → `2e47923e…7c26.zip`, the same in both
        stages). No other function's `S3Key` changed, because only `composition/savePreferences.ts` imports
        `config/preferencePolicy`. Against `main`, the deletions are still only 2.2's four `S3Key` lines.
      - Checks: `npx jest --selectProjects unit --` on the two test files: 2 suites, 8 tests passed. `npm run build`
        and `npm run lint` pass. `npm run verify`: "All 8 steps passed." (typecheck 6.6 s, lint 10.8 s, layer-rules
        0.9 s with "no dependency violations found (108 modules, 377 dependencies cruised)", unit 8.5 s, integration
        9.6 s, infrastructure-tests 28.8 s, synth 7.7 s, audit 1.3 s). Unit: 125 suites, 2,115 tests. Integration: 8
        suites, 120 tests. Infrastructure: 12 suites, 1,225 tests, 5 snapshots passed, none written. Coverage
        `All files`: 100 % statements, 99.55 % branches, 100 % functions, 100 % lines. Audit: 18 moderate, none high.

- [x] 3. Write the shared API code: identity, HTTP errors and mappers
  - [x] 3.1 Write failing tests for `auth.ts` and `httpErrors.ts`, and the HTTP event fixtures
    - New fixtures `backend/test/fixtures/events/http-get-preferences.json`, `http-put-preferences.json` (body = the design's Data Models example) and `http-list-notifications.json`: HTTP API payload 2.0 events with `requestContext.authorizer.jwt.claims` of a Cognito ID token, every claim a string (`token_use` `"id"`, `email_verified` `"true"`, `sub` `8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23`, `email` `alice@example.com`, `name` `Alice`), `routeKey`, `rawPath` and `requestContext.http`
    - New helper `backend/test/unit/entrypoints/api/httpEvents.ts`: loads a fixture and returns a copy with chosen claims, body, headers or query parameters, for tasks 4–6
    - New `backend/test/unit/entrypoints/shared/auth.test.ts`: the fixture claims give the identity; an access token (`token_use` `"access"`), each missing claim, no `authorizer`, an uppercase `sub`, an empty `email` each give `ok: false` with a fixed reason; `email_verified` `"true"` and `true` give `emailVerified` true, `"false"` and absent false; a non-string `name` gives `name` undefined (R5.2, R5.3, R5.5, D11)
    - New `backend/test/unit/entrypoints/shared/httpErrors.test.ts`: `ValidationError` with and without details → 400; `NotFoundError` → 404; a plain `Error` and a thrown string → 500 with exactly `{ "message": "Internal server error" }`; every response has `content-type: application/json` and a body that passes `ErrorResponse` (R9.1, R9.2)
    - Run `npx jest --selectProjects unit -- backend/test/unit/entrypoints/shared`: only these cases fail
    - _Requirements: 5.2, 5.3, 5.5, 9.1, 9.2_
  - [x] 3.2 Implement `entrypoints/shared/auth.ts` and `entrypoints/shared/httpErrors.ts`
    - Per the design's sketches: `identityFrom(event)` checks in the order given and returns fixed reasons with no claim value; `toErrorResponse` maps `ValidationError` → 400, `NotFoundError` → 404, anything else → 500
    - No test edited. Run `npm run build`, `npm run lint`, `npx jest --selectProjects unit -- backend/test/unit/entrypoints/shared`
    - _Requirements: 5.2, 5.3, 5.5, 5.6, 9.1, 9.2_
  - [x] 3.3 Write the property test for the identity check
    - **Property 1: The identity check accepts exactly ID tokens with a valid subject and email**, in `backend/test/unit/entrypoints/shared/auth.property.test.ts`
    - **Validates: Requirements 5.2, 5.3, 5.6**
  - [x] 3.4 Write failing tests for the mappers
    - New `backend/test/unit/entrypoints/api/mappers.test.ts`: `toPreferencesInput` takes `userId`, `email` and `name` from the identity and the rest from the body, renaming `dayTimeWindows` to `windows` (R5.5); `toPreferencesResponse` of the DATA_MODEL.md §3.1 example and of preferences with no `name` (key omitted); `toNotificationsResponse` of a page with a null and a non-null cursor, slots as `{ courtId, date, startTime }`, and no `sesMessageId` at any level (R8.5, R8.6); `bodyIssues` writes `<path>: <message>`
    - Run `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/mappers.test.ts`: fails with "Cannot find module"
    - _Requirements: 5.5, 8.5, 8.6, 10.3_
  - [x] 3.5 Implement `entrypoints/api/mappers.ts`
    - Per the design's sketch; response bodies are built as plain objects that pass the Api_Contracts schemas
    - No test edited. Run `npm run build`, `npm run lint`, `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/mappers.test.ts`
    - _Requirements: 5.5, 8.5, 8.6, 10.3, 10.4, 10.5_
    - Notes (3.5): `bodyIssues` splits Zod's single `unrecognized_keys` issue into one `<path>.<key>: unknown field` detail per key (R7.3 asks for one detail per failing field), for example `email: unknown field` and `dayTimeWindows.0.x: unknown field`. Any other issue with an empty path is written as `body: <message>`, for example `body: Invalid input: expected object, received array`. This follows `itemErrors.ts`, which names the root `item`, and nothing is imported from adapters. Test change approved by the user: the 3.4 helpers `identity` and `examplePreferences` in `mappers.test.ts` used default parameters, and JavaScript also applies a default to an explicit `undefined`, so the two "no name" cases could never pass. Each now takes `...args: [name?: string]` and uses the default only when no argument is passed. No assertion changed.
  - [x] 3.6 Write the property test for the preferences round trip
    - **Property 6: A preferences response round-trips through a request body**, in `backend/test/unit/entrypoints/api/mappers.property.test.ts`, generating with `preferencesArb` and `GENEROUS_POLICY`; the arbitrary is filtered to preferences whose courts are all in the catalogue, because `preferencesArb` can restore an off-catalogue court (`closed-court`), which `Preferences.create` rejects by design (S03 D6)
    - **Validates: Requirements 10.4**
  - [x] 3.7 Write the property test for the notifications round trip
    - **Property 7: A notifications response round-trips to the stored slots**, in the same file as 3.6
    - **Validates: Requirements 8.5, 8.6, 10.5**

- [x] 4. Build the get-preferences handler (AP-09)
  - [x] 4.1 Write failing tests for `createGetPreferencesHandler`
    - New `backend/test/unit/entrypoints/api/createGetPreferencesHandler.test.ts`, with a real `GetPreferences` on `InMemoryPreferencesRepository` and `RecordingLogSink`: 200 with the stored body (R6.1); 200 for paused preferences (R6.2); 404 with an Error_Response when nothing is stored (R6.3); an access token → 401, no repository read, `request rejected` at warn (R5.2); no claims → 401 (R5.3); a use case that throws `Error` → 500 and `request failed` with the route key (R9.1); every response has `content-type: application/json` (R9.2); `addContext` is called before the read (R9.5)
    - Run `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/createGetPreferencesHandler.test.ts`: fails with "Cannot find module"
    - _Requirements: 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 9.1, 9.2, 9.5_
  - [x] 4.2 Implement `entrypoints/api/createGetPreferencesHandler.ts`
    - Per the design's "API handler factories": one `Router` with one route (`ROUTES.preferences`, GET), a `notFound` handler, Web `Response`s only, every error caught in the route handler (D10); no `validation` option (D9); the factory imports nothing `entrypoint-layout.test.ts` forbids
    - No test edited. Run `npm run build`, `npm run lint`, `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/createGetPreferencesHandler.test.ts`
    - _Requirements: 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 9.1, 9.2, 9.4, 9.5, 14.2_
  - [x] 4.3 Write the property test for GET isolation
    - **Property 2: GET returns the caller's own preferences and nothing else**, in `backend/test/unit/entrypoints/api/createGetPreferencesHandler.property.test.ts`
    - **Validates: Requirements 5.1, 6.1, 6.2, 6.3, 6.4, 9.2, 10.3**

- [x] 5. Build the put-preferences handler (AP-10)
  - [x] 5.1 Write failing tests for `createPutPreferencesHandler`
    - New `backend/test/unit/entrypoints/api/createPutPreferencesHandler.test.ts`, with a real `SavePreferences` on `InMemoryPreferencesRepository`, a `FixedClock`, a small test policy and `RecordingLogSink`: the fixture body → 200 with the saved body and `preferences saved` holding only `userId`, `courts` and `windows` counts and `active` (R7.1, R9.3); the saved email and name come from the claims, and no `name` claim saves no name (R5.5); `email_verified` `"false"` → 403, nothing saved (R5.4); an empty body, `"not json"` and `[]` → 400, nothing saved (R7.2); a body with an extra `email` key or a string `day` → 400 with one detail per failing field (R7.3, R5.5); an unknown court and an over-cap body → 400 with the domain's details (R7.4); an access token → 401 (R5.2); a repository that throws → 500 and `request failed` (R9.1); no log line holds the email, name or body (R9.4)
    - Run `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/createPutPreferencesHandler.test.ts`: fails with "Cannot find module"
    - _Requirements: 5.2, 5.4, 5.5, 7.1, 7.2, 7.3, 7.4, 9.1, 9.2, 9.3, 9.4_
  - [x] 5.2 Implement `entrypoints/api/createPutPreferencesHandler.ts`
    - Per the design: identity, then the `email_verified` check, then `JSON.parse` and `PreferencesBody.safeParse`, then `SavePreferences.execute(toPreferencesInput(...))`; 4xx logged as `request rejected` without details (D12)
    - No test edited. Run `npm run build`, `npm run lint`, `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/createPutPreferencesHandler.test.ts`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 7.1, 7.2, 7.3, 7.4, 9.1, 9.2, 9.3, 9.4, 9.5, 10.3, 14.2_
  - [x] 5.3 Write the model-based property test for PUT
    - **Property 3: PUT saves exactly what the domain accepts and nothing else**, in `backend/test/unit/entrypoints/api/createPutPreferencesHandler.property.test.ts`, with a policy small enough (for example 3 courts, 20 rows) that the cap branch is generated
    - **Validates: Requirements 5.4, 5.5, 7.1, 7.2, 7.3, 7.4, 7.7, 9.2, 9.4, 10.3**
  - [x] 5.4 Write the property test for a repeated save
    - **Property 4: Saving the same body twice changes nothing but the time**, in the same file as 5.3
    - **Validates: Requirements 7.6**

- [x] 6. Build the list-notifications handler (AP-11)
  - [x] 6.1 Write failing tests for `createListNotificationsHandler`
    - New `backend/test/unit/entrypoints/api/createListNotificationsHandler.test.ts`, with a real `ListNotifications` on `InMemoryNotificationRepository` and `RecordingLogSink`: no cursor → the first page, newest first, at most 20 (R8.1); a recording use case receives the `cursor` value unchanged (R8.2); `cursor=` and a 513-character cursor → 400 with no use-case call, a 512-character cursor reaches the use case (R8.3); a malformed cursor and another user's cursor → 400 with no items (R8.4); an empty history → `{ "items": [], "nextCursor": null }`; an access token → 401 (R5.2); every 200 body passes `NotificationsResponse` (R10.3)
    - Run `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/createListNotificationsHandler.test.ts`: fails with "Cannot find module"
    - _Requirements: 5.2, 8.1, 8.2, 8.3, 8.4, 8.5, 9.2, 10.3_
  - [x] 6.2 Implement `entrypoints/api/createListNotificationsHandler.ts`
    - Per the design: identity, then `NotificationsQuery.safeParse` of the query parameters, then `ListNotifications.execute(userId, cursor)`
    - No test edited. Run `npm run build`, `npm run lint`, `npx jest --selectProjects unit -- backend/test/unit/entrypoints/api/createListNotificationsHandler.test.ts`
    - _Requirements: 5.1, 5.2, 5.3, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.1, 9.2, 9.5, 10.3, 14.2_
  - [x] 6.3 Write the property test for the list
    - **Property 5: The list returns the caller's own pages, and a foreign or broken cursor is refused**, in `backend/test/unit/entrypoints/api/createListNotificationsHandler.property.test.ts`
    - **Validates: Requirements 5.1, 8.1, 8.4, 8.5, 8.7, 9.2, 10.3**

- [x] 7. Build the subscription-sync handler (AP-12, AP-13)
  - [x] 7.1 Write failing tests for `createSubscriptionSyncHandler`
    - New `backend/test/unit/entrypoints/engine/createSubscriptionSyncHandler.test.ts`, with the real `decodePreferencesChange`, a real `SyncSubscriptions` on `InMemorySubscriptionRepository` and `RecordingLogSink`: `preferences-insert.json` adds the image's keys (R11.1); `preferences-modify.json` replaces them; a MODIFY to `active: false` removes every row (R11.2); `preferences-remove.json` removes every row (R11.3); rows that already match give no `apply` call (R11.4); a three-record batch whose second record fails to decode but keeps its `SequenceNumber` (a `dynamodb` section with no keys or images) reports only that `SequenceNumber`, logs `subscription sync failed` with `eventID`, `sequenceNumber` and the error, and still syncs the third (R11.6); a second record with no `dynamodb` section at all is reported as `{ itemIdentifier: "" }` (Powertools 2.38 reads `dynamodb?.SequenceNumber ?? ''`), which Lambda treats as a failure of the whole batch, and the third is still synced in that invocation; a held `keysFor` on the first record keeps the second from starting (R11.5); `subscriptions synced` carries `userId`, `eventName`, `added`, `removed` and no email or name (R11.7, R9.4); `addContext` first
    - Run `npx jest --selectProjects unit -- backend/test/unit/entrypoints/engine/createSubscriptionSyncHandler.test.ts`: fails with "Cannot find module"
    - _Requirements: 9.4, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7_
  - [x] 7.2 Implement `entrypoints/engine/createSubscriptionSyncHandler.ts`
    - Per the design: structural `decode` dependency, a new `BatchProcessor(EventType.DynamoDBStreams)` per invocation, `processInParallel: false` (D16)
    - No test edited. Run `npm run build`, `npm run lint`, `npx jest --selectProjects unit -- backend/test/unit/entrypoints/engine/createSubscriptionSyncHandler.test.ts`
    - _Requirements: 9.4, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 14.2_
  - [x] 7.3 Write the model-based property test for the sync
    - **Property 8: After a batch, each user's rows match their last processed record**, in `backend/test/unit/entrypoints/engine/createSubscriptionSyncHandler.property.test.ts`; failing `apply` calls are injected by subclassing the fake, as S03 does
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.6, 11.8, 9.4**
  - [x] 7.4 Write the property test for a repeated batch
    - **Property 9: Processing a batch again changes nothing**, in the same file as 7.3
    - **Validates: Requirements 11.4, 11.9**

- [x] 8. Wire the composition builders and entry files
  - [x] 8.1 Write failing tests for the builders and the entry-file layout
    - New `backend/test/unit/composition/getPreferences.test.ts`, `savePreferences.test.ts`, `listNotifications.test.ts` and `syncSubscriptions.test.ts`, as `checkCourtAvailability.test.ts` does: each builder, given an explicit env, returns its use case without any AWS call; without an env and with the variable unset it throws naming the variable; the use case `buildSavePreferences` returns rejects 11 courts with the detail `courts: 11 given, at most 10 allowed`, and all three catalogue courts for 17 hours with the row-cap detail naming 51 and 50 (all 168 hours, 504 and 500 until the change recorded under 2.2), both before any DynamoDB request (R7.5)
    - `backend/test/unit/architecture/entrypoint-layout.test.ts` (design table row 3): `ENTRIES` gains `api/get-preferences.ts`, `api/put-preferences.ts`, `api/list-notifications.ts` and `engine/subscription-sync.ts` with their factories and builders (the `builder` field becomes a list; subscription-sync lists `composition/syncSubscriptions` and `adapters/dynamodb/streams/decodePreferencesChange`); the case `entrypoints/engine holds exactly the three entries and their three factories` expects four of each and its name says four; new S07 case: `entrypoints/api` holds exactly the three entries, the three factories and `mappers.ts`; the R10.6 case expects the two decoder edges (stream-handler and subscription-sync) and its name names both
    - Run `npx jest --selectProjects unit -- backend/test/unit/composition backend/test/unit/architecture/entrypoint-layout.test.ts`: only the new and changed cases fail
    - _Requirements: 7.5, 14.2, 14.3_
  - [x] 8.2 Implement the builders, the entry files and the doc comments
    - `backend/src/composition/getPreferences.ts`, `savePreferences.ts`, `listNotifications.ts`, `syncSubscriptions.ts` per the design's composition table (shared `documentClient()`, `systemClock`, the policy built next to the catalogue, D14)
    - Entry files `backend/src/entrypoints/api/get-preferences.ts`, `put-preferences.ts`, `list-notifications.ts` and `backend/src/entrypoints/engine/subscription-sync.ts`, each only imports and `export const handler = <factory>(…)` (D20)
    - In `GetPreferences.ts`, `SavePreferences.ts` and `ListNotifications.ts`, change only the doc comments' route names to `GET /me/preferences`, `PUT /me/preferences` and `GET /me/notifications` (D7, R15.4)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit` and `npm run verify` (its `layer-rules` step checks the new imports)
    - _Requirements: 3.2, 7.5, 14.2, 14.3, 15.4_

- [x] 9. Test the handlers against DynamoDB Local
  - [x] 9.1 Write `backend/test/integration/preferencesApi.test.ts`
    - Per the design's integration tests: the put and get handlers built on `DynamoPreferencesRepository` over the UserPreferences fixture table: GET 404, PUT 200, GET 200 with the PUT body, PUT again with no `name` claim removes the stored `name`, the same body twice leaves the item equal apart from `updatedAt` (R7.6); the list handler on `DynamoNotificationRepository`: 25 stored notifications page as 20 + 5, and the first page's cursor sent as another user gives 400 (R8.7)
    - This sub-task tests code that already exists; if a case fails, stop and report rather than changing `backend/src`
    - Run `npx jest --selectProjects integration -- backend/test/integration/preferencesApi.test.ts`
    - _Requirements: 6.1, 6.3, 7.1, 7.6, 8.1, 8.7_
  - [x] 9.2 Write `backend/test/integration/subscriptionSync.test.ts`
    - Save preferences with `DynamoPreferencesRepository`, read the item back, wrap it as an INSERT stream record (DynamoDB JSON from `marshall`), run the sync handler on `DynamoSubscriptionRepository`, and check the `SubscriptionsByUser` rows equal `subscriptionKeys()`; then a MODIFY to paused removes them; then a REMOVE after fresh rows removes them (R11.1–R11.3)
    - Same rule as 9.1 for failures. Run after 9.1 finishes, never at the same time: both start DynamoDB Local, and each run's setup removes containers a previous run left behind
    - Run `npx jest --selectProjects integration -- backend/test/integration/subscriptionSync.test.ts`
    - _Requirements: 11.1, 11.2, 11.3, 11.8_

- [x] 10. Checkpoint: the backend passes verify
  - Run `npm run verify` and paste the summary, the suite counts and the coverage line here
    - **Recorded (10):** `npm run verify`: "All 8 steps passed." (typecheck 6.7 s, lint 8.7 s, layer-rules 0.8 s with
      "no dependency violations found (108 modules, 377 dependencies cruised)", unit 7.2 s, integration 9.1 s,
      infrastructure-tests 16.4 s, synth 6.9 s, audit 1.3 s). Unit: 125 suites, 2115 tests passed. Integration: 8
      suites, 120 tests passed, including `preferencesApi.test.ts` and `subscriptionSync.test.ts`. Infrastructure: 10
      suites, 904 tests passed, 5 snapshots passed. Coverage `All files`: 100 % statements, 99.55 % branches, 100 %
      functions, 100 % lines (the one partial branch is `CheckCourtAvailability.ts` line 169, unchanged from S05). Audit:
      18 moderate findings, none high, all in the Jest and glob dev tooling; none names a package S07 added.
    - **Recorded (10):** R15.3 `git diff --stat` is empty, and no untracked file sits under `backend/src/domain`,
      `application` or `adapters`. R15.4: the use-case diff is exactly the three route doc-comment lines. R15.1: the
      diff is empty and nothing is untracked there. R15.6: `package-lock.json` holds only the 1.2 changes;
      `backend/package.json` had also lost its final newline in 1.2's hand edit, which this task restored, so its diff
      is now the two dependency lines only; `packages/api-contracts/package.json` adds only `zod` 4.6.7; no other
      `package.json` changed. Snapshots: still only 2.2's four `S3Key` lines (orchestrator and worker, Dev and Prod
      App); `infrastructure/` has no other change. Changed S01–S05 test files: `scripts/test/workspace.test.ts`
      (table rows 1 and 2), `backend/test/unit/architecture/entrypoint-layout.test.ts` (table row 3, including the
      per-entry import case spreading the now-list `builder`, and a sorting helper), and
      `backend/test/unit/config/env.test.ts` (new `S07` block and two imports only; no existing case touched). No fake
      under `backend/test` changed (R15.7).
  - Check `git diff --stat main -- backend/src/domain backend/src/application/ports backend/src/adapters` is empty, and `git diff main -- backend/src/application/use-cases` changes only the three route doc comments (R15.3, R15.4)
  - Check `git diff --stat main -- legacy/ har/ docs/reference/ SPEC.md ARCHITECTURE.md` is empty (R15.1), and that the `package.json` and `package-lock.json` changes are only those recorded in 1.2 (R15.6)
  - Check the snapshot diff still holds only 2.2's `S3Key` lines
  - List every changed S01–S05 test file with its change, and confirm each is in the design's "Existing tests that change" table or is mechanical under R15.8
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 15.1, 15.3, 15.4, 15.6, 15.7, 15.8_

- [x] 11. Add the user pool and the new stage settings
  - [x] 11.1 Write failing tests for `UserAuth`, the stage config and the Stateful stack
    - New `infrastructure/test/UserAuth.test.ts`: every R1 and R2 setting as a template property, with one case per row of the design's "Settings fixed at creation" table (R1.2–R1.5, R1.12, R2.1); Essentials, self sign-up, auto-verify, keep-original, password policy, recovery, MFA `OPTIONAL` with `SOFTWARE_TOKEN_MFA` only, no SMS role or configuration, Cognito default email (R1.6–R1.13); retention and deletion protection for all four `retainData`/stage combinations (R1.14, R1.15); no domain, trigger, identity provider, resource server, group or identity pool (R1.16); `ExplicitAuthFlows` exactly `["ALLOW_USER_SRP_AUTH"]` with `adminPasswordAuth` false and `["ALLOW_ADMIN_USER_PASSWORD_AUTH", "ALLOW_USER_SRP_AUTH"]` (any order) with true, and never `ALLOW_REFRESH_TOKEN_AUTH` (R2.2, R2.3); no OAuth, `COGNITO` only, prevent-user-existence-errors, revocation, `RefreshTokenRotation` `{ Feature: ENABLED, RetryGracePeriodSeconds: 10 }`, token validities, read and write attributes (R2.5–R2.9); exactly the COG2 and COG8 acknowledgements on the pool, each with a reason (D26)
    - `infrastructure/test/config.test.ts`, new `S07` block: prod `siteOrigins` `[]` and `adminPasswordAuth` false; dev `["http://localhost:5173"]` and true (R2.4, R4.7)
    - `infrastructure/test/app.test.ts` (design table row 5): the Stateful resource-type list gains `AWS::Cognito::UserPool` and `AWS::Cognito::UserPoolClient`; new S07 cases lock the pool's and client's logical IDs in both Stateful stacks (write them as a pattern on the construct path now; 11.2 fills in the captured IDs) and check `stateful.auth` holds exactly `userPool` and `spaClient` (R1.17, R3.1)
    - Mechanical (R15.8): every `StageConfig` literal in `app.test.ts`, `DataTables.test.ts`, `NotificationEngine.test.ts` and `bundles.test.ts` gains `siteOrigins` and `adminPasswordAuth`
    - Run `npm test -w infrastructure -- --runTestsByPath test/UserAuth.test.ts test/config.test.ts test/app.test.ts`: only the new and changed cases fail (type errors in the literals count as failing until 11.2)
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 1.15, 1.16, 1.17, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 4.7_
    - Notes (11.1): the logical-ID locks are the constants `USER_POOL_LOGICAL_ID` and `SPA_CLIENT_LOGICAL_ID`, defined as `expect.stringMatching(/^UserAuthUserPool[0-9A-F]{8}$/)` and `/^UserAuthSpaClient[0-9A-F]{8}$/` near the top of both `UserAuth.test.ts` and `app.test.ts`; 11.2 replaces only those four values with the captured strings. Changed existing case (table row 5): `app.test.ts` `RESOURCE_TYPES.stateful` gains `AWS::Cognito::UserPool` and `AWS::Cognito::UserPoolClient`. Mechanical (R15.8): `siteOrigins` and `adminPasswordAuth` added to `VARIANT_STAGES` in `app.test.ts` (swapped relative to `config.ts`, as its other flags are: prod `["http://localhost:5173"]`/true, dev `[]`/false), to `CONFIG` in `NotificationEngine.test.ts` and `bundles.test.ts` (dev values), and to the five literals in `DataTables.test.ts` through two spread constants `PROD_S07` and `DEV_S07` (stage's own values). Run result: 14 failures, all new or changed: config.test.ts' 2 S07 cases, app.test.ts' 4 Stateful resource-list cases and 8 S07 cases (both stage sets), and UserAuth.test.ts (`Cannot find module '../lib/constructs/UserAuth'`). The rest of `npm test -w infrastructure` passes (900 tests, 5 snapshots, none written). `tsc` reports the expected type errors (unknown `siteOrigins`/`adminPasswordAuth` in literals, no `StatefulStack.auth`, no `UserAuth` module); ts-jest doesn't type-check, so they don't show as Jest failures, and `DataTables.test.ts` has none because spread members escape excess-property checks
  - [x] 11.2 Implement `StageConfig`'s fields, `UserAuth` and the Stateful wiring
    - `infrastructure/lib/config.ts`: the two fields with their doc comments and the per-stage values (D2, D21); `infrastructure/lib/constructs/UserAuth.ts` per the design (the client a sibling of the pool, D6); `StatefulStack` creates `UserAuth` (construct ID `UserAuth`) after `DataTables` and exposes `auth`; the COG2 and COG8 acknowledgements with reasons
    - Capture the pool's and client's logical IDs from the first synthesis and write them into the lock tests (the one test edit allowed here); record them here
      - **Recorded (11.2):** pool `UserAuthUserPool8E40F092`, client `UserAuthSpaClient6594F4F7`, the same in both stages and in the bare test stack. They replace the four regex values of `USER_POOL_LOGICAL_ID` and `SPA_CLIENT_LOGICAL_ID` in `UserAuth.test.ts` (lines 31–32) and `app.test.ts` (lines 94–95). The doc comments above those constants still say "Written as patterns … until task 11.2", because only the values were to change.
    - Regenerate the snapshots: the Stateful entries gain only the pool, the client and their metadata; the App entries don't change (nothing references `auth` yet); record the diff summary here
      - **Recorded (11.2):** `npm test -w infrastructure -- -u` updated 2 of 5 snapshots (`TennisProd-Stateful`, `TennisDev-Stateful`). Each gains only `UserAuthUserPool8E40F092` (`AWS::Cognito::UserPool`) and `UserAuthSpaClient6594F4F7` (`AWS::Cognito::UserPoolClient`): 110 lines in prod, 111 in dev, where the client's `ExplicitAuthFlows` also lists `ALLOW_ADMIN_USER_PASSWORD_AUTH`. Prod has `Retain` policies and `DeletionProtection: ACTIVE`; dev has `Delete` and `INACTIVE`. No output, parameter or table line changed, and no line was removed. The cdk-nag acknowledgements are construct metadata, so they don't appear in the templates. Both App entries and `TennisAccount` are unchanged. `git diff --numstat main` on the snapshot file is now 225 insertions and 4 deletions: 2.2's four `S3Key` pairs plus these 221 lines.
    - No other test edited. Run `npm run build`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
      - **Recorded (11.2):** `npm run build` and `npm run lint` pass. `npm test -w infrastructure` passes: 11 suites, 1,078 tests, 5 snapshots. `npm run synth -- --quiet` synthesises all five stacks with no cdk-nag or RequireRetention finding and no warning.
      - **Test change approved by the user (11.2):** in `UserAuth.test.ts`, the case `R1.16 nothing else › the template holds exactly the pool and the client` failed for all four configs. `buildConstruct` uses `newCliLikeApp()`, which turns version reporting on (S01 D19), so the bare stack also holds `AWS::CDK::Metadata`, and the construct can't remove it. The case now filters out that type before comparing, with a comment saying why. No expected value changed.
      - Notes (11.2): `UserAuth`'s public `userPool` and `spaClient` are typed `IUserPool` and `IUserPoolClient`, not the design sketch's `UserPool` and `UserPoolClient`, because the lint rule `awscdk/no-construct-in-public-property-of-construct` rejects concrete construct types there. This matches `StatefulAuth`, and nothing in the tests depends on the concrete types. `StatefulAuth` is exported from `StatefulStack.ts`, next to `StatefulTables`. Cost: the pool uses Cognito Essentials, whose free tier is 10,000 MAUs per account. This app has about 20 MAUs across both pools, so the pool costs $0, and Cognito's default sender adds no email cost. 11.2 adds nothing else that is billed.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 1.15, 1.16, 1.17, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 4.7, 14.5, 15.2_

- [x] 12. Add the HTTP API
  - [x] 12.1 Write failing tests for `PreferencesApi` and its wiring
    - New `infrastructure/test/PreferencesApi.test.ts`, per the design's infrastructure tests: one API with no default stage and exactly the three route keys, which equal `ROUTES` read from `packages/api-contracts/src/routes.ts` with the TypeScript parser, payload format 2.0 (R4.1); the `$default` stage with auto-deploy and throttling 2/10 (R4.2); the access-log format parsed as JSON with exactly the design's keys and no variable naming a token, body or email, and its log group with 30-day retention (R4.3); the authorizer's issuer built from the pool ID and region, its audience exactly the client ID, identity source `$request.header.Authorization`, and every route `JWT` with that authorizer and no scopes (R4.4); CORS exactly as R4.5 with dev origins and absent with none (R4.5, R4.6); the three `AWS::Lambda::Permission`s, each `SourceArn` ending in its own method and path (R4.8); no API key, usage plan, domain or VPC link (R4.9); the three functions (construct IDs, 10 s, environment exactly what `PreferencesApiEnv` or `NotificationsApiEnv` reads, read from `config/env.ts` with the TypeScript parser) (R14.1); each role's statements with `Match.objectEquals` and no `index/` resource (R13.1–R13.3, R13.6)
    - `infrastructure/test/app.test.ts` (design table row 5): the App resource-type list gains the PreferencesApi types and counts (captured in 12.2 and written here as the design's expected set until then); new S07 cases check the authorizer and the API functions read the same stage's Stateful outputs (R3.2)
    - Run `npm test -w infrastructure -- --runTestsByPath test/PreferencesApi.test.ts test/app.test.ts`: only the new and changed cases fail
    - _Requirements: 3.2, 3.3, 3.4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.8, 4.9, 13.1, 13.2, 13.3, 13.6, 14.1_
    - Notes (12.1): `PreferencesApi.test.ts` builds the construct in a bare stack next to a real `StatefulStack` (as `NotificationEngine.test.ts` does), with props `{ config, userPool, spaClient, userPreferences, notificationHistory }`, for two configs: the dev origin with stage `prod`, and no origin with stage `dev` (swapped, so CORS keyed off `stage` fails). It expects the children `Api` (`HttpApi`, `defaultStage` undefined, `Name` `<stack name>-Preferences`), `Default` (`HttpStage`, the only stage), `AccessLogs` (`LogGroup`, 30 days, `Delete`) and the three `TennisFunction`s; `DefaultRouteSettings` exactly `{ ThrottlingRateLimit: 2, ThrottlingBurstLimit: 10 }`; the access-log `Format` one line of JSON equal to the design's D23 object; `CorsConfiguration` with exactly the keys `AllowHeaders`, `AllowMethods`, `AllowOrigins` and `MaxAge` (3600); the issuer `https://cognito-idp.eu-west-2.amazonaws.com/<pool Ref>` and the audience `[<client Ref>]` after resolving the weak references; each permission's `SourceArn` `arn:<Partition>:execute-api:<region>:<account>:<api>/<stage>/<METHOD><path>`; each function bundling its own `api/*` entry; each policy `Match.objectEquals` to X-Ray plus its one action on its table ARN. `ROUTES` and the env schema keys are read with the TypeScript parser. Changed existing case (table row 5): `app.test.ts` `RESOURCE_TYPES.app` gains, from the design, 3 functions, 4 log groups, 3 roles, 3 policies, 1 `AWS::ApiGatewayV2::Api`, 1 `Stage`, 1 `Authorizer`, 3 `Route`s, 3 `Integration`s and 3 `AWS::Lambda::Permission`s. New `app.test.ts` block `S07 R3.2 PreferencesApi reads its own stage's Stateful outputs` (authorizer issuer and audience; the three functions' table variables; every weak reference names the App stack's own Stateful stack). Mechanical (R15.8, construct props): `DataTables.test.ts` `R11.5 AppStackProps takes the StatefulStack's tables as a typed prop` passes `auth: stateful.auth` to `new AppStack(…)`; name and expectation unchanged. Run result: `PreferencesApi.test.ts` fails to run (`Cannot find module '../lib/constructs/PreferencesApi'`); `app.test.ts` has 12 failures, all changed or new: the 4 App resource-list cases and the 8 S07 R3.2 cases (both stage sets). The full `npm test -w infrastructure` run shows only these (1,074 passed, 5 snapshots passed, none written). `tsc -p infrastructure` reports only the expected errors: no `PreferencesApi` module, and `auth` not in `AppStackProps` (`DataTables.test.ts`). `eslint` passes on the three files.
    - Found in 12.1, for 12.2 (need a decision before 12.2): (1) R4.8. In aws-cdk-lib 2.279.0, `HttpLambdaIntegration` with `scopePermissionToRoute` (the default) gives `SourceArn` `<api>/*/*<path>`, with the method as a wildcard (`lambda.js`: `resourceName: \`*/*${route.path}\``), so the design's sketch fails the three R4.8 source-ARN cases, and the GET and PUT functions could each be invoked from the other's route. 12.2 has to give each permission its own method, for example `route.routeArn`-style `<api>/*/GET/me/preferences`. (2) `NotificationEngine.test.ts` `R13.2 %s acknowledges exactly the TennisFunction findings plus D23's, once each` (prod and dev) lists the acknowledgements under the whole AppStack, so once `PreferencesApi` is in `AppStack`, the three API functions' IAM4 and IAM5 acknowledgements make it fail. The design table's row for that file describes only the sync additions (task 13.1), so changing the case in task 12 isn't covered yet.
  - [x] 12.2 Implement `PreferencesApi` and wire it into `AppStack`
    - `infrastructure/lib/constructs/PreferencesApi.ts` per the design (`apiName`, D22; throttle, D3; access-log format, D23; CORS only with origins, D21); `AppStack` takes `auth` and creates `PreferencesApi` (construct ID `PreferencesApi`) after `NotificationEngine`; `buildApp()` passes `stateful.auth`
    - If synthesis reports a cdk-nag finding the design doesn't list, stop and ask before acknowledging it
    - Regenerate the snapshots: Stateful entries gain only the outputs the App stacks now read; App entries gain only the PreferencesApi resources and the parameters reading those outputs. Record the diff summary and the App resource counts here (the counts may be filled into 12.1's list, the one test edit allowed here)
      - **Recorded (12.2):** `npm test -w infrastructure -- -u` updated 4 of 5 snapshots (both Stateful and both App entries; `TennisAccount` unchanged). Against the 11.2 snapshot the diff is 1,399 added lines and none removed or changed. Each App entry gains exactly 25 resources, all with logical IDs starting `PreferencesApi`: the API, the `$default` stage, the `AccessLogs` group, the `Cognito` authorizer, 3 routes, 3 integrations, 3 permissions, and a function, log group, role and default policy for each of the three functions (671 lines in dev, 656 in prod; dev's 15 extra are the `CorsConfiguration`). No existing App resource changed, `S3Key` lines included. There are no new parameters, because the references are `Fn::GetStackOutput`. Each Stateful entry gains exactly 6 outputs (36 lines each): the `Ref` and `Arn` of UserPreferences and NotificationHistory, and the `Ref` of the pool and of the client. Against `main`, `git diff --numstat --diff-algorithm=patience` is 1,624 insertions and 4 deletions (2.2's four `S3Key` lines). Git's default algorithm misaligns the repeated blocks and reports 2,241/621. App resource counts from `cdk.out` (both stages): 6 `AWS::Lambda::Function`, 7 `AWS::Logs::LogGroup`, 7 `AWS::IAM::Role`, 7 `AWS::IAM::Policy`, 4 queues, 4 queue policies, 1 `EventInvokeConfig`, 2 event source mappings, 2 schedules, 1 `AWS::ApiGatewayV2::Api`, 1 `Stage`, 1 `Authorizer`, 3 `Route`s, 3 `Integration`s, 3 `AWS::Lambda::Permission`s and `AWS::CDK::Metadata`. These equal 12.1's design-based list, so `app.test.ts` wasn't edited, and its comment "Written from the design until task 12.2 captures the counts" is left as it is (as 11.2 left its comment).
    - Run `npm run build`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
      - **Recorded (12.2):** `npm run build` and `npm run lint` pass. `npm test -w infrastructure` passes: 12 suites, 1,193 tests, 5 snapshots. `npm run synth -- --quiet` synthesises all five stacks with no cdk-nag or RequireRetention finding and no warning. The only new acknowledgements are the three API functions' own TennisFunction IAM4 and IAM5 (D26), so no unlisted cdk-nag finding came up.
      - **R4.8 (user decision):** `HttpLambdaIntegration` in aws-cdk-lib 2.279.0 can't give a method-scoped permission. Its default (`scopePermissionToRoute: true`) gives `<api>/*/*<path>`. The approved `scopePermissionToRoute: false` doesn't remove that permission: it adds an API-wide `<api>/*/*/*` one (`ApiPermission.ApiScoped…`), so an extra explicit permission would make 6 and leave a broader one. To meet the decision's stated outcome (exactly one permission per function, naming its own method and path), `PreferencesApi.ts` has an unexported `RouteScopedLambdaIntegration extends HttpLambdaIntegration` that overrides `completeBind` and adds one permission with `SourceArn` = `route.routeArn` (`arn:<partition>:execute-api:<region>:<account>:<api>/*/GET/me/preferences` and so on), with a comment saying why. The permission keeps CDK's ID `<id>-Permission`. design.md's `PreferencesApi` sketch and the paragraph after it now describe this.
      - **Test change approved by the user (12.2):** `NotificationEngine.test.ts` `R13.2 %s acknowledges exactly the TennisFunction findings plus D23's, once each` (prod and dev) collected every acknowledgement in AppStack, so PreferencesApi's six TennisFunction acknowledgements broke it. The case now filters the collected acknowledgements to paths under `<AppStack>/NotificationEngine/`, with a comment. Its name and expected list are unchanged. A row for it was added to design.md's "Existing tests that change". R15.8 refers to that table, so requirements.md needed no edit. No other existing test changed.
      - Cost (12.2): at the design's 10 users, about 3,000 requests a month cost about $0.003 in HTTP API charges at $1 per million, and the Lambda, logs and X-Ray use stays inside the free tiers, so the normal month is about $0.01. The worst case is still the design's £5 flag: open sign-up at the 2 rps sustained throttle (burst 10) allows about 5.2 million requests and about $21 a month, mostly X-Ray. The throttle caps that, compared with about $60 at the documented 10/20 (design "Cost", D3).
    - _Requirements: 3.2, 3.3, 3.4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.8, 4.9, 13.1, 13.2, 13.3, 13.6, 14.1, 14.5, 15.2, 15.9_

- [x] 13. Add subscription-sync to the engine and check the bundles
  - [x] 13.1 Write failing tests for the sync function, its mapping and its queue
    - `infrastructure/test/NotificationEngine.test.ts` (design table row 4): `FUNCTIONS` gains `SubscriptionSync` (`engine/subscription-sync`, 60 s, `SubscriptionSyncEnv`); `creates exactly three functions` → four; `creates exactly four queues` → five, `QUEUE_IDS` gains `SyncFailures`; `creates exactly two mappings and none for the Orchestrator` → three; the block `S05 R10.5 no new function, queue, table, event source mapping or role` takes the S07 counts; the R13.2 acknowledgement list gains the sync function's two and `SyncFailures`' SQS3, `sqs3` 3; each case whose name states a changed number is renamed to the new number; `CONFIG` and every `new NotificationEngine(…)` gain the two tables (mechanical)
    - New S07 blocks: the sync function (R12.1); the mapping on the UserPreferences stream with `TRIM_HORIZON`, no `FilterCriteria`, batch 10, bisect, `ReportBatchItemFailures`, 5 retries, 86,400 s, parallelization 1 and `SyncFailures` as destination (R12.2); `SyncFailures` with SSE-SQS, the TLS-only policy, 14 days and no mapping consuming it (R12.3); the SQS3 reason names the sync mapping (R12.4); the sync role's exact statements, with the index name read from `courtSubscriptionKeys.ts` by the TypeScript parser, and no statement on the UserPreferences table ARN (R13.4, R13.5, R13.6); the polling resources' properties and statements unchanged (R15.5)
    - `infrastructure/test/app.test.ts`: the App resource-type list gains the sync function, its log group, role, policy, queue, queue policy and mapping
    - `infrastructure/test/bundles.test.ts` (mechanical): the `NotificationEngine` construction gains the two tables
    - Run `npm test -w infrastructure -- --runTestsByPath test/NotificationEngine.test.ts test/app.test.ts test/bundles.test.ts`: only the new and changed cases fail (bundles may fail only to build until 13.2)
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 13.4, 13.5, 13.6, 15.5_
  - [x] 13.2 Implement the sync additions in `NotificationEngine` and pass the tables from `AppStack`
    - Per the design's "`NotificationEngine` additions": `SyncFailures` after `StreamHandlerFailures`, the function, the two hand-written statements (D18) and the mapping after the schedules; `AppStack` passes `userPreferences` and `courtSubscription`
    - Regenerate the snapshots: App entries gain only the sync resources and their parameters; nothing existing changes; Stateful entries gain only the outputs for the two tables; record the diff summary here
      - **Recorded (13.2):** `NotificationEngine.ts` gains the props `userPreferences` and `courtSubscription`, `SyncFailures` right after `StreamHandlerFailures` (its SQS3 acknowledgement joins the existing loop with "the subscription-sync event source mapping's on-failure destination"), and, after the scheduler acknowledgement, the `SubscriptionSync` function (60 s, `COURT_SUBSCRIPTION_TABLE`), the two hand-written statements (D18) and the `DynamoEventSource` on UserPreferences with `SqsDlq(SyncFailures)`. `AppStack` passes both tables. The snapshots were regenerated with `-u`: 4 of 5 updated (`TennisAccount` unchanged). Against the 12.2 snapshot the diff is 540 added lines and none removed or changed. Each App entry gains exactly 7 resources (249 lines): `NotificationEngineSubscriptionSyncFunction7C108AC1`, its `…ServiceRole9A7E395E`, `…ServiceRoleDefaultPolicy16823E9F`, `NotificationEngineSubscriptionSyncLogsEFB4A0B1`, the mapping `NotificationEngineSubscriptionSyncFunctionDynamoDBEventSource<StackName>DataTablesUserPreferences<hash>` (dev `…B52939A1151FA251`, prod `…7008D6064323943B`), `NotificationEngineSyncFailuresF0DD6F3D` and `NotificationEngineSyncFailuresPolicy728BEFF2`. No existing App resource changed, `S3Key` lines included (no backend file changed in this task). There are no new parameters, because the references are `Fn::GetStackOutput`. Each Stateful entry gains exactly 3 outputs (21 lines): `PublishOutputRefDataTablesCourtSubscriptionC9E73F907332E229`, `PublishOutputFnGetAttDataTablesCourtSubscriptionC9E73F90ArnBDBC4FCF` and `PublishOutputFnGetAttDataTablesUserPreferencesE5A02176StreamArn341069EE`. Against `main`, `git diff --numstat --diff-algorithm=patience` is 2,164 insertions and 4 deletions (still only 2.2's four `S3Key` lines). App resource counts from `cdk.out` (both stages): 7 functions, 8 log groups, 8 roles, 8 policies, 5 queues, 5 queue policies, 1 `EventInvokeConfig`, 3 event source mappings, 2 schedules and the 12.2 API resources unchanged.
    - No test edited. Run `npm run build`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
      - **Recorded (13.2):** no test edited. `tsc -p infrastructure`, `npm run build` and `npm run lint` pass. `npm test -w infrastructure`: 12 suites, 1,214 tests, 1,213 passed, 5 snapshots passed; the one failure is the accepted `bundles.test.ts` `runs esbuild once per function and never Docker` (expected length 3, received 4: the fourth esbuild call is `engine/subscription-sync.ts`), which 13.3 fixes by extending `FUNCTION_IDS`. `npm run synth -- --quiet` synthesises all five stacks with no cdk-nag or RequireRetention finding, no warning and no `Fn::ImportValue`.
      - Cost (13.2): at the design's 10 users, a few hundred preference saves a month give a few hundred sync invocations (inside the Lambda free tier), a few hundred write units (< $0.01), free stream reads by the Lambda trigger, and $0 for `SyncFailures` (no consumer, so no polling). **£5 flag, not in the design's worst case:** the design's "Cost" worst case counts DynamoDB reads but not the sync's writes. With open sign-up, one account alternating its PUT between two large preference sets (for example courts A and B at every hour, then court C at every hour) makes each save a near-full replacement of about 1,000 write units (D14, about $0.0014). The sync processes records one at a time on parallelization 1, so it is capped at roughly one replacement a second per shard instead of the API's 2 rps; that is still about 2.6 million replacements and about $3,600 a month in CourtSubscription writes, plus a few dollars of Lambda duration. Records the sync can't reach within 24 h go to `SyncFailures` (pennies). S08's $6 budget alert is the only backstop; a per-user save limit or a smaller `MAX_SUBSCRIPTION_ROWS` would bound it, which is a design decision for the user.
    - _Requirements: 3.2, 12.1, 12.2, 12.3, 12.4, 13.4, 13.5, 13.6, 14.5, 15.2, 15.5, 15.9_
  - [x] 13.3 Extend the bundle test to the four new functions
    - `infrastructure/test/bundles.test.ts` (design table row 6): `FUNCTION_IDS` gains `SubscriptionSync`, `GetPreferences`, `PutPreferences` and `ListNotifications`; the stack also builds `PreferencesApi`; new S07 cases (D30): the get-preferences bundle, invoked with `http-get-preferences.json` without its claims, returns status 401; the subscription-sync bundle, invoked with one record that fails to decode but keeps its `SequenceNumber`, rejects with Powertools' `FullBatchFailureError` (every record of the batch failed, so Powertools throws instead of returning `batchItemFailures`, and Lambda retries the whole batch; a record that decodes would need DynamoDB, so the batch can't hold one that passes); neither reaches the network
    - This tests code from tasks 4–8 and 12–13; if a bundle needs the `createRequire` banner, stop and ask (INFRASTRUCTURE.md §12 item 2)
    - Run `npm test -w infrastructure -- --runTestsByPath test/bundles.test.ts`
      - **Recorded (13.3):** `bundles.test.ts` passes (22 tests). esbuild ran 7 times (one per function in the app) and Docker never ran. All seven bundles load and export `handler`, and none needed the `createRequire` banner. GetPreferences, given `http-get-preferences.json` without `requestContext.authorizer.jwt.claims`, returns `statusCode` 401 with `{ "message": "the request carries no token claims" }`. SubscriptionSync, given one `preferences-insert.json` record whose `dynamodb` holds only `SequenceNumber` and `StreamViewType`, rejects with `FullBatchFailureError` ("All records failed processing. See individual errors below.") after logging one `subscription sync failed` line with that `SequenceNumber` and a `ValidationError` ("… has no Keys"). `npm test -w infrastructure` passes: 12 suites, 1,225 tests, 5 snapshots, none written. `npm run build` and `npm run lint` pass.
      - Notes (13.3): table row 6 changes: `FUNCTION_IDS` is now `ENGINE_FUNCTION_IDS` (adds `SubscriptionSync`) followed by `API_FUNCTION_IDS` (`GetPreferences`, `PutPreferences`, `ListNotifications`). `buildBundles` also builds `PreferencesApi` (construct ID `PreferencesApi`, as in `AppStack`) and finds each function under its own parent. Mechanical setup-helper changes (R15.8): `CHILD_SCRIPT` reports `error: { name, message }` when the handler rejects; `runBundle` also parses the stderr lines as log lines, because the Powertools Logger writes WARN and ERROR there, and returns the other stderr lines as `stderrOther`. The two new cases use `stderrOther: []` where the existing cases use `stderr: ""`. The derived events are written to an `mkdtemp` directory that is removed in `afterAll`. Existing case names and expected values are unchanged. `gives each function only its own variables plus the TennisFunction defaults` still checks only the three S05 functions, because the table doesn't list it; `PreferencesApi.test.ts` and `NotificationEngine.test.ts` check the new functions' variables.
    - _Requirements: 14.4_

- [x] 14. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and `npm run synth -- --quiet` (credential-free); record that all five stacks synthesise with no cdk-nag or RequireRetention error and that the acknowledgements are exactly D26's plus the existing ones (R14.5)
    - **Recorded (14):** `npm run verify`: "All 8 steps passed." (typecheck 6.3 s, lint 17.4 s, layer-rules 1.0 s with
      "no dependency violations found (108 modules, 377 dependencies cruised)", unit 11.5 s, integration 10.9 s,
      infrastructure-tests 31.2 s, synth 8.2 s, audit 1.3 s). Unit: 125 suites, 2,115 tests. Integration: 8 suites,
      120 tests. Infrastructure: 12 suites, 1,225 tests, 5 snapshots passed, none written. Coverage `All files`: 100 %
      statements, 99.55 % branches, 100 % functions, 100 % lines (the partial branch is still `CheckCourtAvailability.ts`
      line 169). Audit: 18 moderate, none high, all in the Jest and glob/minimatch dev tooling. The infrastructure run
      prints 114 `WARNING Both 'UpdateReplacePolicy' and 'DeletionPolicy'…` console lines; all come from
      `RequireRetention.test.ts`'s deliberately unprotected `TestStack/…` fixtures, none from an app stack.
    - **Recorded (14):** `npm run synth -- --quiet` with no AWS credentials in the environment: all five stacks
      synthesised, the output holds no cdk-nag, RequireRetention or warning line, `cdk.out/validation-report.json` has
      `"pluginReports": []`, and no template uses `Fn::ImportValue`. Acknowledgements, listed with the `acknowledgements`
      test helper over the whole app on this branch and on a `git archive main` copy: main's 24 are all still there,
      unchanged, and exactly 22 are added, 11 per stage: `UserAuth/UserPool` COG2 and COG8; `NotificationEngine/SyncFailures`
      SQS3; and IAM4 (`AWSLambdaBasicExecutionRole`) plus IAM5 (`Resource::*`) on each of `NotificationEngine/SubscriptionSync`,
      `PreferencesApi/GetPreferences`, `PutPreferences` and `ListNotifications`. That is D26's list. Every acknowledgement
      has a non-empty reason.
  - Repeat task 10's scope checks, and check `git diff --stat main -- infrastructure/lib/constructs/DataTables.ts infrastructure/lib/constructs/TennisFunction.ts infrastructure/lib/aspects infrastructure/cdk.json infrastructure/bin .dependency-cruiser.cjs eslint.config.mjs jest.config.mjs` is empty
  - Check `git diff main -- infrastructure/test/__snapshots__/`: in the Stateful entries only the UserAuth resources, metadata and outputs (R15.2); in the App entries only the R15.9 items; `TennisAccount` unchanged
  - List every changed S01–S05 test file with its change, and confirm each is in the design table or mechanical (R15.8)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 14.5, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10_
    - **Recorded (14), scope:** R15.3 `git diff --stat main -- backend/src/domain backend/src/application/ports
      backend/src/adapters` is empty and nothing is untracked there. R15.4: under `backend/src/application/` only the
      three use-case doc-comment lines change (`GET /me/preferences`, `PUT /me/preferences`, `GET /me/notifications`).
      R15.1 and R15.10: `legacy/`, `har/`, `docs/reference/`, `SPEC.md` and `ARCHITECTURE.md` have no diff and nothing
      untracked. The task-14 list (`DataTables.ts`, `TennisFunction.ts`, `lib/aspects`, `cdk.json`, `bin`,
      `.dependency-cruiser.cjs`, `eslint.config.mjs`, `jest.config.mjs`) has no diff. R15.5: no existing file under
      `backend/src/entrypoints` or `backend/src/composition` changed (`config/env.ts` only adds the three schemas), and
      `NotificationEngine.ts` only adds the two props, `SyncFailures` (and its entry in the SQS3 loop), the function, its
      two statements and its mapping. R15.7: nothing under `backend/test/fakes` or `backend/test/contract` changed.
    - **Recorded (14), dependencies (R15.6):** `backend/package.json` adds only `@aws-lambda-powertools/event-handler`
      2.38.0 and `@tennis/api-contracts` 0.0.0 and ends in a newline; `packages/api-contracts/package.json` adds only
      `dependencies: { zod: 4.6.7 }`; no other `package.json` changed. `git diff main -- package-lock.json` is exactly
      1.2's record: the backend entry's two lines, the new `node_modules/@aws-lambda-powertools/event-handler` 2.38.0
      entry, and the api-contracts entry's `zod`. `npm ls` exits 0; `@standard-schema/spec` 1.1.0 and `zod` are deduped.
    - **Recorded (14), snapshots (R15.2, R15.9):** `git diff --numstat --diff-algorithm=patience main` on the snapshot
      file is 2,164 insertions and 4 deletions, and the deletions are 2.2's four `S3Key` lines (orchestrator `877c6fcf…`
      and worker `c22148c7…`, Dev and Prod App); the stream handler's `4046a0fa…` is unchanged. Per entry against main:
      `TennisAccount` identical (47 lines); `TennisDev-Stateful` +168 (111 for the pool and client, 36 for 12.2's six
      outputs, 21 for 13.2's three), `TennisProd-Stateful` +167 (110 + 36 + 21); `TennisDev-App` +922 −2 (671 + 249 + the
      two `S3Key` lines), `TennisProd-App` +907 −2 (656 + 249 + 2). A structural comparison of the templates synthesised
      from this branch and from main gives the same picture: each Stateful stack adds only `UserAuthUserPool8E40F092`,
      `UserAuthSpaClient6594F4F7` and 9 outputs, with no table changed; each App stack adds 32 resources (12.2's 25
      `PreferencesApi…` and 13.2's 7 sync resources), removes none, and changes no existing resource apart from
      `Code.S3Key`. All 9 new outputs are read by the same stage's App stack through `Fn::GetStackOutput`, every App
      reference names its own stage's Stateful stack, and no output goes unread. No parameter was added. The three
      `AWS::Lambda::Permission` `SourceArn`s end in `/*/GET/me/preferences`, `/*/PUT/me/preferences` and
      `/*/GET/me/notifications`, each on its own function (R4.8 as approved).
    - **Recorded (14), changed S01–S05 tests (R15.8):** `scripts/test/workspace.test.ts` (table rows 1 and 2: the two
      `R2.6` cases replaced by S07 cases, `BACKEND_RUNTIME_DEPENDENCIES` gains the two names);
      `backend/test/unit/architecture/entrypoint-layout.test.ts` (row 3: `ENTRIES` and the list-valued `builder`, the
      engine case renamed to four, the new `entrypoints/api` case, the R10.6 case naming both decoder edges, and the
      sorting helper); `backend/test/unit/config/env.test.ts` (additions only: the `S07` block and imports);
      `infrastructure/test/NotificationEngine.test.ts` (row 4: `FUNCTIONS`, `QUEUE_IDS`, the three renamed count cases,
      the S05 R10.5 block's counts and name, the acknowledgement list and `sqs3` 3, `CONFIG` and the constructions; plus
      the approved R13.2 scoping row; new S07 blocks); `infrastructure/test/app.test.ts` (row 5: both resource-type
      lists, the `StageConfig` literals, the 11.2 logical-ID values; new S07 cases); `infrastructure/test/bundles.test.ts`
      (row 6: `FUNCTION_IDS` split into engine and API lists, `CONFIG`, the stack builds `PreferencesApi`, two S07 cases;
      plus the approved `CHILD_SCRIPT` and `runBundle` setup-helper changes); `infrastructure/test/DataTables.test.ts`
      (mechanical: the five literals through `PROD_S07`/`DEV_S07`, and `auth` passed to `AppStack`; no case changed);
      `infrastructure/test/config.test.ts` (additions only: the `S07` block); and the snapshot file (last row). Comparing
      case names with main, the only names removed are the six the table renames or replaces. Every change is in the
      table, an approved note, or mechanical under R15.8.

- [x] 15. Dev deploy and evidence (USER-RUN)
  - [x] 15.1 Clear S05's leftover DLQ message (optional, separable)
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-App --region eu-west-2 --query "StackResources[?LogicalResourceId=='NotificationEngineCourtCheckDlqC4171974'].PhysicalResourceId" --output text`, then `aws-vault exec tennis -- aws sqs get-queue-attributes --queue-url <url> --attribute-names ApproximateNumberOfMessages --region eu-west-2`
    - If the count is 1 (S05's `no-such-court` message), **USER-RUN** `aws-vault exec tennis -- aws sqs purge-queue --queue-url <url> --region eu-west-2` after the user confirms. Record the count before and after. This doesn't block any other S07 step
      - **Recorded (15.1):** the user ran the commands. Queue `TennisDev-App-NotificationEngineCourtCheckDlqC4171974-qUwAMZDtfkP9`: `ApproximateNumberOfMessages` was 13, not the expected 1, so the user chose not to purge, and the messages are kept as evidence. A peek with `receive-message --visibility-timeout 0` returned message `15e9e9e0-f563-4710-8035-c5da14a046be`, body `{"courtId":"tufnell-park-tennis"}`, `SentTimestamp` 1798405215720 (about 2026-12-27 21:00 UTC). These are real failures, not S05's `no-such-court` test message.
      - **Recorded (15.1), cause:** worker log group `TennisDev-App-NotificationEngineWorkerLogs6E10BD93-2TXXxyHFBeo6` has errors around 21:00:17–21:00:22 UTC on 2026-12-27: `court check failed` (`CourtCheckError`) for `tufnell-park-tennis`, `highbury-tennis` and `tennis-court-outdoor`, each failing on 1 of 7 dates, always the newest date in the window (2027-01-02). The cause is a `BetterApiError` from `BetterApiClient.ts:112`, "unexpected body: data.N.action_to_show.status: Invalid input: expected string, received null": the Better response schema requires `action_to_show.status` to be a string, and Better returns `null`, probably for slots on a newly published date that can't be booked yet. One bad date fails the whole court check (`FullBatchFailureError`), so after the retries the message moves to the DLQ; `slotsWritten` was 0 in these runs. There are 65 `court check failed` lines since 2026-12-27 21:00 UTC, which fits 13 messages × 5 attempts each (inferred, not checked against the S05 config).
      - **Recorded (15.1), hand-off:** this is an S05 Better-adapter bug, outside S07's scope (R15.3 forbids adapter changes). It goes to a separate S05 bugfix spec: accept a `null` `action_to_show.status`, decide what such a slot means, add a recorded fixture, and consider whether one bad date should fail the whole court. Purge the DLQ after that fix. It doesn't block S07: the deploy changes only the worker's bundle hash, not its behaviour.
  - [x] 15.2 Review the dev diff
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`
    - Agent checks (R16.1, D25): `TennisDev-Stateful` adds only `AWS::Cognito::UserPool`, `AWS::Cognito::UserPoolClient` and outputs, with no `AWS::DynamoDB::GlobalTable` line; `TennisDev-App` adds only the PreferencesApi and sync resources, and changes only `Code.S3Key` on the orchestrator and worker; nothing "requires replacement" or "may be replaced", and no `[-]`. Stop and ask if anything else appears
      - **Recorded (15.2):** the user ran the diff (change-set diff); it matches R16.1 and D25. `TennisDev-Stateful`: `[+]` `AWS::Cognito::UserPool` `UserAuthUserPool8E40F092` and `[+]` `AWS::Cognito::UserPoolClient` `UserAuthSpaClient6594F4F7`, plus 9 `[+]` outputs (the `Ref` and `Arn` of UserPreferences, NotificationHistory and CourtSubscription, the UserPreferences `StreamArn`, the pool `Ref` and the client `Ref`). No `AWS::DynamoDB::GlobalTable` line, and nothing removed or replaced. `TennisDev-App`: 32 `[+]` resources, 7 for sync (`SyncFailures` and its policy, and the SubscriptionSync log group, role, policy, function and event source mapping `…UserPreferencesB52939A1151FA251`) and 25 `PreferencesApi` resources (a log group, role, policy and function for each of the three functions, the Api, 3 integrations, 3 permissions, 3 routes, the Cognito authorizer, `AccessLogs` and the `Default` stage). The only `[~]` is `Code.S3Key` on `NotificationEngineOrchestratorFunction83206A75` (`3be02930…` → `314a71e7…`) and `NotificationEngineWorkerFunction868CD230` (`820e0a3a…` → `8b66317e…`). Nothing "requires replacement" or "may be replaced", and there is no `[-]` resource line; the only `[-]` lines are the old `S3Key` values inside those two changes.
      - **Recorded (15.2), IAM:** all statement changes are additions: 4 Lambda trust statements; X-Ray for each of the 4 new roles; sync `dynamodb:BatchWriteItem` on the CourtSubscription `Arn`, `dynamodb:Query` on `<CourtSubscription Arn>/index/SubscriptionsByUser`, the 4 stream-read actions on the UserPreferences `StreamArn`, and `sqs:GetQueueAttributes`, `GetQueueUrl` and `SendMessage` on `SyncFailures`; GetPreferences `GetItem` and PutPreferences `UpdateItem` on the UserPreferences `Arn`, and ListNotifications `Query` on the NotificationHistory `Arn` (no index); `SyncFailures`' TLS-only Deny `sqs:*` when `aws:SecureTransport` is false; and 3 `lambda:InvokeFunction` permissions for `apigateway.amazonaws.com` with `SourceArn` `…/*/GET/me/preferences`, `…/*/PUT/me/preferences` and `…/*/GET/me/notifications`, each on its own function (R4.8). The IAM policy changes attach `AWSLambdaBasicExecutionRole` to the 4 new roles. All table ARNs are weak references (`Fn::GetStackOutput` on `TennisDev-Stateful`). The run also bundled the TennisProd-App assets, because synth builds every stack. Nothing was deployed.
    - _Requirements: 16.1, 16.11_
  - [x] 15.3 Deploy both dev stacks
    - Agent runs `npm run build` and `npm run verify` immediately before (both must pass) and pastes the summary
      - **Recorded (15.3), pre-deploy:** `npm run build` passes (`tsc --noEmit` on backend, packages/api-contracts, scripts and infrastructure). `npm run verify`: "All 8 steps passed." (typecheck 6.0 s, lint 10.0 s, layer-rules 0.9 s with "no dependency violations found (108 modules, 377 dependencies cruised)", unit 10.0 s, integration 10.4 s, infrastructure-tests 29.1 s, synth 7.7 s, audit 1.4 s). Unit: 125 suites, 2,115 tests. Integration: 8 suites, 120 tests. Infrastructure: 12 suites, 1,225 tests, 5 snapshots passed, none written. Coverage `All files`: 100 % statements, 99.55 % branches, 100 % functions, 100 % lines (the partial branch is still `CheckCourtAvailability.ts` line 169). Audit (`--audit-level=high`): 18 moderate, none high, all in the Jest and glob/minimatch dev tooling. The infrastructure run prints 114 `WARNING Both 'UpdateReplacePolicy' and 'DeletionPolicy'…` lines, all from `RequireRetention.test.ts`'s `TestStack/…` fixtures, none from an app stack. No AWS command was run.
      - **Recorded (15.3), scope since 14:** nothing is committed on the branch (HEAD is `main` at `8c3fcb9`), so this uses file modification times. The files changed after 13.3's last edit (`bundles.test.ts`, 12:08) are exactly the post-14 `MAX_SUBSCRIPTION_ROWS` set recorded under 2.2: `backend/src/config/preferencePolicy.ts`, `backend/test/unit/config/preferencePolicy.test.ts`, `backend/test/unit/composition/savePreferences.test.ts`, the snapshot file, requirements.md and design.md (12:37–12:42), plus this file and the orchestrator's `tasks.meta.json` for this spec. Verify wrote nothing (the snapshot file still dates from 12:38). `git diff --numstat --diff-algorithm=patience main` on the snapshot file is still 2,164 insertions and 4 deletions, and the PutPreferences `S3Key` `2e47923e…` appears twice (both stages). `git diff --stat main` on `backend/src/domain`, `backend/src/application/ports`, `backend/src/adapters`, `legacy/`, `har/`, `docs/reference/`, `SPEC.md`, `ARCHITECTURE.md` and `README.md` is empty.
      - **Recorded (15.3), deploy:** on 2026-12-28 the user ran `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/`. `TennisDev-Stateful` finished and printed its outputs and the stack ARN `arn:aws:cloudformation:eu-west-2:711801599713:stack/TennisDev-Stateful/7dd89710-014e-11f2-8b35-06ffe24dbdf1`; the pool and client were created at 13:01 UTC. `TennisDev-App`: `describe-stacks` gives `UPDATE_COMPLETE`, with no status reason. IAM prompt (R16.2): the statement changes had already been checked against R16.2 in the 15.2 diff, and the user was told to approve only if the prompt showed the same rows and to stop otherwise. The user approved without pasting the prompt, so the evidence for R16.2's IAM part is the 15.2 diff plus that approval, not a check of the prompt itself. The UserPreferences stream ARN's label is `2026-12-27T16:54:56.814`, so the stream existed before this deploy. The sync mapping reads from `TRIM_HORIZON`, so any record still on that stream is replayed once. None is expected, because nothing wrote preferences before S07's API (not checked).
      - **Recorded (15.3), IDs:** pool `UserAuthUserPool8E40F092`: `eu-west-2_hHAKjxxDr`. SPA client `UserAuthSpaClient6594F4F7`: `1leqn50rieaqguluotski84j2a`. UserPreferences `DataTablesUserPreferencesE5A02176`: `TennisDev-Stateful-DataTablesUserPreferencesE5A02176-1RJ7G1A2P49S6`. CourtSubscription `DataTablesCourtSubscriptionC9E73F90`: `TennisDev-Stateful-DataTablesCourtSubscriptionC9E73F90-U50L5AW3WW0V`. NotificationHistory `DataTablesNotificationHistory5A18C1D8`: `TennisDev-Stateful-DataTablesNotificationHistory5A18C1D8-L860K2KUJHII`. API `PreferencesApi76527AEA`: `pxdmgzhg42`, base URL `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com` (`$default` stage). `SyncFailures` `NotificationEngineSyncFailuresF0DD6F3D`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineSyncFailuresF0DD6F3D-k4xIqjKzdi1h`. SubscriptionSync log group `NotificationEngineSubscriptionSyncLogsEFB4A0B1`: `TennisDev-App-NotificationEngineSubscriptionSyncLogsEFB4A0B1-dFGBmTPL6UbC`.
      - **Recorded (15.3), Stateful status:** `describe-stacks --stack-name TennisDev-Stateful` gives `UPDATE_COMPLETE`, so both stacks reached `UPDATE_COMPLETE` (R16.2).
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`. Before the user approves, the agent checks the IAM prompt lists only the R13 statements, the Lambda trust statements, `SyncFailures`' TLS-only queue-policy statement, the `AWSLambdaBasicExecutionRole` attachments and the API Gateway invoke permissions (R16.2)
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-Stateful --region eu-west-2 --query "Stacks[0].[StackStatus,LastUpdatedTime]"` and the same for `TennisDev-App`: both `UPDATE_COMPLETE`
    - **USER-RUN** for the IDs used below: `describe-stack-resources` for `TennisDev-Stateful` (the pool, client and CourtSubscription table, by the logical IDs recorded in 11.2 and S04) and `TennisDev-App` (the API, `SyncFailures` and the `SubscriptionSync` log group); record the physical IDs here
    - _Requirements: 16.2, 16.11_
  - [x] 15.4 Record the pool and client settings
    - **USER-RUN:** `aws-vault exec tennis -- aws cognito-idp describe-user-pool --user-pool-id <pool> --region eu-west-2`, `get-user-pool-mfa-config --user-pool-id <pool>`, and `describe-user-pool-client --user-pool-id <pool> --client-id <client>`
    - Agent checks and records each R16.3 setting: `UsernameAttributes`, `UsernameConfiguration`, the `email` and `name` schema entries, no custom attribute, `UserPoolTier` `ESSENTIALS`, MFA `OPTIONAL` with software token only, no `ClientSecret`, `ExplicitAuthFlows` (`ALLOW_ADMIN_USER_PASSWORD_AUTH`, `ALLOW_USER_SRP_AUTH`), no OAuth, token validities, `RefreshTokenRotation`, read and write attributes
      - **Recorded (15.4), pool:** the user ran `describe-user-pool`, `get-user-pool-mfa-config` and `describe-user-pool-client` for pool `eu-west-2_hHAKjxxDr` and client `1leqn50rieaqguluotski84j2a`, and every setting below matches. R1.2: `UsernameAttributes` `["email"]`, with no `AliasAttributes` key. R1.3: `UsernameConfiguration.CaseSensitive` false. R1.4: schema `email` has Required true and Mutable true; `name` has Required false and Mutable true. R1.5: `SchemaAttributes` holds only standard attributes, with no `custom:` attribute. R1.6: `UserPoolTier` `ESSENTIALS`. R1.7: `AdminCreateUserConfig.AllowAdminCreateUserOnly` false and `AutoVerifiedAttributes` `["email"]`. R1.8: `UserAttributeUpdateSettings.AttributesRequireVerificationBeforeUpdate` `["email"]`. R1.9: `PasswordPolicy` `MinimumLength` 12, requiring uppercase, lowercase, numbers and symbols. R1.10: `AccountRecoverySetting` holds only `verified_email`, priority 1. R1.12: there is no `SmsConfiguration` key (`SmsVerificationMessage` is a default template, not SMS configuration). R1.13: `EmailConfiguration.EmailSendingAccount` `COGNITO_DEFAULT`. R1.15 (dev, `retainData` false): `DeletionProtection` `INACTIVE`.
      - **Recorded (15.4), MFA (R1.11):** `MfaConfiguration` `OPTIONAL`, `SoftwareTokenMfaConfiguration.Enabled` true, and no SMS MFA configuration. The output also has `WebAuthnConfiguration.FactorConfiguration` `SINGLE_FACTOR`; that is Cognito's default WebAuthn setting, not a second factor, and `SignInPolicy.AllowedFirstAuthFactors` is `["PASSWORD"]` only, so passkeys can't be used.
      - **Recorded (15.4), client:** R2.1: no `ClientSecret`. R2.2 and R2.3 (dev): `ExplicitAuthFlows` is exactly `ALLOW_ADMIN_USER_PASSWORD_AUTH` and `ALLOW_USER_SRP_AUTH`, with no `ALLOW_REFRESH_TOKEN_AUTH`. R2.5: `AllowedOAuthFlowsUserPoolClient` false, with no OAuth flows, scopes, callback URLs or logout URLs, and `SupportedIdentityProviders` `["COGNITO"]`. R2.6: `PreventUserExistenceErrors` `ENABLED` and `EnableTokenRevocation` true. R2.7: `RefreshTokenRotation.Feature` `ENABLED`, `RetryGracePeriodSeconds` 10. R2.8: `IdTokenValidity` 60 and `AccessTokenValidity` 60 minutes, `RefreshTokenValidity` 43200 minutes (30 days). R2.9: `ReadAttributes` `email`, `email_verified` and `name`; `WriteAttributes` `email` and `name`.
      - **Recorded (15.4), other values:** `EstimatedNumberOfUsers` 0, `AuthSessionValidity` 3, `ClientType` `REGULAR`.
    - _Requirements: 16.3_
  - [x] 15.5 Sign up and confirm the test user
    - **USER-RUN** (the user picks an address they can read and a password meeting R1.9; neither the password nor any token is pasted): `aws-vault exec tennis -- aws cognito-idp sign-up --client-id <client> --username <address> --password '<pw>' --user-attributes Name=email,Value=<address> Name=name,Value='S07 Test' --region eu-west-2`, then `confirm-sign-up --client-id <client> --username <address> --confirmation-code <code from the email> --region eu-west-2`, then `admin-get-user --user-pool-id <pool> --username <address> --region eu-west-2`
    - Agent checks `UserStatus` `CONFIRMED` and `email_verified` `true`, and records the `sub` (R16.4)
      - **Recorded (15.5):** on 2026-12-28 the user signed up the test user with the user's own address and `name` `S07 Test` at 13:12:56 UTC, and confirmed it with the emailed code at 13:15:02 UTC. `admin-get-user`: `UserStatus` `CONFIRMED`, `Enabled` true and `email_verified` `"true"`, which matches R16.4. `sub` and `Username` are both `26b2f2d4-3061-7064-fe0d-4070e68b3de3`. That is a lowercase UUID, which `UserId`'s pattern accepts; the pattern doesn't check the version, and this sub's version digit is 7.
      - **Recorded (15.5), first attempt:** it failed and created no user. The password was typed in place of the variable name in `read -rs PW`, zsh treated it as a glob, and `$PW` was empty. Because that exposed the first password, the user was told to choose a new one. Neither password is recorded here.
    - **USER-RUN** in the same shell, for 15.6–15.8: `read -r ID_TOKEN ACCESS_TOKEN <<< "$(aws-vault exec tennis -- aws cognito-idp admin-initiate-auth --user-pool-id <pool> --client-id <client> --auth-flow ADMIN_USER_PASSWORD_AUTH --auth-parameters USERNAME=<address>,PASSWORD='<pw>' --region eu-west-2 --query 'AuthenticationResult.[IdToken,AccessToken]' --output text)"` and `API=https://<api id>.execute-api.eu-west-2.amazonaws.com`. Tokens last 60 minutes; rerun this line if a later step gets an unexpected 401
    - _Requirements: 16.4_
  - [x] 15.6 Call the three routes
    - **USER-RUN**, recording each status and body: `curl -sS -w '\n%{http_code}\n' -H "Authorization: $ID_TOKEN" "$API/me/preferences"` (404); `curl -sS -w '\n%{http_code}\n' -X PUT -H "Authorization: $ID_TOKEN" -H 'content-type: application/json' --data '<the design Data Models example body>' "$API/me/preferences"` (200); the GET again (200, same body as the PUT); the GET with `$ACCESS_TOKEN` (401) and with no `Authorization` header (401); `curl … "$API/me/notifications"` (200, `{"items":[],"nextCursor":null}`) and `"$API/me/notifications?cursor=not-a-cursor"` (400)
    - Agent checks each against R16.5, R16.6 and R16.9 and notes the time of the PUT
      - **Recorded (15.6), password reset:** the user had forgotten the test user's password, so it was reset with `admin-set-user-password --permanent`, and the user stayed `CONFIRMED`. The new password is throwaway: it appeared in the chat and the shell history, and it goes when the user is deleted in 15.9. It is not recorded here.
      - **Recorded (15.6), tokens:** obtained with `admin-initiate-auth --auth-flow ADMIN_USER_PASSWORD_AUTH`: ID token 1165 characters, access token 1121. Neither token is recorded here. Base URL `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com`.
      - **Recorded (15.6), calls:** every result matches R16.5, R16.6 and R16.9. (1) `GET /me/preferences` with the ID token: 404 `{"message":"No preferences saved for user 26b2f2d4-3061-7064-fe0d-4070e68b3de3"}`. (2) `PUT /me/preferences` with the design's Data Models example body (courts `highbury-tennis` and `tufnell-park-tennis`, windows day 6 then day 0, 10–14, `active` true): 200, with the user's own address as `email`, `name` `S07 Test`, the courts in the order given, the windows sorted day 0 then day 6, and `active` true. (3) `GET /me/preferences` again: 200 with exactly the same body as the PUT response (R16.5). (4) `GET /me/preferences` with the access token: 401 `{"message":"an ID token is required"}`, from the handler's identity check (R16.6). (5) `GET /me/preferences` with no `Authorization` header: 401 `{"message":"Unauthorized"}`, from the API Gateway JWT authorizer before the Lambda runs (R16.6). (6) `GET /me/notifications`: 200 `{"items":[],"nextCursor":null}` (R16.9). (7) `GET /me/notifications?cursor=not-a-cursor`: 400 `{"message":"Invalid page request","details":["cursor is not JSON"]}` (R16.9).
      - **Recorded (15.6), PUT time:** `1798463978000` ms, which is 2026-12-28 13:19:38 UTC. 15.7's first query must run at least 60 s after this, and 15.8's `--start-time` must be earlier than it.
    - _Requirements: 16.5, 16.6, 16.9_
  - [x] 15.7 Check the subscription rows follow the save and the pause
    - **USER-RUN**, at least 60 s after 15.6's PUT: `aws-vault exec tennis -- aws dynamodb query --table-name <CourtSubscription> --index-name SubscriptionsByUser --key-condition-expression 'userId = :u' --expression-attribute-values '{":u":{"S":"<sub>"}}' --region eu-west-2`
    - Agent checks the 16 `courtDayHour` values equal the example body's keys (`highbury-tennis#0#10` … `tufnell-park-tennis#6#13`) (R16.7)
      - **Recorded (15.7), save (R16.7):** the user ran the `SubscriptionsByUser` query on `TennisDev-Stateful-DataTablesCourtSubscriptionC9E73F90-U50L5AW3WW0V` for `userId` `26b2f2d4-3061-7064-fe0d-4070e68b3de3` after 13:20:38 UTC, more than 60 s after 15.6's 13:19:38 PUT. `Count` 16, and the keys are exactly `highbury-tennis#0#10`–`#0#13`, `highbury-tennis#6#10`–`#6#13`, `tufnell-park-tennis#0#10`–`#0#13` and `tufnell-park-tennis#6#10`–`#6#13`, which are the example body's Desired_Keys. This matches R16.7.
    - **USER-RUN:** the PUT with the same body and `"active": false` (200), then, at least 60 s later, the same query: `Count` 0 (R16.8)
      - **Recorded (15.7), pause (R16.8):** the PUT with the same body and `"active": false` returned 200, and the body echoes `active` false, `name` `S07 Test`, the user's own address as `email`, and the windows day 0 then day 6. The sync logged it at 13:21:56 UTC. After `sleep 65`, the same query gave `Count` 0. This matches R16.8.
      - **Recorded (15.7), sync latency:** the INSERT from 15.6's PUT was synced at 13:19:41.790 UTC, about 4 s after the PUT. Both syncs ran well inside the 60 s the spec allows. The log lines themselves (`added` and `removed` counts, no `subscription sync failed`) are 15.8's check.
    - _Requirements: 16.7, 16.8_
  - [x] 15.8 Check the failure queue and the sync logs
    - **USER-RUN:** `aws-vault exec tennis -- aws sqs get-queue-attributes --queue-url <SyncFailures> --attribute-names ApproximateNumberOfMessages --region eu-west-2` (0); `aws-vault exec tennis -- aws logs filter-log-events --log-group-name <SubscriptionSync group> --filter-pattern '{ $.message = "subscriptions synced" }' --start-time <epoch ms before 15.6> --region eu-west-2`
    - Agent checks one line for each save (`added` 16, then `removed` 16) and no `subscription sync failed` line (R16.10)
      - **Recorded (15.8), failure queue:** `get-queue-attributes` on `SyncFailures` (`TennisDev-App-NotificationEngineSyncFailuresF0DD6F3D-k4xIqjKzdi1h`) gives `ApproximateNumberOfMessages` "0".
      - **Recorded (15.8), sync logs (R16.10):** `filter-log-events` on `TennisDev-App-NotificationEngineSubscriptionSyncLogsEFB4A0B1-dFGBmTPL6UbC` with `{ $.message = "subscriptions synced" }` and `--start-time 1798463900000` (13:18:20 UTC, before 15.6's 13:19:38 PUT) returned exactly two INFO lines, one for each save: 13:19:41.790 UTC, `cold_start` true, `eventName` `INSERT`, `added` 16, `removed` 0 (15.6's PUT); and 13:21:56.009 UTC, `cold_start` false, `eventName` `MODIFY`, `added` 0, `removed` 16 (15.7's pause). Both have `userId` `26b2f2d4-3061-7064-fe0d-4070e68b3de3` and `service` `SubscriptionSync`. The same window with `{ $.message = "subscription sync failed" }` gave 0 events. This matches R16.10.
      - **Recorded (15.8), log content (R11.7, R9.4):** each line holds only the Powertools context fields plus `userId`, `eventName`, `added` and `removed`. Neither line holds an email address or a name.
    - _Requirements: 16.10_
  - [x] 15.9 Clean up the test user
    - **USER-RUN:** `aws-vault exec tennis -- aws cognito-idp admin-delete-user --user-pool-id <pool> --username <address> --region eu-west-2`, and `aws-vault exec tennis -- aws dynamodb delete-item --table-name <UserPreferences> --key '{"userId":{"S":"<sub>"}}' --region eu-west-2` (a REMOVE record; the sync logs `subscriptions synced` with nothing to remove). Record both results
      - **Recorded (15.9), user:** the user ran `admin-delete-user --user-pool-id eu-west-2_hHAKjxxDr` for the test user's address. It printed nothing, which means it succeeded. The throwaway password from 15.6 no longer works.
      - **Recorded (15.9), preferences row:** `delete-item` on `TennisDev-Stateful-DataTablesUserPreferencesE5A02176-1RJ7G1A2P49S6` with key `userId` `26b2f2d4-3061-7064-fe0d-4070e68b3de3` and `--return-values ALL_OLD` printed the deleted item's `userId`, `26b2f2d4-3061-7064-fe0d-4070e68b3de3`, so the row existed and was deleted.
      - **Recorded (15.9), sync:** the SubscriptionSync log group has a `subscriptions synced` line at 2026-12-28 13:27:55.418 UTC, `cold_start` true, `eventName` `REMOVE`, `added` 0, `removed` 0. Nothing was left to remove, because 15.7's pause had already cleared the rows. As the task expects, the line holds no email address or name.
      - **Recorded (15.9), scope (R16.11):** the dev deploy evidence (15.1–15.9) is complete. Every command named only `TennisDev-Stateful` and `TennisDev-App`.
    - _Requirements: 16.11_

- [x] 16. Update docs and close out
  - [x] 16.1 Update INFRASTRUCTURE.md
    - Per D27: §1 (auth and API rows, throttle 2/10); §2 (`StageConfig`'s two fields, the `auth` prop, the new outputs); §6.2 as built, with the fixed-at-creation table, `name` optional (D1), the dev-only admin flow (D2) and no `ALLOW_REFRESH_TOKEN_AUTH` (D5); §6.3 as built (2/10, D3; CORS, D21; access-log fields, D23; `apiName`, D22); §6.4 subscription-sync column as built, with the 60 s timeout (D17); §7 the four new roles and the hand-written CourtSubscription statements (D18); §8 the new acknowledgements (D26); §10 S07 deploy notes from task 15, with the token and curl commands; §11 Cognito, HTTP API and the worst case under the throttle; §12 items 1, 6 and 12 settled, item 11 handed to S10
      - **Recorded (16.1):** `docs/architecture/INFRASTRUCTURE.md` updated as built across §1, §2 and §4–§13: `StatefulAuth` and the 9 outputs, `StageConfig`'s two fields, §6.2 the user pool as built (D1, D2, D5), §6.3 the API (D3, D21, D22, D23, and R4.8's `RouteScopedLambdaIntegration`), §6.4 the sync (D16, D17, D19, D30), §7 IAM, §8 cdk-nag (22 acknowledgements added), §10 the S07 deploy notes, §11 cost with the £5 flag for open sign-up, and §12 items 1, 6 and 12 settled. Comments were also corrected in `infrastructure/lib/stacks/StatefulStack.ts` (`StatefulAuth`, and later `StatefulTables`), `infrastructure/test/app.test.ts` and `infrastructure/test/UserAuth.test.ts`. Left out: §10's S05 bullet still expects 1 `CourtCheckDlq` message; the S05 bugfix spec corrects it.
    - _Requirements: 17.1_
  - [x] 16.2 Update SOFTWARE_ARCHITECTURE.md
    - §5.1 the four use cases as wired; §6.1 the repositories each composition builder constructs; §6.3 `decodePreferencesChange` called by subscription-sync; §7 the API entrypoints, the one-route Routers (D8–D10), `auth.ts` (D11), `httpErrors.ts` (D12), the log lines and `api-contracts` (D13)
      - **Recorded (16.2):** `docs/architecture/SOFTWARE_ARCHITECTURE.md` updated: the status block; §5.1 the use cases as wired, with the policy caps 10 and 50; §6.1 the composition-builder table; §6.3 `decodePreferencesChange` as used by subscription-sync (D20); §7 the entrypoint layout, the `ApiHandler` re-export, `auth.ts` (D11), `httpErrors.ts` (D12), the HTTP handler steps and log lines, the sync handler (D16) and `api-contracts` (D13). §2.4's Event Handler row was corrected to say it is used for routing only. Nothing was deliberately left out.
    - _Requirements: 17.2_
  - [x] 16.3 Update DATA_MODEL.md
    - AP-09 to AP-13 as built (routes `/me/…`, 400/401/403/404 behaviour, the sync's sequential processing), §8 Q1 answered with `MAX_COURTS` 10 and `MAX_SUBSCRIPTION_ROWS` 50 (D14, lowered from the suggested 500; see 2.2's "Changed (post-14)"), and the status line naming S07
      - **Recorded (16.3):** `docs/architecture/DATA_MODEL.md` updated: the status line naming S07, the API status table, AP-09 to AP-13 as built, §8 Q1 answered (`MAX_COURTS` 10 and `MAX_SUBSCRIPTION_ROWS` 50, with the reason), §3.1 `name` optional, §3.2 the row bound of 50, §5 the UserPreferences mapping, and the R11.9 wording. Left out: the §5 alarm cells were not checked.
    - _Requirements: 17.3_
  - [x] 16.4 Update README.md
    - The three routes, and how to get a dev ID token (`sign-up`, `confirm-sign-up`, `admin-initiate-auth` with the `aws-vault exec tennis --` prefix) and call the API with curl, without any real token or password
      - **Recorded (16.4):** `README.md` updated: the repo status bullet; a new "Preferences API (dev, user-run)" section with the routes, the body rules, how to get a dev ID token (the IDs are looked up, not hard-coded), the curl calls and clean-up; the Project Structure tree; and a Costs paragraph for S07. Left out: the README commands have not been run live. They differ slightly from the 15.x commands: outputs are looked up with `starts_with`, resources with `--logical-resource-id`, and the password is passed as `PASSWORD=$PW` in double quotes.
    - _Requirements: 17.4_
  - [x] 16.5 Mark S07 done in SPEC_IMPLEMENTATION_PLAN.md
    - Status and evidence (tasks 10, 14 and 15); scope changes: D1 (`name` optional, departs from §6.2), D3 (throttle 2/10), D4 (SPEC.md FR4 and its non-goals now contradicted; S00 rewrites them), D5 (no refresh flow, RI1), D17, D18 (settles §12 item 12), the "Existing tests that change" list; hand-offs to S06 (preferences now exist only through the API; the notifier reads them with AP-05), S09 (add the CloudFront URL to `siteOrigins`, which turns CORS on in prod), S10 (send the ID token, refresh with `GetTokensFromRefreshToken`, use `api-contracts`) and S08 (alarms on `SyncFailures`, subscription-sync `IteratorAge`, API 5xx)
      - **Recorded (16.5):** `docs/development/SPEC_IMPLEMENTATION_PLAN.md`'s S07 entry gains a Status row (Done, with the evidence) and a Scope changes row: D1, D3, D4, D5, D17, D18, the cap of 50, R4.8, R10.4, R11.6, D30, R11.9, the test edits, the accepted risk, and hand-offs to the S05 bugfix, S06, S08, S09 and S10. Left out: the S05 entry's "may hold 1 no-such-court message" was not edited.
    - _Requirements: 17.5_
  - [x] 16.6 Run the final verify
    - Run `npm run verify` and paste the summary here
      - **Recorded (16.6):** `npm run verify` from the repo root: "All 8 steps passed." (typecheck 6.6 s, lint 9.5 s, layer-rules 0.9 s with "no dependency violations found (108 modules, 377 dependencies cruised)", unit 9.9 s, integration 10.3 s, infrastructure-tests 31.1 s, synth 7.9 s, audit 1.3 s). Unit: 125 suites, 2,115 tests. Integration: 8 suites, 120 tests. Infrastructure: 12 suites, 1,225 tests, 5 snapshots passed, none written or obsolete. Coverage `All files`: 100 % statements, 99.55 % branches, 100 % functions, 100 % lines (the partial branch is still `CheckCourtAvailability.ts` line 169). Audit (`--audit-level=high`): 18 moderate, none high, all in the Jest and glob/minimatch dev tooling. The infrastructure run prints 114 `WARNING Both 'UpdateReplacePolicy' and 'DeletionPolicy'…` lines, all from `RequireRetention.test.ts`'s `TestStack/…` fixtures, none from an app stack. Synth built all five stacks. The counts equal 15.3's pre-deploy run, as expected, since 16.1–16.5 changed only docs and comments. Verify wrote nothing: the snapshot file's modification time is still 12:38:56. No AWS command was run.
      - **Recorded (16.6), snapshot diff:** a docs agent reported about 2,800 inserted lines from `git diff --stat`. That is git's default algorithm misaligning the repeated Dev and Prod blocks: `git diff --numstat main` gives 2,794 insertions and 634 deletions (HEAD is `main`, so `git diff --stat HEAD` gives the same). `git diff --patience --stat main -- infrastructure/test/__snapshots__/snapshot.test.ts.snap` gives 2,164 insertions and 4 deletions, the same as 13.2 and 15.3. The 4 removed lines are exactly 2.2's `S3Key` lines: orchestrator `877c6fcf…01eb.zip` and worker `c22148c7…697b.zip`, once each in `TennisDev-App` and `TennisProd-App`. The PutPreferences `S3Key` lines replaced by the post-14 `MAX_SUBSCRIPTION_ROWS` change don't show against `main`, because PutPreferences is new. The 12 added `S3Key` lines are 6 per App stage: orchestrator `ba8f35b2…`, worker `6737deae…`, PutPreferences `2e47923e…`, and the new SubscriptionSync, GetPreferences and ListNotifications bundles (`5751afbf…`, `6483b4b4…`, `479c7974…`).
    - _Requirements: 17.6_

## Notes

- No sub-task is optional. The property tests 3.3, 3.6, 3.7, 4.3, 5.3, 5.4, 6.3, 7.3 and 7.4 (design Correctness
  Properties 1–9) are required, as in S04 and S05. Every other test sub-task is required too, because it is the
  test-first step for the sub-task after it or keeps an existing test passing.
- No test calls AWS. DynamoDB Local runs only in the integration project (task 9). The only live calls are the
  USER-RUN steps in task 15, and the only network use by the agent is `npm install` in 1.2.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting
  snapshots, fixtures and `package-lock.json`.
- Task 15 needs no scheduled window: apart from two 60-second pauses in 15.7, it runs in one sitting. 15.1 is
  S05 housekeeping and can be skipped, and 15.4–15.9 can each be deferred on its own.
- Cost (design Cost section): about $0.01 a month at normal use. **Flag:** the worst case under the 2/10 throttle is
  about $21 a month, over £5, because self sign-up is open; S08's budget alert is the backstop.
- Sixteen top-level tasks, against the plan's estimate of 12–14: the three handlers each got their own task so that
  each sub-task's diff stays small.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "3.1"] },
    { "id": 3, "tasks": ["2.2", "3.2", "3.4"] },
    { "id": 4, "tasks": ["3.3", "3.5"] },
    { "id": 5, "tasks": ["3.6", "4.1", "5.1", "6.1", "7.1"] },
    { "id": 6, "tasks": ["3.7", "4.2", "5.2", "6.2", "7.2"] },
    { "id": 7, "tasks": ["4.3", "5.3", "6.3", "7.3"] },
    { "id": 8, "tasks": ["5.4", "7.4"] },
    { "id": 9, "tasks": ["8.1"] },
    { "id": 10, "tasks": ["8.2"] },
    { "id": 11, "tasks": ["9.1"] },
    { "id": 12, "tasks": ["9.2"] },
    { "id": 13, "tasks": ["10"] },
    { "id": 14, "tasks": ["11.1"] },
    { "id": 15, "tasks": ["11.2"] },
    { "id": 16, "tasks": ["12.1"] },
    { "id": 17, "tasks": ["12.2"] },
    { "id": 18, "tasks": ["13.1"] },
    { "id": 19, "tasks": ["13.2"] },
    { "id": 20, "tasks": ["13.3"] },
    { "id": 21, "tasks": ["14"] },
    { "id": 22, "tasks": ["15.1", "15.2"] },
    { "id": 23, "tasks": ["15.3"] },
    { "id": 24, "tasks": ["15.4", "15.5"] },
    { "id": 25, "tasks": ["15.6"] },
    { "id": 26, "tasks": ["15.7"] },
    { "id": 27, "tasks": ["15.8"] },
    { "id": 28, "tasks": ["15.9"] },
    { "id": 29, "tasks": ["16.1", "16.2", "16.3", "16.4", "16.5"] },
    { "id": 30, "tasks": ["16.6"] }
  ]
}
```
