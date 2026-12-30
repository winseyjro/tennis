# Implementation Plan: 10-frontend-app

## Overview

S10 is built in TypeScript (strict), backend first and then the app from the inside out. The courts contract and
route come first (tasks 1–3), so the app is built against a real endpoint. The frontend workspace and its tooling
follow (task 4), with a checkpoint (task 5). Then the app: design tokens and `ui/` components (task 6), start-up and
the API client (task 7), auth (task 8), the alerts model (task 9) and the screens (tasks 10–14). The landing page is
prerendered for search (task 15), the build-time checks follow (task 16), then a full checkpoint (task 17). The
hosting wiring and search routing (task 18) need S09 merged, then the smoke suite (task 19), the dev deploy and its
evidence (task 20, USER-RUN), and the documentation close-out with the final verify (task 21).

Conventions:
- **Branch.** Work on `spec/10-frontend-app`, branched from `main`. Tasks 1–17 don't depend on S09. Task 18 starts
  only once S09 is merged to `main`; then rebase on `main` first. If S09 isn't merged, stop and ask.
- **Test first.** Each implementation sub-task is preceded by a sub-task that writes or updates the failing tests for
  it. The normal task agent does both (S00's `test-author` agent is still deferred). An implementation sub-task edits
  no test, except where its own text says so.
- **Test names.** New files use S10 requirement numbers, for example `describe("R12.4 no retry on a 4xx", ...)`. New
  blocks in existing files are prefixed `S10`. Existing cases change only as the design's "Existing tests that change"
  list says, and each sub-task that makes such a change names it.
- **Unlisted test changes stop the task.** If an existing case outside that list has to change, stop and ask; the
  list and R27.8 are then updated with the answer. Mechanical changes (imports, setup helpers, construct props,
  `StageConfig` literals) need no question but are listed in the sub-task's notes.
- **Running one test file.** Backend and scripts: `npx jest --selectProjects unit -- <path>`. Frontend:
  `npx jest --selectProjects frontend -- <path>`. Infrastructure:
  `npm test -w infrastructure -- --runTestsByPath test/<File>.test.ts`. Never run Jest in watch mode.
- **No prettier.** Formatting is checked by `npm run lint`.
- **Property tests** use fast-check 5.0.1 with `import * as fc from "fast-check"`, `numRuns: 100`, one test per
  property, and a comment tag `Feature: 10-frontend-app, Property N: <title>`. Every property sub-task is required.
- **Component tests** render with Testing Library, drive the UI with `user-event`, use the Fake_Api and
  Fake_Auth_Service, and end with an axe-core check that fails on any violation (R23.2). They use the real React Aria,
  TanStack Query and router.
- **Snapshots.** Sub-tasks 3.2, 18.1 and 18.5 change the App templates (2.4 adds a bundle no template uses yet).
  Each regenerates the snapshots with `npm test -w infrastructure -- -u` and records what changed. They sit in
  different waves, so the snapshot file is never written by two tasks at once. From 18.1 on, the App snapshots
  include the site's asset hash and rendered HTML, so a frontend change after 18.1 regenerates them too.
- **Installing packages.** Every `npm install` uses `--save-exact`. After each install, check `git diff
  package-lock.json` and record the added top-level packages. The agent's only network use is `npm install`,
  `npm view` and `npm audit signatures`.
- **USER-RUN** steps need the `tennis` aws-vault profile. The user runs them and pastes the output; the agent prepares
  each command with placeholders filled in and checks the evidence. The agent never runs `aws-vault` or any AWS
  command, never deploys `TennisProd-*`, `TennisAccount` or the legacy stack, and runs `npm run build` and
  `npm run verify` immediately before the deploy. Tokens and passwords stay in the user's shell.
- **Never stage or commit.** Changes are left uncommitted for the user to review. Never stage any `tasks.meta.json`,
  `.kiro/specs/00-dev-workflow/` or `frontend/public/config.json`.

## Tasks

- [x] 1. Add the courts contract
  - [x] 1.1 Write failing tests for the courts schemas
    - `packages/api-contracts/test/contracts.test.ts`: new `S10` block for `CourtView` and `CourtsResponse` (valid bodies pass; unknown keys, an empty `courts`, a `bookingUrlTemplate` without `{date}` or not `https://`, and non-integer or zero limits fail); the exact-exports case gains the two names; `ROUTES` equals `{ preferences, notifications, courts: "/courts" }`
    - `scripts/test/workspace.test.ts`: the case "S07 R10.1 exports exactly ROUTES and the nine schemas" expects the two new names (design "Existing tests that change")
    - Run `npx jest --selectProjects unit -- packages/api-contracts/test scripts/test/workspace.test.ts`: only these cases fail
    - _Requirements: 1.1, 1.2, 1.3, 1.4_
  - [x] 1.2 Write the schemas
    - New `packages/api-contracts/src/courts.ts`; add `courts` to `routes.ts`; export both schemas from `index.ts`
    - The 1.1 tests pass; `git diff` shows no change to the existing schemas
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [x] 2. Build the courts route in the backend
  - [x] 2.1 Write failing tests for `ListCourts` and `bookingUrlTemplate`
    - New `backend/test/unit/application/use-cases/ListCourts.test.ts`: returns every catalogue court in order and the policy's two limits
    - `backend/test/unit/adapters/booking-providers/better/BetterProvider.test.ts`: new `S10 R2.5` block (the template for `highbury-tennis` is the expected literal with `{date}`)
    - New `BetterProvider.bookingUrlTemplate.property.test.ts`: Property 9 over the catalogue courts and arbitrary London dates
    - _Requirements: 2.1, 2.5, 2.6_
  - [x] 2.2 Implement `ListCourts` and `bookingUrlTemplate`
    - `backend/src/application/use-cases/ListCourts.ts`; `bookingUrlTemplate(venue)` in `BetterProvider.ts`, with `bookingUrl` unchanged
    - _Requirements: 2.1, 2.5, 2.6, 27.4_
  - [x] 2.3 Write failing tests for the list-courts handler
    - New `backend/test/unit/entrypoints/api/createListCourtsHandler.test.ts` with fixture events from `httpEvents.ts`: 200 with a body passing `CourtsResponse` and limits 10 and 50; the `Cache-Control` header; 401 for an access token and for missing claims, with no use-case call; a thrown error gives 500 `Internal server error`; an unknown route gives the fixed 404
    - New `createListCourtsHandler.property.test.ts`: for any valid ID-token claims, the body is identical (it doesn't depend on the caller)
    - `backend/test/unit/architecture/entrypoint-layout.test.ts`: `ENTRIES` gains `api/list-courts` and `composition/listCourts` (design list)
    - New `backend/test/unit/composition/listCourts.test.ts`: the builder wires the catalogue, the policy caps and `bookingUrlTemplate`
    - _Requirements: 2.2, 2.3, 2.4, 2.7, 2.8_
  - [x] 2.4 Implement the handler, mapper, composition and entry
    - `entrypoints/api/createListCourtsHandler.ts` (one-route Router on `ROUTES.courts`, S07 shape), a `toCourtsResponse` mapper in `mappers.ts`, `composition/listCourts.ts`, `entrypoints/api/list-courts.ts`
    - Run the 2.3 tests and the whole unit project; run `npm test -w infrastructure` and record whether any snapshot changed (none expected until 3.2)
    - _Requirements: 2.2, 2.3, 2.4, 2.7, 2.8, 27.2_

- [x] 3. Add the courts route to the HTTP API
  - [x] 3.1 Write failing infrastructure tests
    - `infrastructure/test/PreferencesApi.test.ts`: function, route, integration and permission counts 3 → 4 (design list); new `S10` cases for `GET /courts` with the default authorizer, payload 2.0, the source ARN `<api>/*/GET/courts`, the 10 s timeout, no extra environment, and a role with only the `TennisFunction` default statements; the route-key check reads all three `ROUTES` values
    - `infrastructure/test/app.test.ts` and `bundles.test.ts`: the new function in the resource-type lists and the API function IDs (design list)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_
  - [x] 3.2 Add the function and route
    - `PreferencesApi.ts`: a `ListCourts` `TennisFunction` and route through the existing `RouteScopedLambdaIntegration`; no grant
    - Regenerate snapshots; record that the App snapshots changed only by the R27.6 courts resources and `S3Key` lines, and the Stateful snapshots not at all
    - Run `npm run synth -- --quiet`: no new cdk-nag finding or acknowledgement
    - **Recorded (3.2):** `PreferencesApi.ts` gains the `ListCourts` `TennisFunction` (`entry("api/list-courts")`, 10 s, no `environment`, no grant) and `GET /courts` through `RouteScopedLambdaIntegration("ListCourts", …)`; nothing else in the construct changed apart from its doc comment. No test edited. Before `-u`, `npm test -w infrastructure` failed only the two App snapshots (2,115 of 2,117 passed, so every 3.1 case passed). `npm test -w infrastructure -- -u` updated 2 of 7 snapshots (`TennisDev-App`, `TennisProd-App`); `git diff --numstat` on the snapshot file is 358 insertions and 8 deletions. A block-by-block comparison against `HEAD` shows that each App entry gains exactly 7 resources (175 lines): `PreferencesApiListCourtsFunction92FCEE66`, `…FunctionServiceRoleA9EA6ACA`, `…FunctionServiceRoleDefaultPolicy19B7B6B2`, `PreferencesApiListCourtsLogs87F2307B`, the route `PreferencesApiGETcourts0EAB2284`, the integration `PreferencesApiGETcourtsListCourtsE0A75568` and the permission `PreferencesApiGETcourtsListCourtsPermissionC6335647` (new `S3Key` `827c9445…6c9c.zip`). No resource was removed, and no output, parameter or other top-level section changed. The only changed existing lines are 4 `S3Key`s per App entry, which already differed before this task (source-map hashes from 2.2's `BetterProvider.ts`, 1.2's api-contracts and 2.4's `mappers.ts`): `NotificationEngineWorkerFunction868CD230` `1ccae82f…353d` → `2cea38fe…7e85`, `PreferencesApiGetPreferencesFunction2CA4399D` `16677136…c85a` → `ae223a56…d0d5`, `PreferencesApiListNotificationsFunctionFB7340B8` `88e3db13…410e` → `e8ad4968…3552`, `PreferencesApiPutPreferencesFunctionC23D04E1` `4eb09017…267a` → `d4c3fb13…53a4`. Each of those resources is otherwise identical. Both Stateful entries, both Edge entries and `TennisAccount` are unchanged. After `-u`: 19 suites, 2,117 tests, 7 snapshots passed. `tsc -p infrastructure` and `eslint` on the construct pass.
    - **Recorded (3.2):** `npm run synth -- --quiet` synthesises all seven stacks with no cdk-nag or RequireRetention finding and no warning (`validation-report.json` has no plugin reports). No acknowledgement was written: the only acknowledgements on the new resources are the ones every `TennisFunction` adds itself (D16), IAM4 on the ListCourts role and IAM5 on its default policy, the same pair the three S07 functions carry. These are the "cdk-nag metadata" of R27.6. Each App stack's `aws:cdk:acknowledged-rules` count is 36 (34 plus that pair). `GET /courts` complies with APIG4 through the default authorizer.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 27.5, 27.6_

- [x] 4. Create the frontend workspace and wire the tooling
  - [x] 4.1 Write failing tooling tests
    - `scripts/test/workspace.test.ts`: workspaces include `frontend`; the resolved packages include the frontend package; the root `build` script ends with `tsc --noEmit -p frontend`; `frontend/package.json` pins every dependency exactly and declares exactly the runtime dependencies of 4.2; no Amplify package, AWS SDK client or other auth package (R6.4)
    - `scripts/test/verify.test.ts`: "lists the eight steps in order" becomes nine in the R5.1 order; the `unit` and `layer-rules` commands per R5.2 and R5.3; a new case for the `frontend-build` command
    - `scripts/test/lint.test.ts`, only if it asserts the exact `TS_FILES` globs
    - New `scripts/test/synth.test.ts` case (or a block in the existing synth tests): R5.5's message when `frontend/dist/index.html` is missing
    - _Requirements: 4.1, 4.3, 5.1, 5.2, 5.3, 5.4, 5.5, 6.4_
  - [x] 4.2 Create the workspace and install the dependencies
    - `frontend/package.json` (private, no `type: module`), `tsconfig.json` per R4.3, `vite.config.ts`, `index.html`, a minimal `src/main.tsx` that renders a placeholder, and `test/stubs/` for CSS and assets
    - Install exactly: runtime `react@19.3.1 react-dom@19.3.1 react-router@8.5.5 @tanstack/react-query@5.109.0 react-aria-components@1.23.0 amazon-cognito-identity-js@10.1.0 @fontsource-variable/inter@6.0.1 lucide-react@1.96.0`, plus `"@tennis/api-contracts": "0.0.0"` by hand; dev `vite@8.4.6 @vitejs/plugin-react@6.4.0 tailwindcss@4.3.5 @tailwindcss/vite@4.3.5 @types/react@19.3.4 @types/react-dom@19.3.0 jest-environment-jsdom@30.5.2 @testing-library/react@16.3.3 @testing-library/user-event@14.6.15 @testing-library/jest-dom@8.0.0 axe-core@4.14.1 @playwright/test@1.66.1`; root dev `eslint-plugin-react-hooks@7.1.1`
    - Add `frontend` to root workspaces and the root `build` script; `.gitignore` entries per R4.9
    - `npm run build -w frontend` produces `frontend/dist/index.html` with hashed files under `assets/`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.8, 4.9, 4.10, 25.4_
  - [x] 4.3 Add the Jest project, ESLint and coverage settings
    - `jest.config.mjs`: the Frontend_Project per R4.5 and the R4.6 coverage paths; one trivial frontend test proves the project runs, imports `react-router` and the Auth_Library, and loads jest-dom matchers
    - The R4.6 thresholds are added later, in 7.4 for `lib/` and 9.3 for `features/*/model/`, because Jest fails a run when a threshold path matches no file
    - `eslint.config.mjs`: frontend files, react-hooks rules, the `dangerouslySetInnerHTML` ban
    - _Requirements: 4.5, 4.6, 4.7_
  - [x] 4.4 Write failing layer-rule tests
    - Fixture files under `backend/test/fixtures/layers/` (or a new `frontend/test/fixtures/layers/`, also ESLint-ignored) with one deliberate violation per R5.6 to R5.10 and R6.1; tests in `backend/test/unit/architecture/` (or a new frontend architecture test) assert each fixture fails with its rule name
    - _Requirements: 5.6, 5.7, 5.8, 5.9, 5.10, 6.1_
  - [x] 4.5 Add the frontend layer rules and the verify steps
    - `.dependency-cruiser.cjs`: a `frontendRules` set, leaving the backend rules unchanged; `scripts/verify.ts`: the R5.1 order and commands; `scripts/synth.ts`: the R5.5 check
    - `frontend/package.json` `config:dev` script per R4.11 (`curl -fsS <dev site>/config.json -o public/config.json`, the dev site URL read from a documented constant)
    - The 4.1 and 4.4 tests pass
    - Audit exception (your decision, design "Audit exception"): the `audit` step runs `scripts/audit.ts`, which allows only GHSA-wp8c-jm64-5g84 on `parse5` (test-only, via `jest-environment-jsdom` 30.5.2 → `jsdom` 26.1.0) and fails on any other high or critical advisory. Existing case changed: `scripts/test/verify.test.ts` "R11.7 audit step › runs npm audit at the high level" (design list); new `S10 audit exception` block in the same file
    - _Requirements: 4.10, 4.11, 5.1, 5.2, 5.3, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 6.1_
  - [x] 4.6 Write and pass the auth dependency allowlist test
    - `scripts/test/workspace.test.ts`: new `S10 R6.2` case that reads `npm ls --all --omit=dev --json amazon-cognito-identity-js -w frontend` and fails on any package outside the R6.2 allowlist
    - _Requirements: 6.2_

- [x] 5. Checkpoint: backend and scaffold pass verify
  - Run `npm run verify` and paste the summary (nine steps), suite counts and coverage line here
  - Record `git diff --stat main -- backend/src/domain backend/src/application/ports backend/src/adapters/dynamodb legacy har docs/reference SPEC.md ARCHITECTURE.md` (empty) and the `BetterProvider.ts` diff (only `bookingUrlTemplate` added)
  - **Note (5, your decision): un-awaited `fc.assert` calls.** In fast-check 5.0.1 `fc.assert` returns a promise even
    for a synchronous property (checked: `fc.assert(fc.property(fc.integer(), x => x < 5))` returns a `Promise` that
    rejects with "Property failed after 1 tests"), so a call that is neither awaited nor returned can lose its failure.
    A TypeScript-AST scan found 96 fast-check `assert` calls; 33 were already awaited (none returned), and 63 in 25
    files were bare statements, every one directly inside an `it` callback (none in helpers; the four
    `backend/test/contract/*.contract.ts` helpers already await theirs inside `async` `it` callbacks). Each of the 63
    became `await fc.assert(...)` and its callback `async` (126 changed lines, nothing else; case names and
    expectations unchanged). Files and the guard: design "Existing tests that change", R27.8.
    Guard: a new source scan, `scripts/test/fcAssert.test.ts` (`S10 R27.8 every fast-check assert is awaited or
    returned`), run by the `unit` step. It parses every `.ts`/`.tsx`/`.mts`/`.cts` file under `backend/`, `frontend/`,
    `infrastructure/`, `packages/` and `scripts/` (skipping `node_modules`, `dist`, `cdk.out`, `coverage`) and fails on
    any `assert` call through a `fast-check` namespace, default or named import that isn't awaited, returned or an
    arrow function's body; it also requires at least 90 calls found, and a self-test case checks the detector on
    inline source. Chosen over `@typescript-eslint/no-floating-promises` because that rule needs a type-aware lint
    run, which D5 keeps off outside `infrastructure/`. Limitation: a helper that returns `fc.assert(...)` passes the
    scan, so its callers must await it (none does this today).
    Affected suites: `npx jest --selectProjects unit -- <the 24 backend and scripts files> scripts/test/fcAssert.test.ts`
    25 suites, 205 tests passed; `npm test -w infrastructure -- --runTestsByPath test/webContent.property.test.ts`
    1 suite, 3 tests passed. No newly awaited property failed.
  - **Recorded (5): `npm run verify`** (exit 0):
    ```
    Verify summary:
      PASS  typecheck                7.8s
      PASS  lint                     9.5s
      PASS  layer-rules              0.8s
      PASS  unit                    12.2s
      PASS  frontend-build           0.6s
      PASS  integration             11.2s
      PASS  infrastructure-tests    42.2s
      PASS  synth                    8.2s
      PASS  audit                    1.7s
    All 9 steps passed.
    ```
    - `unit` (`jest --selectProjects unit frontend --coverage`): 148 suites, 2,399 tests passed, 0 snapshots
      (includes `frontend/test/jestProject.test.tsx`). Coverage: `All files | 100 | 99.55 | 100 | 100` (statements,
      branches, functions, lines); the `backend/src/domain/` threshold holds.
    - `integration`: 9 suites, 126 tests passed. `infrastructure-tests`: 19 suites, 2,117 tests, 7 snapshots passed.
    - `frontend-build`: `vite build` wrote `dist/index.html` (0.32 kB) and `dist/assets/index-BhtuedrM.js`
      (218.38 kB, 68.36 kB gzip). It is only `vite build` so far; `npm audit signatures`, the auth shipped-code check
      and the size check are added by later tasks. Vite warns that `vite.config.ts` uses ESM syntax in a file loaded
      as CommonJS (`configLoader: 'native'` notice); not a failure.
    - `synth`: all seven stacks synthesised. `audit`: only GHSA-wp8c-jm64-5g84 on `parse5`, allowed by the
      exception; "no high or critical advisory outside the exceptions".
  - **Recorded (5): unchanged paths.** `main` and `HEAD` are both `856079b`. `git diff --stat main -- backend/src/domain
    backend/src/application/ports backend/src/adapters/dynamodb legacy har docs/reference SPEC.md ARCHITECTURE.md` is
    empty. `git status` on the same paths shows one untracked file, `docs/reference/CLUBSPARK_PROVIDER_INVESTIGATION.md`
    (29 Dec), which `git diff` doesn't list. It belongs to the S12 ClubSpark investigation (with the untracked
    `.kiro/specs/12-clubspark-provider/` and `backend/test/fixtures/clubspark/`), not to S10; left untouched for you.
  - **Recorded (5): adapters.** `git diff --stat main -- backend/src/adapters` is
    `BetterProvider.ts | 11 +++++++++++` and nothing else (no untracked file under `backend/src/adapters/`). The
    diff adds only `bookingUrlTemplate(venue)` and its doc comment, after `bookingUrl`, which is unchanged:
    ```diff
    +/**
    + * bookingUrl with "{date}" where the date goes, for the SPA to fill in per notification (S10 R2.5). Kept beside
    + * bookingUrl and built the same way, so Property 9 catches the two drifting apart.
    + */
    +export function bookingUrlTemplate(venue: BetterVenue): string {
    +  return (
    +    `https://bookings.better.org.uk/location/${encodeURIComponent(venue.venueSlug)}` +
    +    `/${encodeURIComponent(venue.activitySlug)}/{date}/by-time`
    +  );
    +}
    +
    ```
  - _Requirements: 5.1, 27.1, 27.3, 27.4_

- [x] 6. Build the design tokens and `ui/` components
  - [x] 6.1 Write failing tests for the tokens
    - New `frontend/test/styles/contrast.property.test.ts`: parses `tokens.css` and checks Property 7 for every pair in the design's table, light and dark; a case that `ball` appears in no `color`, `border-color` or `outline-color` declaration under `src/`
    - _Requirements: 21.1, 21.3, 21.4_
  - [x] 6.2 Write the tokens and base styles
    - `src/styles/tokens.css` (`@theme`, light values, dark values under `prefers-color-scheme: dark`), `base.css` (Inter Variable Latin, `font-display: swap`, focus ring, reduced-motion rule, 16 px inputs, safe-area and `dvh` helpers)
    - **Note (6.2, your decision in 6.1): `on-ball`.** Dark `ink` on `ball` is 1.09:1, so text on a ball fill uses a new `on-ball` token, `#0C1B16` in light and dark (14.2:1). Added to the design's Colour tokens table (and the `ball` row's contrast now names `on-ball`) and to R21.1; the 6.1 test checks `on-ball` on `ball`.
    - **Recorded (6.2):** `src/main.tsx` imports `styles/base.css`, which imports `tokens.css` (`@import "tailwindcss" source("..")`, so Tailwind scans only `src/` and never the detector's deliberate `ball` examples in tests). `base.css` declares its own `@font-face` for `inter-latin-wght-normal.woff2` rather than importing fontsource's `wght.css` (seven subsets), plus an Arial/Arimo "Inter Fallback" with Inter's metric overrides. The 16 px input rule and the reduced-motion rule are unlayered so no utility overrides them. `pb-safe`, `pb-safe-<n>` and `pt-safe` are `@utility` helpers; full-height layouts use Tailwind's `min-h-dvh`/`h-dvh`, and `#root` has `min-height: 100dvh`. `index.html` viewport gains `viewport-fit=cover` (R22.2). `npx jest --selectProjects frontend -- frontend/test/styles`: 1 suite, 27 tests passed. `npm run build -w frontend`: one font file (`assets/inter-latin-wght-normal-*.woff2`, 49.08 kB), one CSS file (6.11 kB) with a single `url()`. `npx eslint frontend` passes. No test edited.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.7, 22.2, 22.3, 22.4_
  - [x] 6.3 Write failing component tests for `ui/`
    - One test file per component in the design's inventory: rendering, keyboard and press behaviour, states (`isPending`, disabled, error), `aria-describedby` wiring, live-region politeness for toasts, minimum target sizes as class or style assertions, axe
    - _Requirements: 21.6, 22.5, 23.3, 23.4, 23.6, 23.7_
  - [x] 6.4 Implement the `ui/` components
    - On React Aria Components; no component injects a `<style>` element
    - A shared `expectNoAxeViolations` helper in `frontend/test/` that every component test from here on calls
    - _Requirements: 21.6, 22.5, 23.2, 23.3, 23.4, 23.6, 23.7, 24.6_

- [x] 7. Build start-up and the API client
  - [x] 7.1 Write failing tests for the runtime config and start-up
    - `frontend/test/config/runtimeConfig.test.ts`: valid configs pass; unknown keys, a non-https `apiUrl` (except `http://localhost`), and missing fields fail
    - `frontend/test/app/boot.test.tsx`: a failed or invalid `/config.json` shows the unavailable page with Retry and makes no other request; a good config creates the auth and API clients once; the skeleton shows while loading
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
  - [x] 7.2 Implement the runtime config and start-up
    - `src/config/runtimeConfig.ts`, `src/main.tsx`, `src/app/` providers and shell skeleton; `CognitoAuth` with `tokenRefreshThreshold: 300`
    - **Note (7.2, your decision): `zod` declared by the frontend.** `npm install --save-exact zod@4.6.7 -w frontend` (the version `packages/api-contracts` pins). `git diff package-lock.json` against the lock before the install changes only the `frontend` workspace entry, which gains `"zod": "4.6.7"`; no package was added, because `node_modules/zod` 4.6.7 was already installed and is deduped. Existing case changed: `scripts/test/workspace.test.ts` "R6.4 declares exactly the approved runtime dependencies" (`FRONTEND_RUNTIME_DEPENDENCIES` gains `zod`; case name unchanged). Added to design "Existing tests that change", the design's Validation row, R27.8 and R27.9.
    - **Recorded (7.2): built.**
      - `src/config/runtimeConfig.ts`: `RuntimeConfig`, a `z.strictObject` of four non-empty strings, with `apiUrl` parsed by `new URL` and allowed only as `https:`, or `http:` with hostname exactly `localhost`. `loadRuntimeConfig(fetch)` makes the one `fetch("/config.json", { cache: "no-store" })` call (as a plain function) and rejects on a network error, a non-2xx status, a non-JSON body or a schema failure.
      - `src/config/browserFetch.ts`: the page's fetch for `main.tsx`, a wrapper `(input, init) => fetch(input, init)`. It lives in `config/` because the R5.10 ESLint rule bans `fetch` and `window.fetch` in `main.tsx`.
      - `src/app/Boot.tsx`: `Boot({ fetch, createAuth, createApi, children })`. An attempt counter and a ref keep StrictMode's double effect to one request per attempt. On a good config it calls `createAuth(config)`, then `createApi({ apiUrl, fetch, tokens: auth, onSessionEnded })`, where `onSessionEnded` is `auth.signOut({ global: false })` with its rejection ignored, then `createQueryClient()`, all once and outside render. It renders the children in `QueryClientProvider`, `ApiProvider` and `AuthProvider` with `onSignedOut={() => queryClient.clear()}`. A factory that throws also shows the unavailable page. While loading it renders `AppShell` with a visually hidden "Loading CourtPing" line and an `aria-busy="true"` block of three `Skeleton`s inside `<main id="main">`. On failure it renders `AppShell` with the `<h1>`, a line naming help@courtping.net and an enabled Retry button.
      - Retry goes back to the skeleton instead of showing a pending button. React Aria announces a pending button through its shared live region with `aria-labelledby` pointing at the button. Once the button left the page, that dangling reference failed the next test's axe check (`role-img-alt`). After a failed retry, Retry gets focus again (`autoFocus`).
      - `src/main.tsx`: `<StrictMode><Boot fetch={browserFetch} createAuth={createCognitoAuthService} createApi={(o) => new HttpApi(o)}><App /></Boot></StrictMode>`. `src/app/App.tsx` didn't exist, so a placeholder was created (an `AppShell` with an `<h1>`); 8.4 replaces it.
      - No test edited apart from the `zod` case above.
    - **Recorded (7.2): checks.** `npx jest --selectProjects frontend -- frontend/test/config frontend/test/app/boot.test.tsx`: 2 suites, 44 tests passed. `npx jest --selectProjects unit -- scripts/test/workspace.test.ts`: 51 tests passed. `tsc --noEmit -p frontend` reports only `test/app/routes.test.tsx`'s missing `src/app/routes` (8.4). `npx eslint frontend scripts/test/workspace.test.ts` passes. `depcruise backend/src frontend/src` reports no violation. `npm run build -w frontend` passes: `dist/assets/index-*.js` is 466.86 kB (141.92 kB gzip) with the Auth_Library and HttpApi now in the bundle, plus `passkey-*.js` (2.50 kB) and `BigInteger-*.js` (0.04 kB) chunks the library splits off.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
  - [x] 7.3 Write failing tests for the Http_Api_Client and retry policy
    - `frontend/test/lib/api/HttpApi.test.ts` with a recording `fetch`: URLs from `apiUrl` and `ROUTES`; the Bearer ID token; schema-checked 2xx bodies; a schema failure is an error; `ApiError` from `ErrorResponse` bodies and from API Gateway's `{"message":"Unauthorized"}`; 404 preferences → `null`; one forced refresh and one repeat on 401; the `PUT` body passes `PreferencesBody`
    - `frontend/test/lib/api/retryPolicy.property.test.ts`: Property 5, and the delays 1 s and 3 s within 25 %
    - `frontend/test/lib/api/queries.test.tsx`: stale times 1 h, 60 s and 30 s; focus refetch only for notifications; the infinite query stops at `nextCursor: null`; at most three requests on a cold signed-in load
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7_
  - [x] 7.4 Implement the Api_Client, Http_Api_Client, Fake_Api and query hooks
    - Add the R4.6 threshold for `frontend/src/lib/` to `jest.config.mjs`; from here every `lib/` file needs full coverage
    - **Recorded (7.4, your decision): one test added.** The 7.3 tests left `useApi()`'s missing-provider guard
      (`ApiContext.tsx`) uncovered, so `lib/` statements were 99.03 %. At your request a new block
      `S10 R12 useApi` in `frontend/test/lib/api/queries.test.tsx` checks the "outside an ApiProvider" error; no
      existing case changed. `FakeApi.ts` compiles against the `Api` port unchanged.
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 4.6_

- [x] 8. Build auth and routing
  - [x] 8.1 Write failing tests for the Cognito_Auth_Service
    - `frontend/test/lib/auth/CognitoAuthService.test.ts` with an injected stub `CognitoAuth` instance: each port method calls the library method it wraps; sign-in steps map to the port's own step names; `CONFIRM_SIGN_IN_WITH_TOTP_CODE` and unknown steps map to "unsupported" and abandon the attempt; Cognito error names map to the design's fixed messages and the raw message never surfaces; `signOut({ global: true })`; library `signedOut` and `tokenRefresh_failure` events reach `onChange`; the port's types import nothing from the library
    - **Note (8.1, your decision): error copy.** You approved the fixed message for each `AuthError.code` exactly as in the design's Auth error table. Every port method rejects only with an `AuthError` carrying that message, whichever method failed, and Cognito's own message never reaches it.
    - **Note (8.1, your decision): abandoning an unsupported step.** For every sign-in step other than `DONE`, `CONFIRM_SIGN_UP`, `RESET_PASSWORD` and `CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED`, the adapter resolves "unsupported" and makes no further library call for that attempt: no `confirmSignIn` and no `signOut`, because a `signOut` would also sign out other tabs. The library stores no tokens until a challenge is answered. It keeps the pending challenge in `sessionStorage` (`CognitoSignInState.<clientId>`, 3 minutes) with no public call to drop it, and the next `signIn` clears it. The port's `confirmSignIn` reaches the library only to answer a pending "newPasswordRequired" (design "Auth").
    - _Requirements: 8.7, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.12_
  - [x] 8.2 Implement the Auth_Service port, Cognito_Auth_Service, Fake_Auth_Service and `AuthProvider`
    - **Recorded (8.2): built.** All new files under `frontend/src/lib/auth/`:
      - `AuthService.ts` (the port). It holds the types, `AUTH_ERROR_MESSAGES`, `class AuthError` (`code` and the fixed `message`, no `cause`, so the library's error can't leak through it) and the `AuthService` interface, and it imports nothing.
      - `CognitoAuthService.ts` (the adapter). It takes a `CognitoAuthClient` (`Pick<CognitoAuth, …>` of the 12 wrapped methods) and maps steps, errors and events as in the design. Library errors are mapped only when they are `instanceof CognitoAuthError`, and anything else becomes "unknown". A `fetchAuthSession` rejection named in the library's own authentication-error list, or `UserUnAuthenticatedException`, means no session (`null`). Any other rejection is an `AuthError`, so a network failure is "network". The first name is trimmed and sent as `name` only when it isn't empty.
      - `cognitoAuthConfig.ts`. It exports `cognitoAuthConfig(config)` and `createCognitoAuthService(config)` for `main.tsx` (wired in 7.2). Both take a structural `CognitoPoolConfig` (`userPoolId`, `userPoolClientId`, `region`), because `src/config/runtimeConfig.ts` doesn't exist until 7.2; `RuntimeConfig` fits that type.
      - `AuthProvider.tsx`, with `AuthProvider`, `useAuth()` and `SESSION_ENDED_MESSAGE`:
        - It renders its children at once and checks the session in an effect. `useAuth()` returns `status` ("checking", "signedIn" or "signedOut"), `user` (`{ email }` or null), `sessionEnded`, `service` (the Auth_Service, for the auth and account screens) and `signOut({ global })`.
        - `signedOut` from the library while this tab isn't signing out ends the session with `sessionEnded` true (R9.11). This covers another tab's sign-out, and also start-up's `HttpApi` `onSessionEnded` once 7.2 wires it to `auth.signOut({ global: false })`.
        - On `signedIn` or `refreshFailed`, the provider calls `currentUser()` again. If the user is still there, nothing changes. If the user is gone, the session ends with `sessionEnded` true. If the check itself fails, the provider keeps what it shows, except during the first check, which shows signed out.
        - A check superseded by a later event, a sign-out or an unmount is ignored.
    - **Recorded (8.2): clearing the query cache.** `lib/auth/` may import no package but React (R6.1), and nothing reachable from it may bundle TanStack Query (R6.3), so `AuthProvider` can't call `useQueryClient()`. Instead it takes an optional `onSignedOut` prop, called each time a signed-in session ends (own sign-out, another tab, or an ended session), and start-up (7.2) passes `() => queryClient.clear()` (R9.9, R9.11). `routes.test.tsx` doesn't pass it, which those tests don't need.
    - **Recorded (8.2), for 15.2: a lazily loaded Auth_Service.** `AuthProvider` touches only the port, so 15.2 can pass an `AuthService` whose methods load `cognitoAuthConfig.ts` with `import()` on first use, without changing the provider. It may also want the provider's first check deferred to an idle callback (R30.4). That wasn't built, because nothing needs it before 15.2.
    - **Recorded (8.2): `frontend/test/fakes/FakeAuthService.ts`.** It takes `new FakeAuthService()` (no session) or `new FakeAuthService({ signedInAs })`. Its fields are `user`, `signInStep`, `confirmSignInStep` and `autoSignIn`, and its helpers are `calls` and `callsTo` (no passwords recorded), `failNext(method, error?, times?)`, `emit(change)`, `endSessionElsewhere()` and `listenerCount`. Like the library, it reports `signedIn` after a successful sign-in or auto sign-in and `signedOut` after `signOut`.
    - **Recorded (8.2, your decision): two test files added.** After the implementation, coverage of `lib/auth/` was 48 %. `AuthProvider.tsx` is rendered only by `routes.test.tsx`, which can't load before 8.4, and nothing called `createCognitoAuthService()`. At your request, two new files were added and no existing case changed. `frontend/test/lib/auth/AuthProvider.test.tsx` (17 tests, StrictMode, one axe check) covers the session check, both sign-outs and a failed one, another tab's sign-out, `refreshFailed` with and without a session and with a failing re-check, a sign-in clearing the message, and the `useAuth()` guard. `frontend/test/lib/auth/cognitoAuthConfig.test.ts` (2 tests) covers the exact config and that the factory gives a `CognitoAuthService` with no session.
    - **Recorded (8.2): checks.** `npx jest --selectProjects frontend -- frontend/test/lib/auth`: 3 suites, 94 tests passed. `npx jest --selectProjects unit frontend --coverage`: 190 suites passed and 4 failed, 2,818 tests passed. Coverage is `All files | 100 | 99.69 | 100 | 100`, with `frontend/src/lib/auth` and `frontend/src/lib/api` at 100 on all four measures and no threshold failure. The 4 failing suites fail only on missing modules from later tasks: `test/config/runtimeConfig.test.ts` (`src/config/runtimeConfig`, 7.2), `test/app/boot.test.tsx` (`src/app/Boot`, 7.2), `test/app/routes.test.tsx` (`src/app/routes`, 8.4) and `test/app/redirect.property.test.ts` (`src/app/redirect`, 8.4). `tsc --noEmit -p frontend` reports only those 5 missing-module errors in the same 4 files, so the rest of `boot.test.tsx` and `routes.test.tsx` type-checks against the new files. `npx eslint frontend` passes. `depcruise backend/src frontend/src` reports no violation (175 modules).
    - _Requirements: 8.7, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 6.1_
  - [x] 8.3 Write failing tests for routing and redirects
    - `frontend/test/app/redirect.property.test.ts`: Property 6
    - `frontend/test/app/routes.test.tsx`: every route in R13.1 exists and none contains `.`; `/` is the Landing_Page for everyone and goes to `/home` after the session check for a Signed_In_User; protected routes (including `/home`) go to `/sign-in?next=`; auth routes go to `/home` when signed in; the first-run redirects of R13.6; `document.title` and focus on route change; the three navigation layouts at 375, 800 and 1280 px widths (via `matchMedia` stubs); lazy route chunks
    - **Note (8.3, your decision): R13.4 rejects control characters.** As first written, Property 6 let `"/\t/evil.com"` through. The URL parser strips tab, LF and CR, so that string resolves to `https://evil.com/`, and React Router 8.5.5 falls back to `window.location.assign` when `pushState` throws for a cross-origin URL (`lib/router/history.js`). R13.4 and design Property 6 now also send any `next` holding U+0000 to U+001F or U+007F to `/home`. The property also checks that `new URL(target, "https://courtping.net").origin` is always the app's origin.
    - **Recorded (8.3):** new `frontend/test/support/viewport.ts` (`stubViewport`, `setViewportWidth`, `restoreViewport`), a `matchMedia` stub for `min-width`/`max-width` queries. Tests fail only because `src/app/redirect.ts`, `src/app/routes.tsx`, `src/lib/auth/AuthProvider.tsx` and `test/fakes/FakeAuthService.ts` don't exist yet. Against a temporary reference `redirectTarget` (deleted afterwards), all 17 redirect tests passed.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9_
  - [x] 8.4 Implement the router, guards, layouts and navigation
    - **Note (8.4): mechanical test-setup change.** `frontend/test/jest/setupEnvironment.cjs` gains a `Request` polyfill. React Router's data router builds a `Request` for every navigation, and jsdom has none. The polyfill takes Node's `Request` from Node's own context (`vm.runInThisContext`) and subclasses it so the `AbortSignal` of jsdom's `AbortController`, which React Router passes, is bridged to a Node signal that aborts with it. Node's `Request` accepts only its own signals. No test case changed.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9_
  - [x] 8.5 Write failing tests for the auth screens
    - Every form: a failed submit shows an error summary at the top and moves focus to it (R23.5)
    - Sign-up (fields and `autocomplete`, optional first name, live password checklist, `signUp` with auto sign-in), confirm (numeric one-time-code input, resend, auto sign-in to `/setup`, the R8.6 fallback), sign-in (each R9 step and message, `next`), new password required, forgot and reset password (same message either way), the unsupported-step message, each Cognito error's fixed message; axe on each screen
    - **Recorded (8.5): the contract for 8.6.** Five new files under `frontend/test/features/auth/` (`SignUpScreen`, `ConfirmScreen`, `SignInScreen`, `ForgotPasswordScreen`, `ResetPasswordScreen` `.test.tsx`, 58 tests) and a helper, `authScreens.tsx`, which renders `routes` in a memory router with the `routes.test.tsx` provider stack, so flows end where the real guards send them. The labels, buttons and copy the screens must use are its constants:
      - Fields: "Email" (`autocomplete="email"`, on every screen, filled in when arriving from another auth screen), "Password", "First name (optional)" (not required), "Code" (`CodeField`), "New password" (`PasswordField` with `showRules`). Buttons: "Sign in", "Create account", "Confirm", "Send a new code", "Set new password", "Send code", "Reset password".
      - Validation messages, beside the field (`aria-invalid`, linked by `aria-describedby`) and in the summary: "Enter your email address", "Enter your password", "Choose a password that meets every rule" (any new password failing `PASSWORD_RULES`), "Enter the code from the email". The first name is never invalid.
      - Error summary (R23.5): after any failed submit (validation, an `AuthError`, a non-`AuthError` shown as the `unknown` message, or the unsupported step), exactly one `role="alert"` holds every message, sits after the `<h1>` and before the form's first input, and has focus, including on a second failed submit.
      - Flows: sign-up goes to `/confirm`; a confirmed code with auto sign-in ends on `/setup` without `signIn`, and without it on `/sign-in` with the email filled in and "Your email is confirmed. Please sign in." as a `role="status"` notice; resend shows a status containing "new code". Sign-in `done` ends at `redirectTarget(next)`; `confirmSignUp` calls `resendCode` and goes to `/confirm`; `resetPassword` calls `resetPassword` and goes to `/reset-password`; `newPasswordRequired` stays on `/sign-in` and swaps the password field for "New password"; `unsupported` (from `signIn` or `confirmSignIn`) shows the R9.6 message. Forgot password goes to `/reset-password` with a status containing "code" that is identical when `resetPassword` rejects with `incorrectCredentials`; other errors stay put. Reset goes to `/sign-in` with "Password changed. Please sign in."; on an error it keeps the email and code and empties the new password (R10.4).
      - Before an axe check, no button may have announced itself pending and then left the page: React Aria's pending `Button` puts a `role="img"` message in its live announcer labelled by the button's ID for 7 s, which dangles once the screen navigates away (`role-img-alt`). The helper empties the announcer between tests; within a test such a message still fails.
    - **Recorded (8.5): checks.** Against the placeholders, all 58 tests fail, each because a field or button is missing ("Unable to find a label with the text of: Email" in 51). Against a temporary reference implementation of the five screens (deleted afterwards; the placeholders were restored unchanged), all 58 passed, and `routes.test.tsx` still passed alongside them (112 tests). With `isPending` on the submit buttons, the reference failed 3 axe checks after navigation (above). `tsc --noEmit -p frontend` and `npx eslint frontend/test/features/auth` pass.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 10.1, 10.2, 10.4, 23.5_
  - [x] 8.6 Implement the auth screens
    - **Recorded (8.6): built.** The five screens under `frontend/src/features/auth/` replace the placeholders and use the Auth_Service only through `useAuth().service`. Two shared files: `authForm.ts` (validation copy and checks, `messageOf`, which takes the copy from `AUTH_ERROR_MESSAGES` by `AuthError.code` and gives anything else the `unknown` message, `startReset`, `useFormFailure`, `useSubmitting`) and `AuthPage.tsx` (the 400 px column with the `<h1>`, an info notice, then the error summary, a `danger` `Alert` with `focusOnMount` keyed by attempt number; plus `AuthForm` with `noValidate`, `SubmitButton`, `TextLink` and `useArrivalState`, which reads `{ email, notice }` from the history state). A Cognito failure empties the password fields and keeps everything else; a validation failure keeps everything.
    - **Recorded (8.6): no `isPending` on any auth button.** `SubmitButton` shows an `aria-hidden` spinner while the request runs, and `useSubmitting` ignores a second press. "Send a new code" doesn't navigate, but it has no pending state either, because a confirm within 7 s of it would leave the same dangling announcement.
    - **Recorded (8.6): `app/guards.tsx`.** `SignInState` is now `{ email?, notice? }`. `RequireSignedOut` gains `useChooseSignedInTarget()`: the guard redirects as soon as the session appears, which unmounts the screen before it can navigate, so `ConfirmScreen` chooses `/setup` before it calls `confirmSignUp` (R8.5). The choice applies only on the location key where it was made, so a Signed_In_User who opens an auth route later still goes to `next` or `/home` (R13.5). Sign-in `done` keeps the guard's `redirectTarget(next)`.
    - **Recorded (8.6): flows.** Sign-up goes to `/confirm` with the email. Confirm without auto sign-in goes to `/sign-in` (replace) with the email and R8.6's notice. Resend shows "We've sent a new code to <email>." On sign-in, `confirmSignUp` resends and goes to `/confirm`. `resetPassword` starts a reset and goes to `/reset-password`. `newPasswordRequired` swaps in "New password" (autofocused, with a hidden `username` input for password managers). `unsupported` from either call returns to the password form with the R9.6 message. Forgot password treats `incorrectCredentials` as sent and passes `/reset-password` the same notice either way. A successful reset goes to `/sign-in` (replace) with the email and "Password changed. Please sign in."
    - **Recorded (8.6): checks.** `npx jest --selectProjects frontend -- frontend/test/features/auth frontend/test/app`: 8 suites, 142 tests passed, with no console warnings. `npx jest --selectProjects frontend`: 53 suites, 614 tests passed. `tsc --noEmit -p frontend`, `npm run lint` and `depcruise backend/src frontend/src` (216 modules, no violation) pass. `npm run build -w frontend` passes, and each auth screen is its own lazy chunk (1.1 to 2.4 kB, plus a shared `AuthPage` chunk of 9.5 kB). No test edited.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 10.1, 10.2, 10.4_

- [x] 9. Build the alerts editor model
  - [x] 9.1 Write failing unit tests for the model
    - `frontend/test/features/alerts/model/*.test.ts`: `fromResponse` mode choice (R15.2), Sunday = 0 with Monday-first display order, `normalise` examples (10–12 + 12–14 → 10–14), `courtHours` examples (3 courts × weekday evenings = 60), each `validate` problem, `toBody` order, the three presets
    - _Requirements: 15.1, 15.2, 15.5, 15.7, 15.8_
  - [x] 9.2 Write failing property tests for the model
    - Property 1 (`normalise`), Property 2 (round trip, generating responses that `Preferences.restore` accepts) and Property 3 (agreement with `Preferences.create`, imported from `backend/src/domain` in the test only, with the catalogue courts and limits 10 and 50)
    - _Requirements: 15.3, 15.4, 15.6_
  - [x] 9.3 Implement the model
    - Pure functions under `src/features/alerts/model/`; the 9.1 and 9.2 tests pass; add the R4.6 threshold for `frontend/src/features/*/model/` to `jest.config.mjs`
    - **Recorded (9.3):** eight files under `frontend/src/features/alerts/model/`, importing only `@tennis/api-contracts` and each other: `editorState.ts` (`Day`, `HourRange`, `EditorState`, `DAYS`, `DISPLAY_DAYS`), `normalise.ts`, `times.ts` (the current mode's normalised ranges per day, shared by `courtHours`, `validate` and `toBody`), `courtHours.ts`, `validate.ts` (`Problem`), `toBody.ts`, `fromResponse.ts`, `presets.ts` (`PRESETS`, `applyPreset`). No test edited.
    - **Recorded (9.3): design brought in line with the 9.1 tests.** design "Alerts editor model" now has `validate(state, courts, limits)` (R15.5's signature) and a table of the `Problem` codes in their order (`noCourts`, `unknownCourt` with `courtId`, `tooManyCourts` with `count`/`max`, `noTimes`, `tooManyCourtHours` with `courtHours`/`max`). It also records two choices the tests leave open: `tooManyCourtHours` is reported alongside other problems (the domain counts rows only when all else is valid, but the verdict is the same), and `fromResponse` fills the hidden mode from the stored days (`perDay` mirrors a `same` range; in `perDay` mode the day toggles are the days with times and the range is 18–22). The folder layout lists `times` and `presets`.
    - **Recorded (9.3): threshold.** `jest.config.mjs` gains `"./frontend/src/features/*/model/**/*.{ts,tsx}"` at 100 % lines, functions and statements and 95 % branches. A folder key with `*` doesn't work: Jest treats a key it can't prefix-match as a glob and `glob.sync` of a folder pattern returns folders, so the run fails with "Coverage data … was not found". A file glob is checked file by file, so each model file meets the bar on its own and a later feature's `model/` is covered with no new key. All eight files are at 100 % on every measure.
    - **Recorded (9.3): checks.** `npx jest --selectProjects frontend -- frontend/test/features/alerts/model`: 10 suites, 46 tests passed. `npx jest --selectProjects unit frontend --coverage`: 162 suites, 2,552 tests passed, exit 0, no threshold error (`All files | 100 | 99.64 | 100 | 100`). `tsc --noEmit -p frontend`, `npx eslint frontend` and `npx depcruise backend/src frontend/src --config .dependency-cruiser.cjs` (141 modules, no violation) pass.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 4.6_

- [x] 10. Build the alerts editor screen
  - [x] 10.1 Write failing component tests
    - Court cards from `GET /courts` in order; the segmented control and both modes; From and To options and the To-after-From rule; merge with a polite announcement; meter styles below 45, 45 to 50 and above 50 with the message; Save disabled when invalid or unchanged; save pending, cache update and "Saved" toast; a 400 keeps edits and lists `details`; the discard guard on navigation and `beforeunload`; "Times are UK time" under a non-London zone; "Includes sessions starting up to …"; the courts error with Retry; axe
    - **Recorded (10.1):** new `frontend/test/features/alerts/AlertsScreen.test.tsx` (18 cases, `R16.1` to `R16.11` blocks) renders `routes` at `/alerts` in a memory router with `routes.test.tsx`'s provider stack, and new `frontend/test/features/alerts/editorQueries.ts` finds the court picker, times editor and meter by role and name so 11.1 can reuse it. No ToastProvider is added by the test, so 10.2 puts it inside the route tree (for example `RootLayout`). The device zone is set by stubbing `Intl.DateTimeFormat.prototype.resolvedOptions` (only for formatters that resolve to the real device zone), not `TZ`, so 10.2 reads `Intl.DateTimeFormat().resolvedOptions().timeZone` at render time. The courts-error case keeps the app's retry decisions and sets only `retryDelay: 0` on `["courts"]`. `afterEach` empties React Aria's live-announcer logs, as `frontend/test/features/auth/authScreens.tsx` does. Every case fails against the placeholder screen (17 on the missing "Courts" group, 1 on the missing Retry). All 18 passed, with no `act` warnings, against a throwaway reference screen that was then deleted, leaving the placeholder byte-identical. `tsc --noEmit -p frontend` and `eslint` on both files pass. No existing test changed.
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.10, 16.11_
  - [x] 10.2 Implement the alerts editor components and screen
    - **Recorded (10.2): built.** `src/app/RootLayout.tsx` wraps the `Outlet` in `ToastProvider` (inside React Aria's `RouterProvider`), so toasts outlive the screen that raised them. Under `src/features/alerts/`: `AlertsScreen.tsx` (draft `EditorState` plus the preferences it started from; Save needs a difference, compared with courts as a set, and no `validate` problem; `useMutation` writes the response with `setQueryData` and shows "Saved"; a 400 lists `details` in a danger `Alert` inside the Save_Bar, before the button; other failures, after their retries, get an error toast with Retry; `useBlocker` plus `ConfirmDialog`; a `beforeunload` listener only while unsaved), `edits.ts` (what each control does to the state: To moves past a new From, per-day edits normalise the day and report a merge, "Add time" picks a free non-touching hour or the same-times range on an empty day) and `components/`: `CourtPicker`, `TimesEditor` (segmented control, same-times and per-day views, polite merge announcement, "Times are UK time", "Includes sessions starting up to …"), `TimePresets`, `CourtHoursMeter` (warning from 90 % of the cap, 45 at 50), `CourtsUnavailable`, `WeekPreview` (desktop summary) and `labels.ts`. `model/` unchanged. No test edited.
    - **Recorded (10.2), for 11.2: reuse without a cross-feature import.** The parts stay in `features/alerts/components/` and take plain props (`state`, `onChange`, `problems`, `courts`/`limits`, `onRetry`); none reads a query. `SetupScreen` should declare the parts and model functions it needs as its own props interface, and `app/routes.tsx` should pass the alerts ones in (R5.8), since even a type-only import from `features/alerts/` breaks the layer rule.
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.10, 16.11_

- [x] 11. Build the first-run setup
  - [x] 11.1 Write failing component tests
    - Three steps with indicator, Back and Next; Next blocked by that step's problems; finishing saves with `active` true and lands on Home with the toast; a failed save stays on review; axe
    - **Recorded (11.1): the contract for 11.2.** New `frontend/test/features/setup/SetupScreen.test.tsx` (10 cases: 9 in `R14.1` to `R14.5` blocks and 1 `R16.11` case for the courts step) renders `routes` at `/setup` for a signed-in first-run user with `routes.test.tsx`'s provider stack and reuses `../alerts/editorQueries.ts` read-only. The screen must provide:
      - The `<h1>` "Set up alerts". A step indicator: a list named "Setup steps" with three items whose text includes "Courts", "Times" and "Review", in that order; exactly one item, the current step's, has `aria-current="step"`. Steps stay on `/setup`.
      - Buttons "Back" (absent or disabled on the courts step) and "Next"; on the review step "Next" gives way to "Turn on alerts".
      - Courts step: the court picker only. Times step: the times editor, "Quick picks" and the "Court-hours" meter, no court picker. Review step: neither, and it names the chosen courts only (the times summary's format is 11.2's choice). Back and Next keep every choice.
      - Next from a step with one of its own problems leaves the user there, with the message on screen after the press ("Pick at least one court", "Pick at least one day", or the meter's message); disabling Next or showing the message on press are both accepted. Courts problems belong to the courts step; `noTimes` and `tooManyCourtHours` to the times step, so the courts step moves on with no times.
      - "Turn on alerts" sends one `PUT` with the chosen courts, Monday to Friday 18–22 and `active` true, writes the response into `["preferences"]` and lands on `/home` with the polite toast "Alerts on. We'll email you when a court opens up." A 400 isn't retried and lists `details` in a `role="alert"` before "Turn on alerts"; a 5xx after its two retries gives an assertive error toast with Retry, whose Retry finishes the setup; a 429 gives "CourtPing is busy. Try again in a moment."; each stays on review with nothing cached. The R16.11 case is the editor's courts error with Retry, on the courts step, which doesn't move on.
    - **Recorded (11.1): checks.** Against the placeholder all 10 cases fail: 9 on the missing "Courts" group and 1 on the missing Retry. Against a throwaway reference screen (under `frontend/test/features/setup/`, mocked in through a temporary copy of the test file; both deleted afterwards, `SetupScreen.tsx` never touched) all 10 passed with no console warnings. With `isPending` on "Turn on alerts", the 429 case failed axe (`role-img-alt`, React Aria's pending announcement), the 8.6 finding, so 11.2 should leave `isPending` off that button. `tsc --noEmit -p frontend` and `npx eslint frontend/test/features/setup` pass. No existing test changed.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5_
  - [x] 11.2 Implement the Setup_Flow
    - Reuses the 10.2 components; no feature imports another feature's folder (shared pieces move to `app/` composition or stay in `features/alerts/` and are passed in)
    - **Recorded (11.2): built.** `src/features/setup/SetupScreen.tsx` imports nothing from `features/alerts/`, not even a type. It declares `SetupParts<S, P>`: the first-run state, `setCourts`, `validate`, `toBody`, `dayNames`, `rangeLabel` and the `CourtPicker`, `TimesEditor`, `TimePresets`, `CourtHoursMeter` and `CourtsUnavailable` components, generic over the editor state and problem types. It also spells out the five problem codes with the step that owns each one (courts: `noCourts`, `unknownCourt`, `tooManyCourts`; times: `noTimes`, `tooManyCourtHours`), so a new code in the alerts model fails to compile until a step owns it. New `src/app/setupRoute.tsx` passes the alerts parts in, with a first-run state that has no courts and no days (range 18–22). The `/setup` entry in `app/routes.tsx` now lazy-loads `./setupRoute`. The screen has one draft across the steps and a "Setup steps" `<ol>` with `aria-current="step"`. A step's problems show only after Next is pressed there; a blocked Next focuses the first `aria-invalid` field, and a step change focuses the step's `<h2>`. "Turn on alerts" has no `isPending`, so a second press during a save is ignored in code. It re-checks every step, then saves `toBody` with `active: true`, writes the response with `setQueryData` before `navigate("/home", { replace: true })`, and shows the success toast. A 400 lists `details` in a danger `Alert` before the button; other failures get AlertsScreen's error toast with Retry (429 "CourtPing is busy…"). The review lists the chosen court names and the times as lines such as "Monday to Friday: 18:00 to 22:00". No test edited.
    - **Recorded (11.2): checks.** `npx jest --selectProjects frontend --forceExit -- frontend/test/features/setup frontend/test/features/alerts frontend/test/app`: 15 suites, 158 tests passed (setup 10/10, no console warnings). `npx eslint frontend` is clean. `npx depcruise backend/src frontend/src --config .dependency-cruiser.cjs` reports no violation (218 modules). `tsc --noEmit -p frontend` fails only on 14.2's missing `src/content/landing` (`test/content/landing.drift.test.ts`, `test/features/landing/LandingPage.test.tsx`).
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 5.8_

- [x] 12. Build Home and pause
  - [x] 12.1 Write failing component tests
    - The status card on and paused (RI1 wording); optimistic pause with rollback and error toast; the heatmap table headers and watched cells; the latest notification or empty state; the 30-day count and "20+" (RI2); the share button with `navigator.share` and with the copy-link fallback (R17.8); `/home?pause=1` asks, pauses on confirm and clears the parameter, and does nothing when already paused; the bounced banner; axe
    - **Recorded (12.1):** new `frontend/test/features/home/HomeScreen.test.tsx` (18 cases, `R17.1` to `R17.8` and `R18.5` blocks) renders `routes` at `/home` in a memory router with `routes.test.tsx`'s provider stack; `holdSaves` and the announcer clean-up are copied from `AlertsScreen.test.tsx`, `textMatcher` is imported read-only from `alerts/editorQueries.ts`. Contract for 12.2 (also in the file's header): the status card is a region named "Alerts on"/"Alerts paused" with `data-tone="on"`/`"paused"`, holding the page's one switch (name starting "Alerts", checked while active), "2 courts", "16 court-hours", the court names, an "Edit alerts" link and, when paused, "Your choices are saved." and a "Resume" button; the heatmap is `WeekHeatmap` captioned "Your week" with ascending rows covering every watched hour; a region "Latest alert" with "Sat 4 Jul", "21:58", "3 slots", `Book on Better…` links (absolute `href`, `target="_blank"`, `rel="noopener noreferrer"`) for slots dated today or later, "See all" → `/history`, or an empty state headed "No alerts yet"; "<n> alerts in the last 30 days" or "20+ …" from the first page only; "Know someone who plays?" with "Share CourtPing" (fallback may be "Copy link"), sharing or copying `https://courtping.net/` with a polite "Link copied" toast; `?pause=1` opens alert dialog "Pause alerts?" with a confirm button starting "Pause"; the rollback's error toast is assertive and mentions pausing; the bounced banner uses the ID token's email. Mutation retries are kept, with `retryDelay: 0` set on the client's mutation defaults. Every case fails against the placeholder (16 on the missing status region, 2 on the missing dialog). All 18 passed three times with no `act` warning against a throwaway reference screen (mocked in through a temporary test copy under `test/features/home/`, both deleted; `src/` untouched), and each of five deliberate faults in it (no rollback, "20+" ignoring age, banner from the stored email, UTC time, pausing without asking) failed the matching case. Found on the way: a React Aria `Link`/`LinkButton` with an absolute `https://` href goes through RootLayout's `useHref` and comes out as `/home/https:/…`, so booking links need a plain `<a>` or a `useHref` that passes absolute URLs through (affects 13.2 too). `tsc --noEmit -p frontend` and `eslint` pass. No existing test changed.
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 18.5_
  - [x] 12.2 Implement Home
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 18.5_
    - **Recorded (12.2):** `features/home/HomeScreen.tsx` replaces the placeholder. Court_Hours reaches it as a `courtHours` prop from new `app/homeRoute.tsx` (`courtHours(fromResponse(preferences))` from the alerts model, so Home and the editor count alike without a cross-feature import); `routes.tsx` now mounts `HomeRoute` (import and `Component` only). Pause is optimistic: the click writes `active` into the preferences cache, then a mutation (scope `preferences`, default retries) PUTs the stored courts and windows; after the retries fail it puts the cache back and raises an assertive toast "Alerts weren't paused…" with Retry. No `isPending` on Home's buttons. `?pause=1` shows the dialog only while alerts are on; either answer, and any later toggle, clears the parameter (replace). The `ConfirmDialog` is `React.lazy`, mounted once the parameter is seen: it brought in React Aria's modal code (12.25 kB gzip `Modal-*.js` chunk), which put the main chunk at 201.90 kB gzip. Booking links are plain `<a>` with History's `bookingUrl` check copied (features can't share it). The 30-day count uses `PAGE_SIZE = 20` (S07's page size) for "full". Share: "Share CourtPing" with `navigator.share`, otherwise a "Copy link" button using `navigator.clipboard.writeText` and a polite "Link copied" toast. `RootLayout.tsx`'s `useAppHref` (from the timed-out attempt) checked and kept: scheme or `//` hrefs pass through unchanged, and `navigate` sends cross-origin ones to the browser. Checks (each Jest run under `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`; none hung): `test/features/home` 18/18 passed; `test/app` and `test/features/history` 4 suites, 93 passed, but `routes.test.tsx` now logs 3 "update to Home … not wrapped in act" warnings: its cases end on `/home` before Home's notifications and courts reads land (test-side, not changed here). `tsc --noEmit -p frontend` errors only in 14.1's landing tests (missing `src/content/landing`); `npx eslint frontend` and depcruise (219 modules) pass. `npm run build -w frontend`: main `index-*.js` 618.64 kB, **190.07 kB gzip** (182.43 kB with the placeholder). Whole frontend project once: 61 suites, 57 passed; 789 tests, 769 passed; the failures are `account/AccountScreen`, `landing/LandingPage`, `landing/PublicFooter` and `content/landing.drift` (other in-progress tasks). No test changed.

- [x] 13. Build History
  - [x] 13.1 Write failing tests
    - `frontend/test/lib/format/london.property.test.ts`: Property 4, run with `TZ` set per case through `Intl.DateTimeFormat` options, plus fixed cases on 29 March 2026 and 25 October 2026
    - `frontend/test/features/history/*.test.tsx`: day headings; card contents; booking links only for today or later, built from the template, `rel="noopener noreferrer"`, and none when the URL doesn't start with `https://bookings.better.org.uk/`; badges for `bounced` and `failed`; the bounced banner; "Load more" and no scroll loading; axe
    - **Recorded (13.1):** new `frontend/test/lib/format/london.property.test.ts` (Property 4 plus fixed cases on 29 March and 25 October 2026 and a year end, each under Europe/London, UTC, America/Los_Angeles and Pacific/Auckland) and `deviceTimeZone.ts`, which makes zone-less `Intl.DateTimeFormat`, `toLocale*String` and Date's local getters answer for the case's zone (Jest can't change `TZ` per test file). Each zone also imports its own copy of `london.ts` under that zone (`jest.isolateModules`), so a formatter built at import time is caught too. Contract for 13.2, `src/lib/format/london.ts`: `londonDate(instant)` → `YYYY-MM-DD`; `formatTime(instant)` → `HH:mm` (`00:00`, never `24:00`); `formatDateTime(instant)` → `Sat 2 Jan, 14:00`; `formatDate(isoDate)` → `Sat 2 Jan`; `formatDayHeading(isoDate, now)` → `Today`, `Yesterday` or `formatDate`; `isTodayOrLater(isoDate, now)`. Fixed cases avoid September (en-GB ICU writes `Sept`).
    - **Recorded (13.1):** new `frontend/test/features/history/HistoryScreen.test.tsx` (9 cases, `R18.1` to `R18.7`). Only `Date` is faked (every timer real), with now at 23:30 UTC on 1 April 2026 (00:30 BST on 2 April). Contract for 13.2: day headings are the screen's only `<h2>`s; one `<article>` per notification with the London send time, `<n> slot(s)` from `slotCount` and the status as its own text (`Sent`, `Not delivered` as a Badge, `Bounced` as a danger Badge); the card's only lists are one per court, named by the court's name, one item per slot with its date and start time; a link named `Book on Better…` per slot dated today or later, with the template's URL, `target="_blank"` and `rel="noopener noreferrer"`; a status or alert banner `Alert emails to <email> are bouncing.` between the `<h1>` and the first heading, with the Auth_Service user's email; a `Load more` button; nothing loads on scroll or intersection. **For 13.2:** `RootLayout` hands React Router's `useHref` to React Aria's `RouterProvider`, which turns an absolute `https://` href into `/history/https:/…`, so a `LinkButton` booking link fails the href checks until that `useHref` leaves absolute URLs alone (or the link bypasses it).
    - **Recorded (13.1): checks.** Against the placeholder screen and no `london.ts`, all 9 History cases fail (`Unable to find role="article"`) and the formatter suite fails to load (`Cannot find module`). Against throwaway references, deleted afterwards (placeholder restored byte-identical, `src/lib/format/` removed), all 117 formatter cases and 9 History cases passed with no `act` warnings, and `london.ts` was at 100 % on every coverage measure. Mutants each caught: a zone-less formatter built at import time, one built per call, `getDate`-style local getters, a calendar date formatted in the device zone, "today" from UTC, no host check, loading on scroll. `tsc --noEmit -p frontend` reports only the missing `src/lib/format/london`; `eslint` on both folders passes. No existing test changed.
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8_
  - [x] 13.2 Implement the London formatting and History
    - **Recorded (13.2): built.** A first attempt timed out after writing both files; this retry reviewed them against the 13.1 contract and R18 and changed nothing, because both were complete and every check below passes.
      - `src/lib/format/london.ts`: three `en-GB` formatters built once at import, each with `timeZone: "Europe/London"`. A date-parts formatter gives `londonDate` as `YYYY-MM-DD` from `formatToParts`. An `HH:mm` formatter uses `hourCycle: "h23"`, so midnight is `00:00`. A `ddd d MMM` formatter gives `formatDate` (noon UTC on the ISO date, which is that same date in London on GMT or BST) and the day part of `formatDateTime`. `formatDayHeading` compares against `londonDate(now)` and the day before it, and `isTodayOrLater` compares ISO strings. No Date local getter is used.
      - `src/features/history/HistoryScreen.tsx` (already lazy-loaded by `app/routes.tsx` under `screenHandle("History")`). The pages are joined and then grouped by London send date, so a day split across pages keeps one `<h2>`. Each notification is a `Card as="article"` with the London send time, "<n> slot(s)" from `slotCount`, and "Sent" as text, a warning `Badge` "Not delivered" for `failed`, or a danger `Badge` "Bounced" for `bounced`. Slots go in one `<ul aria-labelledby>` per court, named from `GET /courts` (or by court ID when the catalogue can't be read). Each slot shows `formatDate` and its start time. A slot dated today or later in London gets a plain `<a>` "Book on Better", styled with `buttonClasses("secondary")`, with `target="_blank"` and `rel="noopener noreferrer"`. The URL is the template with `{date}` replaced, and the link is left out unless the URL starts with `https://bookings.better.org.uk/`. When the newest notification is `bounced`, a warning `Alert` (`role="status"`) "Alert emails to <email> are bouncing." takes the email from `useAuth().user`. The screen also has "Load more" while `hasNextPage` (no observer or scroll listener), a skeleton, a load error with Retry, a "No alerts yet" empty state, a load-more error and "Times are UK time." off-London.
      - Booking links are plain anchors, so History doesn't depend on `RootLayout`. `RootLayout.tsx` already passes absolute hrefs through (`useAppHref`, from the 12.2 work). Not touched here.
      - No test edited.
    - **Recorded (13.2): checks.** `timeout`/`gtimeout` aren't installed, so each Jest run was wrapped in `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`. None hung. `npx jest --selectProjects frontend -- frontend/test/lib/format`: 1 suite, 117 tests passed. `-- frontend/test/features/history`: 9 passed. `-- frontend/test/app frontend/test/features/history`: 4 suites, 93 tests passed, with no console warning. `npx eslint frontend` passes. `npx depcruise backend/src frontend/src --config .dependency-cruiser.cjs`: 218 modules, no violation. `tsc --noEmit -p frontend` fails only in 14.1's `test/content/landing.drift.test.ts` and `test/features/landing/LandingPage.test.tsx` (missing `src/content/landing`, 14.2). `npx jest --selectProjects unit frontend --coverage` (once): 208 suites, 203 passed; 3,184 tests, 3,146 passed. No threshold error; `All files | 100 | 99.7 | 100 | 100`, with `london.ts` at 100 % on every measure. The 5 failing suites belong to in-progress tasks: `features/home/HomeScreen.test.tsx` (12.2), `features/account/AccountScreen.test.tsx`, `features/landing/LandingPage.test.tsx`, `features/landing/PublicFooter.test.tsx` and `content/landing.drift.test.ts` (14.2).
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8_

- [x] 14. Build the Account page and the Landing_Page
  - [x] 14.1 Write failing component tests
    - Account: email from the token, change password with toast and error handling, sign out, sign out everywhere with confirmation, the Support_Address `mailto:` link, and no deletion, email change or two-step controls; the footer's Support_Address on the Landing_Page and auth screens
    - Landing: the R20.1 sections in order, the promise text, both links; one `<h1>` and headings in order; title and description lengths; the footer's independence line and no Better logo; no prices; the JSON-LD objects; no Api_Client call
    - New `frontend/test/content/landing.drift.test.ts`: the court list equals the backend catalogue (test-only import of `backend/src/domain/courts/courts.ts`), and every fact in `landing.ts` has a source and a checked date
    - **Recorded (14.1): the contract for 14.2.** Four new files with 43 cases (15 Account, 6 footer, 16 landing, 6 drift); no existing test or shared helper changed:
      - `frontend/test/features/account/AccountScreen.test.tsx` renders `routes` at `/account` with Boot's provider stack, including `onSignedOut={() => queryClient.clear()}`, and a cache seeded with preferences and courts. Fields "Current password" (`current-password`) and "New password" (`new-password`); buttons "Change password", "Sign out", "Sign out everywhere"; validation "Enter your current password" and the auth screens' "Choose a password that meets every rule", in the R23.5 summary (`expectErrorSummary` from `authScreens.tsx`, read-only). Success calls `updatePassword({ oldPassword, newPassword })`, shows the polite toast "Password changed", empties both fields and stays signed in. An `AuthError` or any other error shows its `AUTH_ERROR_MESSAGES` text in the summary and empties both fields. The email shown is `useAuth().user.email`, which differs from the API's. "Sign out everywhere" opens the alert dialog "Sign out everywhere?", whose confirm button has the same name; Cancel signs nobody out. Both sign-outs must end on `/` with no query string and the Landing_Page `<h1>`, with an empty query cache and no session-ended notice. A failed sign-out stays on `/account`, keeps the session and shows the fixed message in a `role="alert"` or an assertive region. `help@courtping.net` is a `mailto:` link in `<main>`. No control matches deletion, email change or two-step wording, and `<main>` has no textbox.
      - `frontend/test/features/landing/LandingPage.test.tsx` uses `renderAuthApp` as a Visitor. The `<main>` `<h2>`s are exactly "How it works", "Courts we watch", "What an alert looks like" and "Questions", each heading a `<section aria-labelledby>` (a region). The hero comes before them, with "CourtPing", the `<h1>` `LANDING.promise` and the links "Create free account" (`/sign-up`) and "Sign in" (`/sign-in`). How it works is one `<ol>` of 3 items. Courts: one `<h3>` per `LANDING.courts` entry, in order, holding its name, with its area in the region. The sample alert holds a court name and an `HH:MM` time and no image. FAQ: `<h3>`s are R20.1's four questions, with each answer shown. Other checks: the footer is a `<footer>` contentinfo after `<main>`, holding the R20.9 line and the mailto link; no image names Better or GLL; there is no price text; there is one `<h1>` and no skipped heading level; `document.title === LANDING.title` (at most 60 characters), and `LANDING.description` is 70 to 155 characters, so `LANDING_HANDLE` in `routes.tsx` must take the title from `landing.ts`. The page holds `<script type="application/ld+json">` blocks with one `WebSite` (`@context` `https://schema.org`, name `CourtPing`, url `https://courtping.net/`) and one `SoftwareApplication` (`SportsApplication`, a non-empty `operatingSystem`, an `Offer` with price 0 in `GBP`), and no `FAQPage`. A Visitor makes no Api_Client call. axe runs with `checkLandmarks`.
      - `frontend/test/features/landing/PublicFooter.test.tsx` (R19.2) checks that `/` and the five auth routes each have a contentinfo footer outside `<main>` with the `mailto:` link.
      - `landing.ts` exports `LANDING: { title, description, promise, courts: { id, name, area, source, checked }[], faq: { question, answer, source, checked }[], … }`. The drift test requires `courts` to equal `COURTS` by `id` and `displayName` in catalogue order. Every court and FAQ entry, and any other object in the module with `source` or `checked`, needs a `source` that is an `https:` URL or a repository path that exists, and a real `checked` date in `YYYY-MM-DD` form, no later than today. No string in the module may read as a price.
    - **Recorded (14.1): two traps found with a throwaway reference.**
      - A React Aria `Link` with `href="mailto:…"` goes through RootLayout's `useHref` and renders `/account/mailto:…` or `/mailto:…`. Use a plain `<a>`.
      - `await signOut(); navigate("/")` ends on `/sign-in?next=/account`, because RequireSignedIn redirects and unmounts the screen before it can navigate. The reference passed by having RequireSignedIn (in `app/guards.tsx`) provide a sign-out hook, like `useChooseSignedInTarget`, that marks the sign-out as this tab's own and then renders `<Navigate to="/" replace>` once `status` is `signedOut`.
      - The reference was an account screen, guards, landing page, `PublicLayout` with footer and content module, swapped in with `jest.mock` from temporary files under my folders. All 43 cases passed with no console warnings. The temporary files were then deleted, and `frontend/src` wasn't touched.
    - **Recorded (14.1): checks.** `npx jest --selectProjects frontend -- frontend/test/features/account frontend/test/features/landing frontend/test/content`: 4 suites failed, 20 tests failed and 1 passed. The R19.3 guard passes against the placeholder. The Account and footer failures are missing fields, buttons, links or contentinfo, and the two `landing.ts` suites fail on the missing module. `tsc --noEmit -p frontend` reports only errors in these files: 2 for the missing `src/content/landing` and 6 implicit-`any` errors that follow from it. `npx eslint` on the three folders passes.
    - _Requirements: 10.3, 10.4, 9.9, 9.10, 19.1, 19.2, 19.3, 20.1, 20.2, 20.6, 20.7, 20.8, 20.9, 20.10_
  - [x] 14.2 Implement the Account_Page, footer, landing content module and Landing_Page
    - `frontend/src/content/landing.ts` with the copy for your review; court names and areas only (design Q-SEO3)
    - **Recorded (14.2): built.** A first attempt timed out and left no changes; this retry wrote everything below. No test edited.
      - `src/content/landing.ts`: `LANDING` (`title`, `description`, `promise`, `lede`, three `steps`, `courtsIntro`, `courts`, `sampleAlert`, `faq`) for your review. Court areas come from Better's venue pages and the FAQ answers from `SPEC.md`, R20 and `NotificationEngine.ts`, each with `checked: 2026-12-29`. Title 41 characters, description 147. "Islington Outdoor Tennis" is placed at Islington Tennis Centre, Market Road; that is inferred from Better's pages and should be checked.
      - `features/landing/LandingPage.tsx`: a grass hero (chalk lines in CSS; links in `ball`/`on-grass` with an `on-grass` focus ring), then four `<section aria-labelledby>` blocks and two JSON-LD blocks rendered as text children. `features/landing/structuredData.ts` holds `WEBSITE` and `SOFTWARE_APPLICATION` (`operatingSystem: "Web"`, `Offer` price `"0"` GBP, no rating) plus `jsonLdText`, which escapes `<` as `\u003c`. They live outside `landing.ts` because the drift test's price check matches `GBP`. `features/landing/PublicFooter.tsx` has the independence line and a plain `mailto:` anchor.
      - `app/PublicLayout.tsx` draws its own frame (skip link, banner, `<main id="main">`, footer), because `ui/AppShell` has no slot outside `<main>`. The banner has the brand, "Sign in" and, from 640 px, "Create free account". It leaves out the design's "Courts" and "How it works" links: a hash link goes through the router as a new location, and RootLayout then focuses the `<h1>`.
      - `app/routes.tsx`: `LANDING_HANDLE` reads `LANDING.title` (import and that line only).
      - `app/guards.tsx`: `RequireSignedIn` provides `useSignOutHere()`. It sets a flag, then calls `useAuth().signOut`, and clears the flag if that rejects. Once signed out with the flag set (and `sessionEnded` false), the guard renders `<Navigate to="/" replace>` instead of the `/sign-in?next=` redirect.
      - `features/account/AccountScreen.tsx`: "Signed in as <token email>". "Change password" has a hidden `username` input and two `PasswordField`s (the new one with rules), with its own error summary (danger `Alert`, `focusOnMount`, remounted per attempt) before the form. Both fields are emptied after every call. Sign out and Sign out everywhere (behind `ConfirmDialog` "Sign out everywhere?") go through `useSignOutHere`, and a failure shows a danger `Alert`. The Help section has a plain `mailto:` anchor. No button uses `isPending`. `messageOf` and the validation copy are repeated from `features/auth/authForm.ts`, because features don't import each other.
    - **Recorded (14.2): checks.** Each Jest run used `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`, and none hung.
      - `frontend/test/content`, `features/landing`, `features/account`, `features/auth` and `app`: 12 suites, 185 tests passed. The only console output is `routes.test.tsx`'s 3 known Home `act` warnings (12.2).
      - `tsc --noEmit -p frontend`, `npx eslint frontend` and depcruise (222 modules, no violation) pass.
      - Whole frontend project, run once: 61 suites, 811 tests passed.
      - `npm run build -w frontend`: main `index-*.js` 192.51 kB gzip (190.07 kB at 12.2); `AccountScreen-*.js` 1.59 kB gzip.
    - _Requirements: 10.3, 10.4, 9.9, 9.10, 9.11, 19.1, 19.2, 19.3, 20.1, 20.2, 20.6, 20.7, 20.8, 20.9, 20.10_

- [x] 15. Prerender the landing page
  - [x] 15.1 Write failing tests for prerendering and the route manifest
    - New `frontend/test/build/prerender.test.ts` (runs against `frontend/dist`, failing with "run npm run build -w frontend" when it's missing): `index.html` holds the landing content, its `<h1>`, title, description, canonical, Open Graph tags and JSON-LD; `app.html` holds the shell and `noindex`; the Route_Manifest lists `/` with `index.html` and exactly the app routes defined in the router
    - New `frontend/test/build/publicPages.property.test.ts`: Property 10 over the Route_Manifest's public pages
    - New `frontend/test/app/hydration.test.tsx`: hydrating the prerendered landing markup logs no mismatch; a root without markup uses `createRoot`; no `config.json` fetch, Auth_Library import or Cognito call before the idle callback; "Open CourtPing" when a session exists; `/` goes to `/home` for a Signed_In_User; `useDocumentHead` updates title, description and canonical on navigation
    - **Note (15.1, your decision): the `dist/` tests run in their own Jest project after the build.** The Frontend_Project matched `frontend/test/build/`, and `unit` runs before `frontend-build` (R5.1), so those tests would fail on a fresh clone and read a stale `dist/` otherwise. `jest.config.mjs` now has a fourth project, `frontend-build` (the frontend project's settings, `testMatch` `frontend/test/build/**/*.test.{ts,tsx}`, no coverage), and the `frontend` project ignores `frontend/test/build/`. The `frontend-build` verify step must run `jest --selectProjects frontend-build` after `npm run build -w frontend` (15.2 changes `scripts/verify.ts`). R5.4 and the design's "Tooling and `verify`" are updated. 16.1's `indexHtml.test.ts` lives in the same folder, so it joins this project with no further change. Run by hand without a build, each read fails with "… is missing: run npm run build -w frontend". New block in `scripts/test/verify.test.ts`, `S10 R5.4 R30 frontend-build step runs the build-output tests`, with two cases: the step runs the project after the build, without `--passWithNoTests`; and `jest --listTests` puts `frontend/test/build/` only in `frontend-build`. No existing case changed.
    - **Recorded (15.1): the contract for 15.2.**
      - Route_Manifest: `dist/route-manifest.json`, exactly `{ "publicPages": [{ "path": "/", "file": "index.html" }], "appRoutes": [...] }`. `appRoutes` holds every concrete path of `routes` other than a public page, once each, in any order. The catch-all is left out. Every path is canonical (lower case, no trailing slash, no dot). The routing function generator reads it at synthesis (R31.1), and nothing deploys it. Helpers: `frontend/test/build/distFiles.ts`.
      - `index.html`: the Landing_Page prerendered inside `#root`, meaning the one `<h1>` `LANDING.promise`, R20.1's four `<h2>`s in `<main>`, an `<h3>` per court and FAQ question, the `/sign-up` and `/sign-in` links and the footer. It has one `<title>` `LANDING.title`, one `meta[name=description]` `LANDING.description` and one canonical `https://courtping.net/`. It has `og:title` (the title), `og:description`, `og:type` `website` and `og:url` `https://courtping.net/` (`og:image` and Twitter are 16.1's). It has exactly two JSON-LD blocks equal to `WEBSITE` and `SOFTWARE_APPLICATION`, no `noindex`, and `lang="en-GB"`.
      - `app.html`: one `meta[name=robots]` `noindex`, an empty `#root`, no `<h1>`, no JSON-LD, no canonical, one `<title>` and `lang="en-GB"`. It loads the same single `/assets/*.js` module script and the same `/assets/*.css` stylesheets as `index.html`.
      - Property 10 (`publicPages.property.test.ts`, `fc.constantFrom` over the manifest's public pages): each page has its own file with one `<h1>`, a title of at most 60 characters, one description of 70 to 155 characters and one canonical equal to `https://courtping.net<path>`. Every JSON-LD block parses, has `@context` `https://schema.org` and a known `@type` with its properties (WebSite: `name`, `url`; SoftwareApplication: `name`, `applicationCategory`, `operatingSystem`, `offers.@type`, `offers.price`, `offers.priceCurrency`), and any `url` is on the prod origin. Every `<a href>` on the prod origin, relative links included, resolves to a manifest path.
      - New modules: `src/app/start.tsx` exports `start(container, options: StartOptions): Root` with `{ fetch, loadAuth, createApi, whenIdle }`. It calls `hydrateRoot` when `container` has element children and `createRoot` otherwise. On a hydrated page nothing fetches `/config.json`, calls `loadAuth`, touches the Auth_Service or the Api, or loads the Auth_Library until a `whenIdle` callback runs. That callback fetches the config, calls `loadAuth` once, builds the service and checks `currentUser`. The App_Shell starts from `/config.json` straight away without waiting for idle, and `loadAuth` and the factory are each called once. `src/app/publicPage.tsx` exports `publicPageElement(path)`, the tree the prerender step renders and `start` hydrates. The test renders it with `renderToString`, because jsdom has no web streams for `prerender`. `src/app/whenIdle.ts` uses `requestIdleCallback` when present and a timer otherwise, and never runs the callback synchronously. `src/lib/auth/loadAuthService.ts` exports `loadCognitoAuthService()`, a dynamic `import()` of `cognitoAuthConfig.ts` that resolves to `createCognitoAuthService`. It's under `lib/`, so the 100 % threshold applies, and the test covers it.
      - Head (R30.5): after navigation there is at most one description and one canonical, and both follow the route's head data. An app route has neither, so `/sign-in` leaves no description or canonical in `<head>`, and returning to `/` restores both. The public header has a link "Open CourtPing" to `/home` while `status` is `signedIn`. Before the idle check it isn't shown on the hydrated `/`, and it's never shown for a Visitor.
      - `hydrateRoot` and `createRoot` are spied on the real `react-dom/client` module (pass-through), so `start.tsx` should call them as named imports. Hydration problems are `console.error` messages matching `hydrat|didn't match|server rendered`. The test also checks that the server's `<h1>` and `<main>` nodes survive. The Auth_Library is checked with a pass-through `jest.mock` that counts loads.
    - **Recorded (15.1): checks.** Each Jest run used `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`.
      - Against today's code: `hydration.test.tsx` fails to load (`Cannot find module '../../src/app/publicPage'`). `npx jest --selectProjects frontend-build`, against the current `dist/` (no prerender): 2 suites, 17 tests, 15 failed and 2 passed. The 2 passes are `index.html`'s `lang` and "no noindex". The failures say "app.html is missing", "route-manifest.json is missing" (Property 10 among them) or "no `<h1>`", and title `CourtPing`. In `verify.test.ts` the step-command case fails ("no build then build-output tests"), and the `--listTests` case passes already because of the `jest.config.mjs` change.
      - Against a throwaway reference, all 12 hydration cases passed, and so did all 17 build-output cases, after a `vite build` plus a reference prerender with `react-dom/static`'s `prerender`. The reference was a lazy-client `start`, `publicPageElement`, `whenIdle`, the loader, head handling in `ScreenHead`, the header link and a prerender script. Mutants were each caught: server markup for another path, `createRoot` always, a static library import, no idle gate, `/history` dropped from the manifest, a link to `/privacy`, a canonical without the slash, and `app.html` without `noindex`. The reference was then deleted. `ScreenHead.tsx`, `PublicLayout.tsx` and `routes.tsx` were restored byte-identical (checksums), and `npm run build -w frontend` rebuilt the plain `dist/`.
      - `tsc --noEmit -p frontend` reports only the 4 missing modules in `hydration.test.tsx`. `tsc -p scripts` and `npx eslint` on every changed file pass.
    - _Requirements: 13.5, 30.1, 30.2, 30.3, 30.4, 30.5, 30.6, 30.7_
  - [x] 15.2 Implement the prerender step, the head data and hydration
    - A `frontend/scripts/prerender.ts` step run by `npm run build -w frontend` after `vite build`, using `prerender` from `react-dom/static`; per-route head data; `useDocumentHead`; `main.tsx` choosing `hydrateRoot` or `createRoot`; the idle session check loading the Auth_Service lazily; the Route_Manifest written to `dist/`
    - `scripts/verify.ts`: the `frontend-build` step also runs `jest --selectProjects frontend-build` after the build (15.1's note, R5.4)
    - **Recorded (15.2): built.** No test edited.
      - Build: `frontend/package.json` `build` is `vite build && NODE_ENV=production tsx scripts/prerender.ts`. `scripts/prerender.ts` reads Vite's `dist/index.html` as the template. It writes `app.html` from it first (title `CourtPing`, `<meta name="robots" content="noindex">`, empty `#root`), so both pages carry the same entry and stylesheet. Then for each `PUBLIC_PAGES` entry it renders `publicPageElement(path)` with `prerender` from `react-dom/static` into `#root`, with the title, description, canonical and `og:type/title/description/url` from the route's handle. Last it writes `route-manifest.json` from `routes` (catch-all dropped, every path checked canonical). A missing or duplicated `<title>` or empty `#root` in Vite's output fails the build. `frontend/tsconfig.json` `include` gains `scripts/**/*.ts`, so `tsc -p frontend` type-checks the script.
      - Head data: `RouteHandle` gains optional `description` and `canonical`, and only `LANDING_HANDLE` sets them (`SITE_URL`). `headOf(handles)` replaces `titleOf`. `app/useDocumentHead.ts`, called from `ScreenHead`, keeps at most one description and one canonical, updates them in place, and removes them for an app route.
      - Start-up: `main.tsx` calls `start(container, { fetch: browserFetch, loadAuth: loadCognitoAuthService, createApi: createLazyHttpApi, whenIdle })`. `start.tsx` hydrates a non-empty root with `<StrictMode><PublicApp router={createBrowserRouter(routes)} checkSession/></StrictMode>`, the same tree `publicPageElement` renders on a memory router. Before the idle callback, `PublicApp` gives `AuthProvider` the `AWAITING_SESSION_CHECK` stand-in (`app/placeholderAuth.ts`). Its `currentUser` never settles, so the status stays `checking` as in the prerendered markup. The idle callback lazy-loads `app/clients.ts` (`loadClients`: `/config.json` and `loadAuth()` in parallel) and hands the clients over. If that fails, the page shows signed out through `unreachableAuth`, whose actions reject with `AuthError("network")` and start the check again. An empty root gets `createRoot`, a `Suspense` with `StartupSkeleton` and a lazy `Boot`, with `loadAuth` started at once in parallel with Boot's chunk and `/config.json`. `Boot`'s `createAuth` may now return a promise. `createClients` moved to `app/clients.ts`, and the skeleton moved to `app/StartupSkeleton.tsx` with unchanged markup.
      - Your call, design note: on a hydrated page TanStack Query can't sit above the router before idle, and adding it later would remount the page (the hydration test keeps the `<h1>` node). So `PublicApp` passes the data clients through `app/dataClients.ts`, and the signed-in branch's new lazy layout `SignedInFrame` provides `QueryClientProvider` and `ApiProvider` from it. Where the context is null (Boot, every test), it renders only `SignedInLayout`. To keep TanStack out of the entry, `RequireSavedPreferences` and `RequireNoPreferences` moved verbatim from `guards.tsx` to `app/preferenceGuards.tsx`. The signed-in frame, those guards and **Home** are now one lazy chunk (`app/signedInBranch.ts`), loaded in parallel with a screen's own chunk. This reverses 8.4's "Home is not lazy"; R13.9 doesn't forbid it, and the `routes.tsx` header says so. `app/lazyHttpApi.ts` loads `HttpApi` (and the Zod schemas) on first use.
      - `PublicLayout`: while `status` is `signedIn` the banner shows `LinkButton` "Open CourtPing" → `/home` instead of "Sign in" and "Create free account".
      - `src/lib/auth/loadAuthService.ts` is covered by the hydration test (`lib/auth` 100 %).
    - **Recorded (15.2): sizes and first paint.** Main chunk `index-*.js` 389.49 kB, **124.41 kB gzip** (192.51 kB at 14.2). By source map it's react-dom 201.6 KB, react-router 94.5 KB and react-aria 36.0 KB minified, with app code around 20 KB. It holds no Auth_Library, TanStack Query, Zod or HttpApi. What `/` loads before first paint: the HTML, which holds the whole landing page, and the render-blocking CSS (6.74 kB gzip). The entry module (124.41 kB gzip) and the modulepreloaded `rolldown-runtime` (0.35 kB gzip) load deferred and don't block paint. Nothing fetches `/config.json`. In the idle callback the page loads `/config.json` and about 59.6 kB gzip of JS: `clients` 2.71, `query` 5.13, `mutation` 1.17, `errors` 0.21, `schemas` (Zod) 23.48, `cognitoAuthConfig` 25.57 and `HttpApi` 1.37. The entry alone is above R25.1's 90 KB "before first paint" figure; 16.3/16.4 decide how that is counted and will flag it (react-router is the largest piece after React).
    - **Recorded (15.2): checks.** Each Jest run used `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`, and none hung.
      - `frontend/test/app/hydration.test.tsx`: 12 passed.
      - `npm run build -w frontend` passes and prints `prerender: index.html, app.html, route-manifest.json (10 app routes)`.
      - `npx jest --selectProjects frontend-build`: 2 suites, 17 tests passed (Property 10 included).
      - `frontend/test/app` and `frontend/test/features/landing`: 6 suites, 118 passed. The only console output is `routes.test.tsx`'s 3 known Home `act` warnings.
      - `scripts/test/verify.test.ts`: 44 passed. `scripts/verify.ts` `frontend-build` is now `sh -c "npm run build -w frontend && npx jest --selectProjects frontend-build"`.
      - `npm run build` (every `tsc`, frontend and scripts included), `npx eslint .` and depcruise (235 modules, no violation) pass.
      - The whole `unit` and `frontend` run with coverage, run once: 209 suites, 3,220 tests passed. `All files | 100 | 99.7 | 100 | 100`, and `frontend/src/lib/{api,auth,format}` are 100 % throughout.
    - _Requirements: 13.5, 30.1, 30.2, 30.3, 30.4, 30.5, 30.6, 30.7_

- [x] 16. Add the build-time checks, metadata and CSP
  - [x] 16.1 Write failing build-output tests
    - New `frontend/test/build/indexHtml.test.ts`, in the `frontend-build` Jest project (15.1's note), reading `dist/` through `frontend/test/build/distFiles.ts`, so it fails with "run npm run build -w frontend" when the build is missing: in `index.html` and `app.html`, exactly one CSP `<meta>` holding the Csp_Placeholder, straight after `<meta charset>` (R24.1); no inline script content apart from `application/ld+json` blocks, no `<style>` element or `style` attribute (R24.3); `app.html` has `noindex`; the viewport tag per R22.2; the Open Graph and Twitter tags with absolute `https://courtping.net` URLs (R20.3); manifest, icons and `theme-color` for both schemes, all under `/assets/`; one font file referenced; `dist/` holds only `index.html`, `app.html`, the Route_Manifest and `assets/`, with hashed or versioned names per R25.4; no service worker registration in the bundle; no `console.log` or `console.debug` in the bundle
    - A Vite config test that the dev server's transformed `index.html` has no Csp (R24.2)
    - **Recorded (16.1): the contract for 16.2.** New `frontend/test/build/indexHtml.test.ts` (26 cases, `R24.1`, `R24.3`, `R22.2`, `R20.3`, `R20.4`, `R25.3`, `R25.4`, `R20.5` and `R24.5` blocks; `it.each` over `index.html` and `app.html`). `prerender.test.ts` already checks `app.html`'s `noindex` and `index.html`'s title, description, canonical, `og:title/description/type/url` and JSON-LD, so they aren't repeated. Both HTML files must have:
      - `<head>` starting `<meta charset>`, then straight after it exactly one `<meta http-equiv="Content-Security-Policy" content="{{CONTENT_SECURITY_POLICY}}">`, and the placeholder text exactly once in the file (what S09's `renderIndexHtml` requires). Other head order is free. Put it in Vite's `index.html` through the build-only plugin, and `prerender.ts` carries it into `app.html`.
      - No `<script>` with text except `application/ld+json`, no `on*` attribute, no `<style>`, no `[style]`. One viewport meta with `width=device-width` and `viewport-fit=cover`, no `maximum-scale`, `user-scalable` not `no` or `0` (passes today).
      - One `link[rel=manifest]` to a `/assets/*.v<n>.webmanifest`; at least one `link[rel~=icon]` and one `link[rel=apple-touch-icon]` (a 180 × 180 PNG), each a versioned `/assets/` file present in `dist/`; exactly two `meta[name=theme-color]`, `media="(prefers-color-scheme: light)"` `#FFFFFF` and `(prefers-color-scheme: dark)` `#0F1C17`, read from `tokens.css`'s `surface` (your call: both headers are `bg-surface`).
      - The manifest JSON: `name` `CourtPing`, `display` `standalone`, `start_url` `/home`, `theme_color` `#FFFFFF` (light `surface`), `background_color` `#F7F7F2` (light `canvas`), and `icons` with `sizes` `192x192` and `512x512`, `type` `image/png`, real PNGs of those sizes; every icon `src` a versioned `/assets/` file. Suggested names: `manifest.v1.webmanifest`, `icon-192.v1.png`, `icon-512.v1.png`, `apple-touch-icon.v1.png`, `favicon.v1.svg`, `og-image.v1.png`.
      - `index.html` only: one `og:image` `https://courtping.net/assets/<name>.png`, a 1200 × 630 PNG in `dist/`; one `meta[name="twitter:card"]` `summary_large_image`; every `og:*`/`twitter:*` value that is a URL starts `https://courtping.net/` (at least two: `og:url` and `og:image`).
      - `dist/`: top level exactly `app.html`, `assets`, `index.html`, `route-manifest.json`; every `.js`, `.css` and font under `assets/` named `-<8-char hash>.`, every other file hashed or `.v<n>.`; `frontend/public/assets/` exists, every file in it has `.v<n>.` and is copied byte-identical. One font file in `assets/`, every CSS font `url()` and any `link[as=font]` pointing at it, and no `<link>` (canonical aside) to another origin. No `.js` or HTML file contains `serviceWorker`; no `.js` file has `console.log`, `console.debug` or `console["log"|"debug"]`.
      - Watch for: `npm run config:dev` writes `frontend/public/config.json`, which `vite build` would copy into `dist/` and fail the "only" case, so the build must leave it out. Vite 8 minifies with Oxc by default, so check that whatever removes `console.log`/`console.debug` applies to it (`esbuild.drop` may not).
    - **Your call: the R24.2 test is in the `frontend` project.** New `frontend/test/viteConfig.test.ts` (1 case, `R24.2` block). It needs no `dist/`, only `index.html` and `vite.config.ts`, so it runs in verify's `unit` step with the other source tests, and the `frontend-build` project stays the build-output tests. Vite is ESM only, so a Node child process (`--input-type=module`) starts `createServer` in middleware mode with `hmr: false, ws: false` and prints `transformIndexHtml("/", index.html)`; the test checks `/@vite/client` was injected (the dev transform ran), no CSP `<meta>` and no placeholder. About 0.3 s.
    - **Recorded (16.1): checks.** Each Jest run used `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`.
      - Against today's build (`npm run build -w frontend` first): 15 failed, 11 passed. Failing: R24.1 (4), R20.3 (3), R20.4 (7) and the `public/assets` case. Passing already: R24.3 (4), R22.2 (2), R25.3, the dist top level and hash cases, R20.5 and R24.5; they guard 16.2's changes. `viteConfig.test.ts` passes today (no CSP anywhere) and fails when the plugin isn't build-only.
      - Against a throwaway reference (a build-only `transformIndexHtml` plugin, the tags in `index.html`, generated PNGs and a manifest in `public/assets/`), all 26 cases and 17 existing `frontend-build` cases passed. 18 mutants applied to the built `dist/` were each caught: CSP after the viewport, a second placeholder, an inline script, an `onclick`, a `style` attribute and element, `maximum-scale`, a relative or wrong-size `og:image`, a wrong dark `theme-color`, a second font, a `dist/config.json`, an unhashed `.js`, an unversioned copy, `console.log`, `console["debug"]`, `serviceWorker.register` and a wrong `start_url`. `index.html` and `vite.config.ts` were restored byte-identical (checksums), `public/` removed, and the plain `dist/` rebuilt.
      - `npx eslint` on both files passes; `tsc --noEmit -p frontend` reports nothing in them (its only errors are in 16.3's in-progress `test/scripts/checks/sizeBudget.test.ts`). No existing test changed.
    - _Requirements: 20.3, 20.4, 20.5, 22.2, 24.1, 24.2, 24.3, 24.5, 25.3, 25.4_
  - [x] 16.2 Add the CSP plugin, metadata, manifest and icons
    - A build-only `transformIndexHtml` plugin inserts the CSP `<meta>` with the Csp_Placeholder straight after `<meta charset>` in every HTML file; the meta tags; `manifest.v1.webmanifest`, the icons and `og-image.v1.png` (1200 × 630) under `frontend/public/assets/` (D23; no `robots.txt`); esbuild `drop` or `pure` settings for `console.log` and `console.debug`
    - **Recorded (16.2): built.** No test edited.
      - `vite.config.ts` has two build-only plugins. `courtping:csp-meta` (`apply: "build"`, `transformIndexHtml` `order: "post"`) puts `<meta http-equiv="Content-Security-Policy" content="{{CONTENT_SECURITY_POLICY}}" />` straight after the one `<meta charset>`, and fails the build if there isn't exactly one charset or the placeholder is already there. `courtping:public-assets` emits every file in `public/assets/` as `assets/<name>` unchanged in `generateBundle`, and `build.copyPublicDir` is `false`. That keeps `public/config.json` out of `dist/` while the dev server still serves `public/` (checked with a probe `config.json`: no `dist/config.json`).
      - Console (R24.5): Vite 8 drops `esbuild.drop`/`pure` when it converts esbuild options to Oxc, and Oxc's `dropConsole` would also remove `warn`/`error`. So `build.rolldownOptions.treeshake.manualPureFunctions` is `["console.log", "console.debug"]`. A throwaway probe in `main.tsx` showed `console.log(…)`, `console.debug(…)` and `console["log"](…)` removed and `console.warn` kept. `main.tsx` was restored byte-identical (checksum).
      - `index.html` gains the two `theme-color` metas (`#FFFFFF`, `#0F1C17`), `link rel=icon` `/assets/favicon.v1.svg`, `apple-touch-icon` `/assets/apple-touch-icon.v1.png` (180 × 180) and `link rel=manifest` `/assets/manifest.v1.webmanifest`. `prerender.ts` copies them into `app.html` with the CSP. For each public page it adds `og:image` (`https://courtping.net/assets/og-image.v1.png`, from the canonical URL), `og:image:type/width/height/alt` and `twitter:card` `summary_large_image`. Before writing, it fails unless the template holds the CSP `<meta>` and the placeholder exactly once and `dist/assets/og-image.v1.png` exists.
      - `public/assets/`: `manifest.v1.webmanifest` (name and short name CourtPing, `start_url` `/home`, `scope` `/`, standalone, `#FFFFFF`/`#F7F7F2`, the 192 and 512 PNG icons), `favicon.v1.svg`, `apple-touch-icon.v1.png`, `icon-192.v1.png`, `icon-512.v1.png` and `og-image.v1.png`. The SVG uses presentation attributes, with no `style`. Images are drawn by the new `frontend/scripts/brandImages.ts` (Node `zlib` only, no dependency), run as `npx tsx frontend/scripts/brandImages.ts`, and the output is checked in. The mark is a `ball` tennis ball with `canvas` seams on `grass`, full bleed, and the ball sits within the maskable safe zone. The OG image is the mark, "CourtPing" and `LANDING.promise` on two lines in a built-in pixel font, white on `grass`. The total is about 21 KB. Changing the artwork means bumping `.v<n>.`.
    - **Recorded (16.2): checks.** Each Jest run used `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`.
      - `npm run build -w frontend` passes. Entry `index-*.js` is 124.47 kB gzip. The existing "ESM syntax in a file loaded as CommonJS" config-loader warning was already there before this change.
      - `npx jest --selectProjects frontend-build`: 3 suites, 43 tests passed, so all 26 `indexHtml.test.ts` cases pass.
      - `frontend/test/viteConfig.test.ts`, `frontend/test/app` and `frontend/test/features/landing`: 7 suites, 119 passed. The only console output is `routes.test.tsx`'s known Home `act` warnings.
      - `npx eslint frontend` passes. `tsc --noEmit -p frontend` reports only 16.3's test files, which import 16.4's modules that don't exist yet.
    - _Requirements: 20.3, 20.4, 20.5, 22.2, 24.1, 24.2, 24.3, 24.5_
  - [x] 16.3 Write failing tests for the size and auth checks
    - Unit tests for the check scripts with fixture bundle metadata: the size check fails above 200 KB gzipped Home-route JS, 90 KB gzipped Landing_Page JS before first paint, and 30 KB CSS (the JS budgets became 210 KB and 130 KB at 16.4); the auth check fails when a module reachable from `lib/auth/` bundles a package outside the R6.3 list
    - **Recorded (16.3): where the tests live.** New `frontend/test/scripts/checks/sizeBudget.test.ts` (24 cases), `authPackages.test.ts` (22 cases) and the helper `bundleFixtures.ts`. They're in the `frontend` Jest project (its `testMatch` is `frontend/test/**`). They aren't in `frontend-build`, because they read no `dist/`, and they aren't in `unit`, whose `scripts/test/` is the root `scripts/`. Each file has a `@jest-environment node` docblock, because the checks run on Node's zlib in the build. Coverage is unaffected: `collectCoverageFrom` doesn't include `frontend/scripts/`, so no threshold applies to the new modules. No existing test or config changed.
    - **Recorded (16.3): the contract for 16.4.** Three modules under `frontend/scripts/checks/`:
      - `bundle.ts` exports the types `BundleChunk` (`type: "chunk"`, `fileName`, `code`, `isEntry`, `isDynamicEntry`, `facadeModuleId`, `moduleIds`, `imports`, `dynamicImports`), `BundleAsset` (`type: "asset"`, `fileName`, `source: string | Uint8Array`) and `BundleLike` (a record of either, keyed by file name). Rolldown's `OutputBundle` must be assignable to `BundleLike`, so the hooks pass `bundle` straight through.
      - `sizeBudget.ts` exports the following:
        - `BUDGETS` is `{ homeRouteJs: 200_000, landingJs: 90_000, css: 30_000 }` (gzip bytes, 1 kB = 1,000 bytes, as Vite prints). Superseded at 16.4: `{ homeRouteJs: 210_000, landingJs: 130_000, css: 30_000 }`.
        - `gzipSize(content)` is `zlib.gzipSync` at the default level, with strings as UTF-8.
        - `measureBundle(bundle, { homeRouteModules })` returns `{ homeRouteJs, landingJs, css }`, each `{ bytes, files }`. `files` is sorted, and `bytes` is the sum of each file's own gzip size, each file counted once.
        - `checkBudgets(sizes, budgets = BUDGETS)` returns `{ budget, bytes, limit, message }[]` in the order Home, Landing, CSS. A budget is exceeded when the size is strictly greater than the limit. The `message` reads in this order: the label (`Home-route JS`, `Landing_Page JS …`, `CSS`), the size to two decimals plus " kB", the limit in kB, then `R25.1` or `R25.2`.
        - `assertWithinBudgets(sizes, budgets?)` throws with every message, one per line.
      - The definitions behind `measureBundle`:
        - **Landing_Page JS before first paint** is the single `isEntry` chunk plus every chunk it reaches through `imports`, transitively. These are the module script and its modulepreloads. `dynamicImports` (the idle session check, lazy routes) are left out. The 15.2 build prerenders the page, so this JS is deferred and doesn't block paint. The design's row ("React and the router") still counts it, so 16.3 does too.
        - **Home-route JS** is the Landing set plus, for each `homeRouteModules` ID (absolute module IDs), the chunk whose `moduleIds` holds it and that chunk's static closure. The named chunks' own `dynamicImports` are left out unless they are named too.
        - **CSS** is every emitted `.css` asset.
        - `measureBundle` throws in four cases: there isn't exactly one entry chunk; `homeRouteModules` is empty; a named module is in no chunk; or an import names a file that isn't in the bundle.
      - `authPackages.ts` exports the following:
        - `SHIPPED_AUTH_PACKAGES` is the R6.3 list in R6.3's order.
        - `packageOf(id)` returns the package after the last `/node_modules/` (scoped names included, with a leading `\0` and any `?query` stripped), or null for app and virtual modules.
        - `findAuthPackages({ bundle, getModuleInfo, authDir })` returns `{ packages, disallowed }`, both sorted.
        - `assertAuthPackages(input)` throws with a message naming R6.3 and each disallowed package. It also throws when no bundled module is under `authDir`.
      - The rule behind `findAuthPackages`: start from every bundled module whose ID starts with `authDir + "/"`. Walk `importedIds` and `dynamicallyImportedIds` through any module, including ones that aren't bundled, and stop on cycles. Record the package of each bundled `node_modules` module reached ("bundled" means in some chunk's `moduleIds`). A `scope/*` entry matches that scope only, and other entries match exactly.
      - **Your call: React.** R6.1 lets lib/auth import React, but R6.3's list leaves it out, and `AuthProvider.tsx` imports `react`. So a `react` import made straight from a lib/auth module is neither followed nor recorded. React reached any other way, for example through the Auth_Library, fails. The React exception must not mark the module as visited.
      - 16.4 wiring: in the plugin's `generateBundle`, run `assertAuthPackages({ bundle, getModuleInfo: (id) => this.getModuleInfo(id), authDir: resolve(__dirname, "src/lib/auth") })`, failing via `this.error` or a throw. The size check needs the chunk graph, which `dist/` doesn't hold, and R25.4 rules out a Vite manifest in `dist/`. So run `measureBundle` and `assertWithinBudgets` on the same `bundle` in `writeBundle` (after the files are written), or write the metadata outside `dist/` for a later step.
    - **Recorded (16.3): checks.** Each Jest run used `perl -e 'alarm shift; exec @ARGV' 300` with `--forceExit`.
      - Against today's code, both suites fail to load (`Cannot find module '../../../scripts/checks/sizeBudget'` and `'…/authPackages'`). `tsc --noEmit -p frontend` reports 11 errors, all in the new files: 6 missing modules and 5 implicit `any`s that follow from them. `npx eslint frontend/test/scripts` passes.
      - A throwaway reference implementation passed all 46 cases, with `tsc` clean. It caught each of these mutants:
        - the size check counting `dynamicImports`;
        - measuring raw length × 0.3 instead of gzip;
        - the auth check marking React as visited when it skips it;
        - counting modules that aren't bundled;
        - `authDir` matched without the trailing `/`.
      - The reference was then deleted, and `frontend/scripts/checks/` doesn't exist.
    - **Recorded (16.3): what the real build measures.** The reference was run once on an in-memory `vite build` (`write: false`, so `dist/` was untouched). The working tree may have held 16.1/16.2's in-progress `vite.config.ts`, so 16.4 records the final figures.
      - Auth check: passes. The packages are `@aws-crypto/sha256-js`, `@aws-crypto/util`, `@smithy/util-utf8`, `amazon-cognito-identity-js` and `tslib`.
      - **Landing_Page JS: 123.28 kB gzip** (`index-*.js` plus `rolldown-runtime`). This **fails the 90 kB budget**, so `npm run build -w frontend` will fail once 16.4 wires the check in.
      - CSS: 6.69 kB.
      - Home-route JS with only `signedInBranch.ts` named: 146.33 kB.
      - **Home-route JS with what a cold `/home` loads** (`app/Boot.tsx`, `app/clients.ts`, `app/signedInBranch.ts`, `lib/auth/cognitoAuthConfig.ts`, `lib/api/HttpApi.ts`; the design's "React, router, Query, Zod, auth library"): **200.01 kB at zlib's default level, above 200 kB**. At level 9 it is 199.69 kB.
      - 16.4 must stop and ask about both budgets, and the level isn't to be changed to pass.
    - _Requirements: 6.3, 25.1, 25.2_
  - [x] 16.4 Implement the size and auth checks and wire them into `npm run build -w frontend`
    - `build` runs `npm audit signatures`, `vite build` (the auth check as a Rollup `generateBundle` hook) and the size check; record the measured Home-route JS, Landing_Page JS and CSS sizes here
    - If the Home route exceeds 200 KB, stop and ask before changing the budget (design: revisited once with a recorded reason)
    - **Recorded (16.4): built.** The only test edited is 16.3's `sizeBudget.test.ts`, for the budget revision below.
      - `frontend/scripts/checks/bundle.ts`, `sizeBudget.ts` and `authPackages.ts` as 16.3's contract says. `vite.config.ts` gains the build-only plugin `courtping:build-checks`: `generateBundle` runs `assertAuthPackages` with `this.getModuleInfo` and `authDir` `src/lib/auth`; `writeBundle` runs `measureBundle` with `HOME_ROUTE_MODULES` (`app/Boot.tsx`, `app/clients.ts`, `app/signedInBranch.ts`, `lib/auth/cognitoAuthConfig.ts`, `lib/api/HttpApi.ts`, what a cold `/home` loads), prints the three sizes and fails through `this.error`. `build` is `npm audit signatures && vite build && NODE_ENV=production tsx scripts/prerender.ts`.
      - Your decision: R6.3 and the design's D29 check 2 now say React imported directly by a `lib/auth/` module is the one exception, and React reached any other way fails.
    - **Recorded (16.4): your decision, the design's one budget revision.** `BUDGETS` in `frontend/scripts/checks/sizeBudget.ts` is now `{ homeRouteJs: 210_000, landingJs: 130_000, css: 30_000 }`: Home-route JS 210 KB (was 200), Landing_Page JS 130 KB (was 90), CSS unchanged at 30 KB. Reason: React 19 with react-dom and scheduler (about 67 kB gzip) plus react-router's data router (about 31 kB) cost about 99 kB to hydrate before any app code; the landing page is prerendered and its JS is deferred, so the HTML gives first paint without JS. Measured on 2026-12-29 at 123.61 kB (landing) and 200.38 kB (Home); the cheap reductions listed below made no useful difference.
      - Updated with it: R25.1 and R25.2 (new figures, byte counts and the reason); the design's "Performance budgets" table and a new paragraph under it recording the revision; 16.3's text above (marked superseded); the "why" comment in `features/home/HomeScreen.tsx` (200 → 210 KB). No other spec doc or `docs/` file names the old figures as current; the 15.2/16.3 records keep them as history.
      - Test change (authorised by this decision), in `frontend/test/scripts/checks/sizeBudget.test.ts`, still 24 cases: "are 200 kB, 90 kB and 30 kB gzip…" is now "are 210 kB, 130 kB and 30 kB gzip, in bytes of 1,000"; "pass at each limit" and the three "fail one byte above …" cases use 210,000 / 130,000 / 30,000 (boundaries kept, names unchanged); "report every budget exceeded…" uses Landing 140,000 instead of 124,410; "fail today's Landing_Page: 15.2's entry alone is 124.41 kB gzip" is replaced by "pass the build 16.4 measured: Home-route JS 200.38 kB, Landing_Page JS 123.61 kB, CSS 6.68 kB gzip"; "fails a 120 kB entry that gzip can't shrink below 90 kB…" is now "fails a 180 kB entry that gzip can't shrink below 130 kB…". Not added to the design's "Existing tests that change": that list covers only tests that existed before S10, and this file is new in S10 (16.3).
    - **Recorded (16.4): sizes (gzip, zlib default level), final.** The build passes: **Home-route JS 200.38 kB (budget 210), Landing_Page JS 123.61 kB (budget 130), CSS 6.68 kB (budget 30)**, printed by the plugin as `size check: Home-route JS 200.38 kB, Landing_Page JS 123.61 kB, CSS 6.68 kB (gzip)`. The breakdown below was measured before the decision and is unchanged.
      - **Home-route JS 200.38 kB (old budget 200, over by 0.38).** Entry `index` 123.26, `cognitoAuthConfig` 25.44, `schemas` (Zod) 23.33, `signedInBranch` 5.69, `query` 5.12, `queries` 3.44, `clients` 2.70, `courtHours` 2.23, `check` 1.93, `HttpApi` 1.37, `mutation` 1.16, `WeekHeatmap` 0.97, `EmptyState` 0.84, `Boot` 0.78, `Alert` 0.73, `VisuallyHidden` 0.45, `ApiContext` 0.38, `rolldown-runtime` 0.36, `errors` 0.21.
      - **Landing_Page JS 123.61 kB (old budget 90, over by 33.61):** `index` 123.26 plus `rolldown-runtime` 0.36. By module (pre-minify): react-dom 537 KB, react-router 221 KB, react-aria 96 KB plus react-aria-components 10 KB, react 17 KB, lucide 9 KB, scheduler 9 KB, app code about 30 KB. Split into their own chunks, React with react-dom and scheduler are 67.46 kB gzip and react-router 31.41 kB: 98.9 kB before any app code, so the 90 kB "React and the router" figure can't be met with these versions.
      - CSS 6.68 kB (budget 30): passes. Auth check passes: `@aws-crypto/sha256-js`, `@aws-crypto/util`, `@smithy/util-utf8`, `amazon-cognito-identity-js`, `tslib`. A probe with `authDir` pointing to `lib/authx` failed the build ("no bundled module is under …"); the config was restored byte-identical.
      - Tried and not kept (in-memory builds): one TanStack chunk (Home 201.62, Landing 125.88); `codeSplitting.inlineChunks` 2 to 8 KB (Landing about 131, Home 212 to 214); Oxc `mangle.toplevel` and `target` `es2022`/`esnext` (no change); `modulePreload.polyfill: false` (−0.18 kB, Home 200.19). No module is in two chunks, no development build ships, and the route table pulls in no screen code.
    - **Recorded (16.4): checks after the revision.** Each command ran under `perl -e 'alarm shift; exec @ARGV' 300`, Jest with `--forceExit`; none hung.
      - `frontend/test/scripts/checks`: 2 suites, 46 passed.
      - `npm run build -w frontend` passes: `npm audit signatures` (189 packages with verified signatures, 58 with attestations), `vite build` with the auth and size checks, then `prerender.ts` (`index.html`, `app.html`, `route-manifest.json`, 10 app routes). The existing "ESM syntax in a file loaded as CommonJS" config-loader warning now also names the three `scripts/checks/` files; it's a warning only.
      - `npx jest --selectProjects frontend-build`: 3 suites, 43 passed.
      - `tsc --noEmit -p frontend` and `npx eslint frontend` pass.
    - **Recorded (16.4): checks before the revision.** Each Jest run used `perl -e 'alarm shift; exec @ARGV' <s>` with `--forceExit`.
      - `frontend/test/scripts/checks`: 2 suites, 46 passed. `frontend/test/app`, `features` and `scripts`: 28 suites, 338 passed. `viteConfig.test.ts`: 1 passed.
      - `npm run build -w frontend`: `npm audit signatures` passes (58 packages with verified attestations), then the size check fails the build as above. With `prerender.ts` run by hand on that output, `npx jest --selectProjects frontend-build`: 3 suites, 43 passed.
      - `tsc --noEmit -p frontend`, `npx eslint frontend` and depcruise (235 modules, no violation) pass. `scripts/test/verify.test.ts` and `workspace.test.ts`: 95 passed.
    - _Requirements: 5.4, 6.3, 25.1, 25.2_

- [x] 17. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and paste the summary, suite counts and coverage lines (backend and frontend) here
  - Record R27 checks: the `git diff --stat main` paths of R27.1, R27.3 and R27.4; the S07 handler files unchanged (R27.2); the snapshot diff limited to R27.6 so far; no change to engine code or IAM (R27.7); the dependency list against R27.9
  - **Recorded (17): `npm run verify`** (exit 0, second run; the first is below):
    ```
    Verify summary:
      PASS  typecheck               11.7s
      PASS  lint                    12.6s
      PASS  layer-rules              0.9s
      PASS  unit                    31.2s
      PASS  frontend-build           6.0s
      PASS  integration              8.6s
      PASS  infrastructure-tests    44.2s
      PASS  synth                    8.5s
      PASS  audit                    2.1s
    All 9 steps passed.
    ```
    - `unit` (`jest --selectProjects unit frontend --coverage`, backend, scripts and frontend in one run): 212 suites,
      3,267 tests passed. Coverage `All files | 100 | 99.7 | 100 | 100` (statements, branches, functions, lines), no
      threshold error. Thresholded folders are all 100 on every measure: backend `backend/src/domain/{courts,
      notifications,preferences,shared,slots}`; frontend `frontend/src/features/alerts/model`,
      `frontend/src/lib/{api,auth,format}`. The only console output is `routes.test.tsx`'s 3 known Home `act` warnings.
    - `frontend-build`: `npm audit signatures`, `vite build` with the auth check, `size check: Home-route JS 200.38 kB,
      Landing_Page JS 123.61 kB, CSS 6.68 kB (gzip)` (budgets 210 / 130 / 30), `prerender: index.html, app.html,
      route-manifest.json (10 app routes)`, then `jest --selectProjects frontend-build`: 3 suites, 43 tests passed.
    - `integration`: 9 suites, 126 tests. `infrastructure-tests`: 19 suites, 2,117 tests, 7 snapshots passed.
      `synth`: all seven stacks (`TennisProd-Stateful`, `-Edge`, `-App`, `TennisDev-Stateful`, `-Edge`, `-App`,
      `TennisAccount`). `audit`: only GHSA-wp8c-jm64-5g84 on `parse5`, allowed by the exception.
    - **First run failed `unit` (flaky, not fixed).** The same tree's first run (`unit` 69.9 s instead of 31.2 s)
      failed 4 tests in 3 suites, each a wait timing out: `ConfirmScreen` "R8.4 the code input › is one numeric…" and
      `ResetPasswordScreen` "R23.5 … an empty form shows the error summary…" (the first case of each suite;
      `expectScreen`'s `waitFor` gave up while the lazy route chunk still showed the skeleton), and `AlertsScreen`
      "R16.5 … is normal below 45…" and "R16.9 … asks Discard changes?…" (Jest's 5 s test timeout). The 3 suites
      then passed alone (37 tests), the whole `unit frontend --coverage` run passed (212 suites, 3,267 tests), and so
      did the second verify. Nothing was changed between runs. These cases are load-sensitive: a busy machine can
      fail verify. Raising their timeouts would change test code outside this task, so it's left to you.
  - **Recorded (17): R27 checks.** `main` and `HEAD` are both `856079b` (S09 merged). Untracked files counted with
    `git status --porcelain`.
    - R27.1: `git diff --stat main -- legacy har docs/reference SPEC.md ARCHITECTURE.md` is empty. The only untracked
      file there is `docs/reference/CLUBSPARK_PROVIDER_INVESTIGATION.md`, the S12 investigation (with the untracked
      `.kiro/specs/12-clubspark-provider/` and `backend/test/fixtures/clubspark/`); not S10's, left untouched.
    - R27.2: `backend/src/entrypoints/` differs from `main` only in `api/mappers.ts` (+23, no deletion: two type
      imports, `CourtList` and `Court` imports and the new `toCourtsResponse`) plus the untracked
      `createListCourtsHandler.ts` and `list-courts.ts`. The S07 handler files (`createGetPreferencesHandler.ts`,
      `createPutPreferencesHandler.ts`, `createListNotificationsHandler.ts`, `get-preferences.ts`,
      `put-preferences.ts`, `list-notifications.ts`), `shared/` and every existing mapper function are unchanged.
    - R27.3: `git diff --stat main -- backend/src/domain backend/src/application/ports backend/src/adapters/dynamodb`
      is empty, with no untracked file.
    - R27.4: `git diff --stat main -- backend/src/adapters` is `BetterProvider.ts | 11 +++++++++++`, only
      `bookingUrlTemplate` and its comment (as recorded at 5), with no untracked file.
    - R27.5 and R27.6: `git diff --numstat` on the snapshot file is 358 / 8, the same as at 3.2. All 12 hunks are in the
      `TennisDev-App` and `TennisProd-App` entries; Stateful, Edge and `TennisAccount` are unchanged, so the user pool
      and SPA client are too. Each App entry adds only the 7 ListCourts resources named at 3.2. The 8 removed lines
      are all `S3Key`s, replaced by the same 4 new keys per entry recorded at 3.2. No site hash or HTML change yet
      (18.1).
    - R27.7: `backend/src/entrypoints/engine/` and the use cases, composition and config the engine uses are
      unchanged. Under `infrastructure/lib` and `bin` only `PreferencesApi.ts` changed: the `ListCourts`
      `TennisFunction` (no grant) and its route. The snapshot has no other changed resource, so the schedules, queues,
      event source mappings and existing IAM statements are as on `main`.
    - R27.8: the renamed or changed existing cases are all on the design's list: the 3 → 4 counts in
      `PreferencesApi.test.ts` (its `R4.1` describe, the route-key, integration, permission and function cases, and
      "holds exactly the preferences, notifications and courts paths"), verify's "S10 R5.1 lists the nine steps in
      order" (4.1), and the 63 awaited `fc.assert` callbacks (case names unchanged). The other changed test helpers
      are mechanical: `httpEvents.ts` gains the `http-list-courts` fixture name, and `cruise-layers.mts` gains a
      `--rules=` option for `frontendRules`.
    - R27.9: the root `package.json` adds only the `frontend` workspace, `tsc --noEmit -p frontend` in `build` and
      `eslint-plugin-react-hooks` 7.1.1 (plus a trailing newline). `frontend/package.json` declares exactly the 10
      runtime dependencies (4.2's list, `@tennis/api-contracts` 0.0.0 and `zod` 4.6.7) and 12 devDependencies of 4.2,
      all exact. Against `main`'s lock, `package-lock.json` adds 166 entries (155 top-level), removes none and
      re-versions none. All of them except the two workspace entries (`frontend`, `node_modules/@tennis/frontend`)
      are dependencies of those declared packages: checked by walking the lock's resolution from them.
    - Outside S10, left untouched: `.kiro/specs/06-matching-and-notification/tasks.md` (16.5 ticked) and
      `docs/development/SPEC_IMPLEMENTATION_PLAN.md` (the 2026-12-28 build order and the S12 entry) are modified, and
      `.kiro/specs/00-dev-workflow/` and the `tasks.meta.json` files of S01 to S07 and S09 are untracked.
  - _Requirements: 5.1, 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 27.8, 27.9_

- [x] 18. Wire the built app into WebHosting and add the search routing
  - [x] 18.1 Point the App stack at the built app
    - Starts only once S09 is merged to `main` (see Conventions). Re-read S09's as-built `WebHosting`, `webContent.ts` and `AppStack`; if they differ from design D22 to D26, stop and ask
    - Tests first: S09's `WebHosting.test.ts` reads its Site_Dir from `infrastructure/test/fixtures/site/` (path change only); new `S10` cases that `AppStack` passes `frontend/dist` and that `renderIndexHtml` renders both built HTML files with the policy and no Csp_Placeholder
    - Then `git mv infrastructure/site infrastructure/test/fixtures/site` and point `AppStack` at `frontend/dist`
    - **Recorded (18.1): S09 as built.** Matches D22 to D26: `WebHostingProps.siteDirectory`; `AssetsDeployment`
      uploads `<siteDirectory>/assets/` (immutable); `EntryDeployment` renders only `index.html` and adds
      `config.json` (`no-cache`, invalidating those two paths); the routing function still rewrites every extensionless
      path to `/index.html`. So until 18.2 to 18.5, `app.html` and `route-manifest.json` aren't deployed and app routes
      would get the prerendered landing page: don't deploy dev before 18.5.
    - **Recorded (18.1): tests.** Path changes only (D22 list): `WebHosting.test.ts` and `webContent.test.ts`
      `SITE_DIRECTORY`, `webContent.property.test.ts` `SITE_TEMPLATE`, each now `test/fixtures/site`, plus the two
      header comments naming the path. New in `app.test.ts`: `S10 R26.1` inside `buildApp(%s)` (per App stack, for both
      stage sets: `AssetsDeployment` uploads exactly `frontend/dist/assets/`, compared byte for byte; the deployed
      `index.html` is `frontend/dist/index.html` with the stage's `contentSecurityPolicy` in place of the placeholder,
      its API origin a deploy-time marker), `S10 R26.3` (`index.html` and `app.html` rendered: the policy in the one CSP
      `<meta>` right after `<meta charset>`, no placeholder) and `S10 R26.5 builtSiteDirectory` (12 tests). Before the
      change, 13 failed: the 3 S09 R9.6 template cases (ENOENT), the 8 R26.1 and the 2 R26.5 cases; R26.3 already
      passed, as the build and `renderIndexHtml` already fit.
    - **Recorded (18.1): change.** `git mv` staged only the two renames (`index.html`, `assets/placeholder.css`).
      `AppStack.ts` passes `builtSiteDirectory(FRONTEND_DIST)` (`frontend/dist`, resolved from `lib/stacks`).
      `builtSiteDirectory` is a small exported guard (my addition for R26.5): it throws
      `<path>/index.html is missing. Run npm run build -w frontend first.` so the app-level tests and a direct
      `cdk synth` fail with R5.5's message instead of an ENOENT inside `WebHosting`. `WebHosting.ts` and
      `webContent.ts` are unchanged. `INFRASTRUCTURE.md` still names `infrastructure/site/`; left for 21.2.
    - **Recorded (18.1): snapshots.** After `npm run build -w frontend`, `npm test -w infrastructure` failed only the
      two App snapshots (2,127 of 2,129 passed). `-u` updated 2 of 7. Compared with the snapshot before this task, 4
      lines changed, 2 per App entry, all `SourceObjectKeys`:
      `WebHostingAssetsDeploymentCustomResource704E928E` `d89671e3…dc01` → `023dc580…5251` (the `frontend/dist/assets`
      zip) and `WebHostingEntryDeploymentCustomResource12C33E5A`'s `index.html` source `7335d86a…569b` →
      `361a11f3…098f` (its `config.json` key is unchanged). The rendered HTML sits in that staged asset, not the
      template: `cdk.out/asset.361a11f3…/index.html` holds S09's policy with `<<marker:0xbaba:0>>` as the API origin.
      Against `HEAD`, `git diff --numstat` on the snapshot file is 362 / 12 (3.2's 358 / 8 plus these 4). Stateful,
      Edge and `TennisAccount` are unchanged. After `-u`: 19 suites, 2,129 tests, 7 snapshots passed. Since the keys
      follow the build, any later frontend change regenerates them.
    - **Recorded (18.1): synth and checks.** `npm run synth -- --quiet` synthesises all seven stacks with no cdk-nag
      or RequireRetention finding and no warning (`validation-report.json` has no plugin reports). Each App stack still
      has 36 `aws:cdk:acknowledged-rules`, the same as at 3.2. `tsc --noEmit -p infrastructure` and `npm run lint`
      pass.
    - _Requirements: 26.1, 26.2, 26.3, 26.5_
  - [x] 18.2 Write failing tests for the search routing function
    - `infrastructure/test/webContent.test.ts`: new `S10` cases for `routingFunctionCode` with a Route_Manifest: `/` → `/index.html`; each app route → `/app.html`; dotted paths unchanged; `/home/` and `/Home` → 301 to `/home`; `/no-such-page` → 404 with the "Page not found" body, a link to `/` and no `<script>`; the S09 `www.` cases still pass unchanged; the code is under 10 KB
    - New `webContent.routing.property.test.ts`: Property 11, running the generated code in a Node `vm` context as S09's tests do
    - **Recorded (18.2): parameter shape.** `RoutingOptions` gains an optional `routeManifest` (`{ publicPages: { path,
      file }[]; appRoutes: string[] }`, the build's format). Given, the function routes as D37; absent, it keeps S09's
      R7.2 rewrite, so every S09 case (R7.1 to R7.5, Properties 1 and 2) runs unchanged and no existing test changes.
      The tests declare the manifest type locally and pass options as a variable, so they compile before and after
      18.3 (which should export its own `RouteManifest`).
    - **Recorded (18.2): contract for 18.3** (also in the header of the new `S10` section in `webContent.test.ts`), in
      this order: (1) a listed host gets S09's 301 for every path, `https://<canonicalHost><uri as received>`, query
      dropped, no body (R31.2), so `www.` plus `/Home?pause=1` takes two hops and loses the query on the first;
      (2) a last segment holding a `.` returns the request unchanged; (3) an exact public page path becomes
      `/<file>`, an exact app route `/app.html`, every other field kept; (4) a known-path variant (the URI lower-cased,
      every trailing `/` removed, `/` when empty, equal to a manifest path but not the URI itself, so `//` counts as a
      variant of `/`) gets 301 "Moved Permanently" with `location` `https://<canonicalHost><path>` plus `?` and the
      query rebuilt from `querystring` (`name=value` in order, a `multiValue` entry once per value) when there is one,
      no body; (5) anything else gets 404 "Not Found" with `content-type: text/html; charset=utf-8`,
      `cache-control: no-cache` and `body: { encoding: "text", data }`: an HTML page starting `<!doctype html>`,
      holding `<title>Page not found</title>` and `<a href="/">`, under 2 KB, no `<script`, `on…=` or `javascript:`,
      the same for every path. Query values in the tests are RFC 3986 unreserved characters only, so whether 18.3
      escapes them isn't pinned. No-host requests route as a non-redirect host.
    - **Recorded (18.2): tests.** `webContent.test.ts`: 6 new `S10` blocks (44 cases) after S09's R7.5 block.
      New `webContent.routing.property.test.ts`: Property 11 over generated manifests, hosts (listed, other, missing)
      and five path kinds (public page, app route, variant, dotted, other), 100 runs. Run with `--runTestsByPath` on
      both files: 30 failed, 44 passed. Failing: Property 11, "embeds the manifest", the public-page and 10 app-route
      rewrites, the no-host routing case, the 8 variant 301 cases, the 7 404 cases and the unlisted-`www` routing
      case. Passing already (the current function ignores the manifest and these outcomes coincide): the two R31.6
      compile and 10 KB cases, `/` → `/index.html`, the 7 dotted paths and the 5 listed-`www` cases. All S09 cases
      pass. Checked against a throwaway reference implementation in a temporary `test/` copy (deleted, `lib/`
      untouched): all 77 cases in the two files plus S09's property file passed, and each of five faults (404 body
      reflecting the path, query dropped on the canonical 301, one trailing slash stripped, no `cache-control` on the
      404, no lower-casing) failed matching cases and Property 11. `eslint` passes on both files; `tsc --noEmit -p
      infrastructure` errors only in 18.4's `robotsTxt.test.ts` (no `robotsTxt` export yet).
    - **For 18.3:** `WebHosting.test.ts` "R7.6 … runs routingFunctionCode for …" compares the deployed code with
      `routingFunctionCode({ canonicalHost, redirectHosts })`; once `WebHosting` passes the manifest, that expected
      call needs the same `routeManifest` (a construct-props change, in 18.4's file).
    - _Requirements: 31.1, 31.2, 31.3, 31.6_
  - [x] 18.3 Extend `routingFunctionCode` to take the Route_Manifest
    - The manifest is read from `frontend/dist` at synthesis and passed to `WebHosting`; S09's options keep their meaning
    - **Recorded (18.3): change.** `webContent.ts` exports `RoutePage`, `RouteManifest` and `parseRouteManifest`
      (exact keys; paths `/` plus lower-case `[a-z0-9-]` segments, no `.` or trailing slash; files lower-case
      `….html`; no path listed twice). `RoutingOptions.routeManifest` is optional: absent, the S09 source is returned
      byte for byte; given, the manifest is re-checked and embedded as one JSON `ROUTES` map (path → `/<file>` or
      `/app.html`, read with `hasOwnProperty`), and the handler runs the 18.2 contract in order, with the 404 page a
      fixed `NOT_FOUND` string (`lang="en-GB"`, no style or script). Query values are joined as CloudFront passes
      them, as AWS's normalise-query-string example does. Code over 10 KB fails synthesis; with today's manifest it is
      2,099 bytes. `WebHostingProps` gains a required `routeManifest`; `AppStack` passes
      `builtRouteManifest(siteDirectory)`, a guard next to 18.1's `builtSiteDirectory` that throws
      `<path>/route-manifest.json is missing. Run npm run build -w frontend first.` or `… is not a valid Route_Manifest
      (<reason>). Run npm run build -w frontend again.` (checked by hand on seven bad files; no test, as this sub-task
      adds none). The `listBucketSecurityRisk` reason now describes the new routing; it lives only in
      `*.metadata.json`, not the templates.
    - **Recorded (18.3): mechanical test changes.** `WebHosting.test.ts`: a `ROUTE_MANIFEST` constant read from
      `fixtures/site-s10/route-manifest.json`, passed by `newWebHostingApp` (both blocks), and S09's "R7.6 … runs
      routingFunctionCode for …" expects `routingFunctionCode({ …, routeManifest: ROUTE_MANIFEST })`.
    - **Recorded (18.3): Property 11's oracle.** Property 11 fails on some seeds (e.g. `-906130839`): query names may be
      integer-like (`0`), the test builds `querystring` with `Object.fromEntries`, and a JS object lists integer keys
      first, so `[["_","_"],["0","A"]]` comes back as `?0=A&_=_` while the oracle expects `?_=_&0=A`. No implementation
      can recover that order (CloudFront hands the function the same kind of object). A throwaway copy with names
      starting with a non-digit passed 5,000 runs (deleted). **Your decision: change the generator.** Query names in
      `requestPartsArb` are now `/^[A-Za-z_-][A-Za-z0-9_-]{0,9}$/`, with a comment saying why; the case name and
      oracle are unchanged. Afterwards both routing files passed five runs in a row (74 of 74 each time).
    - **Recorded (18.3): checks.** Before that change, the two webContent files and S09's property file: 76 of 77
      passed (Property 11 failed on some seeds). `WebHosting.test.ts` and `app.test.ts`: 709 tests, 30 failed, all 18.4's (for 18.5);
      R7.6 passes. `tsc --noEmit -p infrastructure` reports only `robotsTxt.test.ts`; `npm run lint` passes. Whole
      suite with `-u`: 2,243 tests, 35 failed (18.4's 30 + `robotsTxt` 4 + Property 11), 2 of 7 snapshots updated.
      The App snapshot diff is only the `WebHostingRouting` `FunctionCode` string, +28 / −6 lines per App stack (the
      `ROUTES` and `NOT_FOUND` constants, three helpers and the new handler body); no asset key changed. Against
      `HEAD`, `--numstat` is 418 / 24 (18.1's 362 / 12 plus these). `npm run synth -- --quiet` stops at cdk.json's
      `tsc` step on 18.4's `robotsTxt.test.ts`, so it was run as `npm run synth -- --quiet --app "npx tsx bin/app.ts"`:
      seven stacks, no cdk-nag or RequireRetention finding, no warning, empty `pluginReports`, 36 acknowledged rules
      per App stack as before.
    - _Requirements: 31.1, 31.2, 31.3, 31.6_
  - [x] 18.4 Write failing tests for the entry deployment and `robots.txt`
    - `infrastructure/test/WebHosting.test.ts`: new `S10` cases: every `.html` file in the Site_Dir is rendered and deployed with `no-cache`; `config.json` unchanged; `robots.txt` deployed with `no-cache`, prod allowing all and dev `Disallow: /`; the invalidation paths are exactly the deployed entry files; the `assets/` deployment unchanged
    - **Note (18.4, your decision): two S09 cases changed.** With S09's fixture, R31.4's `robots.txt` breaks two
      `R9.2` cases, so both gain it in name and expectation: "… invalidating /index.html and /config.json" →
      "… invalidating /index.html, /config.json and /robots.txt" (paths `/config.json`, `/index.html`, `/robots.txt`),
      and "R9.2 EntryDeployment uploads exactly index.html and config.json" → "… exactly index.html, config.json and
      robots.txt". Added to design "Existing tests that change", R26.2 and R27.8. Mechanical: `newWebHostingApp` and
      `build` take an optional `siteDirectory` (default S09's fixture).
    - **Recorded (18.4): tests.**
      - New fixture `infrastructure/test/fixtures/site-s10/`: `index.html` and `app.html` (each with the Csp_Placeholder
        once), `assets/fixture.css` and a `route-manifest.json`. S09's fixture is unchanged.
      - `WebHosting.test.ts`: new top-level `S10 WebHosting for %s with a built Site_Dir (index.html and app.html)`
        over the same five configs (14 cases each): the fixture's contents; `S10 R31.4 the entry deployment` (uploads
        exactly every top-level `.html` file plus `config.json` and `robots.txt`; no `route-manifest.json` in either
        deployment; each `.html` is `renderIndexHtml(<file>, contentSecurityPolicy(...))` with no placeholder; still two
        deployments, `EntryDeployment` at the root, `no-cache`, no prune; `DistributionPaths` exactly `/app.html`,
        `/config.json`, `/index.html`, `/robots.txt` and equal to the uploaded keys); `S10 R26.4 config.json is
        unchanged`; `S10 R31.5 robots.txt is the <stage> file` (R31.5 literals, keyed on `config.stage`, so the
        `retainData` and `siteWwwRedirect` variants catch the wrong key; no sitemap); `S10 R26.4 the assets/ deployment
        is unchanged` (prefix, immutable, no prune, no invalidation, exactly `site-s10/assets/`, the dependency and both
        pinned logical IDs).
      - New `infrastructure/test/robotsTxt.test.ts`, `R31.5 robotsTxt(stage)`: prod `"User-agent: *\nAllow: /\n"`, dev
        `"User-agent: *\nDisallow: /\n"`, neither names a sitemap (4 cases).
    - **Recorded (18.4): the contract for 18.5.** `export function robotsTxt(stage: StageName): string` in
      `webContent.ts`, returning exactly the two literals above (LF, trailing newline). `WebHosting` reads the stage
      from `props.config.stage`; no new prop. `EntryDeployment` (same construct ID) sources: `Source.data(<file>,
      renderIndexHtml(<file's text>, policy))` for every top-level `*.html` in `siteDirectory`, the unchanged
      `config.json`, and `Source.data("robots.txt", robotsTxt(config.stage))`; `cacheControl` stays
      `[CacheControl.noCache()]`, `prune: false`; `distributionPaths` is `/<key>` for exactly those files.
      `route-manifest.json` and any other non-HTML root file is not deployed. `AssetsDeployment` is unchanged.
    - **Recorded (18.4): checks.** `npm test -w infrastructure -- --runTestsByPath test/WebHosting.test.ts
      test/robotsTxt.test.ts` (with a 600 s alarm): 487 tests, 34 failed and 453 passed. The failures: the 4
      `robotsTxt` cases (`robotsTxt is not a function`); the 2 changed `R9.2` cases × 5 configs; and per config, S10's
      "uploads exactly every .html file…", "app.html is renderIndexHtml…", "invalidates exactly the deployed entry
      files…" and "robots.txt is the <stage> file" (20). Every other S09 case and the other S10 cases pass already
      (`index.html` render, `config.json`, no `route-manifest.json`, `no-cache`, `assets/`). "Names no sitemap"
      passes vacuously until `robots.txt` exists. `tsc --noEmit -p infrastructure` reports only
      `robotsTxt.test.ts`'s missing `robotsTxt` export; ESLint on both test files passes. 18.3 note: if it adds a
      `WebHostingProps` field (the manifest), the shared `newWebHostingApp` needs it once, for both blocks.
    - _Requirements: 31.4, 31.5, 26.4_
  - [x] 18.5 Extend the entry deployment
    - Add a pure `robotsTxt(stage)` to `webContent.ts`; render each HTML file with `renderIndexHtml`; regenerate snapshots and record the diff (R27.6)
    - **Recorded (18.5): change.** `webContent.ts` exports `robotsTxt(stage: StageName)` (type-only import of
      `StageName` from `../config`, which R7.3's scan allows), returning the two 18.4 literals. `WebHosting.ts`:
      `EntryDeployment` (same ID) lists the top-level regular `*.html` files of `siteDirectory` with
      `readdirSync(…, { withFileTypes: true })`, sorted, and adds `Source.data(<file>, renderIndexHtml(<text>, policy))`
      for each, then the unchanged `config.json` source and `Source.data("robots.txt", robotsTxt(config.stage))`;
      `distributionPaths` is `/<key>` for those keys, sorted (`/app.html`, `/config.json`, `/index.html`,
      `/robots.txt` for the build). `cacheControl`, `prune`, the dependency on `AssetsDeployment` and
      `AssetsDeployment` itself are unchanged; `route-manifest.json` isn't deployed. No new prop or resource, so no
      cost change. `renderIndexHtml` (unchanged, R26.4) still says "index.html must hold …" when any page lacks the
      placeholder, so a broken `app.html` gets that message.
    - **Recorded (18.5): checks.** `WebHosting.test.ts` + `robotsTxt.test.ts`: 487 of 487 passed (34 failed before).
      `app.test.ts`: 226 of 226. `tsc --noEmit -p infrastructure` and `npm run lint` pass. Whole suite: 2,243 tests,
      2 failed, both App snapshots; `-u`: 2,243 passed, 2 of 7 snapshots updated. The diff, per App stack and only in
      `WebHostingEntryDeploymentCustomResource12C33E5A`: `DistributionPaths` gains `/app.html` and `/robots.txt`
      (sorted); `SourceBucketNames` gains two CDK assets bucket entries; `SourceMarkers` gains `app.html`'s API-origin
      marker and an empty `{}` for `robots.txt`; `SourceMarkersConfig` gains `{}`; `SourceObjectKeys` gains `app.html`
      `96abc096…4fe4` (both stages) before the unchanged `index.html` `361a11f3…098f` and `config.json`
      `020d9c6b…22ab`, and `robots.txt` after them: dev `c9196f60…e54e` (`Disallow: /`), prod `47fa9c58…bd47`
      (`Allow: /`), checked in `cdk.out`. The `assets/` key, the routing function, Stateful, Edge and `TennisAccount`
      are unchanged. Against `HEAD`, `--numstat` is 450 / 26 (18.3's 418 / 24 plus 16 / 1 per App stack).
      `npm run synth -- --quiet` (now without the `--app` workaround) synthesises all seven stacks with no cdk-nag or
      RequireRetention finding and no warning, empty `pluginReports`, 36 acknowledged rules per App stack as before.
    - _Requirements: 31.4, 31.5, 26.4, 27.6_
  - [x] 18.6 Run verify
    - Run `npm run verify` and paste the summary
    - **Recorded (18.6): `npm run verify`** (exit 0, first run, so no rerun was needed and no flaky case showed up):
      ```
      Verify summary:
        PASS  typecheck                8.8s
        PASS  lint                    10.6s
        PASS  layer-rules              0.9s
        PASS  unit                    29.2s
        PASS  frontend-build           6.0s
        PASS  integration              9.5s
        PASS  infrastructure-tests    39.0s
        PASS  synth                    7.8s
        PASS  audit                    2.2s
      All 9 steps passed.
      ```
      - `unit` (`jest --selectProjects unit frontend --coverage`): 212 suites, 3,267 tests passed (same as task 17).
        Coverage `All files | 100 | 99.7 | 100 | 100` (statements, branches, functions, lines), no threshold error.
        The only console output is `routes.test.tsx`'s 3 known Home `act` warnings.
      - `frontend-build`: `npm audit signatures`, `vite build` with the auth check, `size check: Home-route JS
        200.38 kB, Landing_Page JS 123.61 kB, CSS 6.68 kB (gzip)` (budgets 210 / 130 / 30), `prerender: index.html,
        app.html, route-manifest.json (10 app routes)`, then `jest --selectProjects frontend-build`: 3 suites, 43 tests.
      - `integration`: 9 suites, 126 tests. `infrastructure-tests`: 21 suites, 2,243 tests, 7 snapshots passed (task
        17 had 19 suites and 2,117 tests; 18.x added `robotsTxt.test.ts` and `webContent.routing.property.test.ts`).
        Its console output is the unchanged `RequireRetention.test.ts` logging CloudFormation-Validate W3011 for its
        deliberately unprotected fixture stacks. `synth` (`cdk synth --strict --quiet`): all seven stacks
        (`TennisProd-Stateful`, `-Edge`, `-App`, `TennisDev-Stateful`, `-Edge`, `-App`, `TennisAccount`). `audit`:
        only GHSA-wp8c-jm64-5g84 on `parse5`, allowed by the exception.
    - _Requirements: 5.1_

- [x] 19. Write the smoke suite
  - [x] 19.1 Write the Playwright suite
    - `frontend/playwright.config.ts` with the iPhone 15 (WebKit), Pixel 8 (Chromium) and Desktop Chrome projects and a `BASE_URL` from the environment; `frontend/e2e/smoke.spec.ts` covering R28.4 and R28.5, with a `securitypolicyviolation` listener on every page (Property 8), and axe run on every page by passing `axe-core`'s `axe.min.js` source to `page.evaluate`. It must not use `page.addScriptTag`, because an injected inline script would itself break the Csp. The test user's email and password come from environment variables and are never logged
    - `frontend/e2e/search.spec.ts` for the R28.10 HTTP checks (statuses, redirects, the `<h1>` in `/`'s HTML with JavaScript disabled, dev's `robots.txt`)
    - `test:e2e:dev` script; Playwright output folders ignored
    - Each page is also checked at 320 px and 1440 px wide for no horizontal scroll (`scrollWidth <= clientWidth`)
    - The agent doesn't run the suite against AWS; it runs `npx playwright test --list` to show the cases parse
    - **Recorded (19.1): files.**
      - `frontend/playwright.config.ts`: `testDir: ./e2e`; projects `iPhone 15`, `Pixel 8` (smoke only) and `Desktop Chrome` (smoke and search) from Playwright's device list; `baseURL` is `BASE_URL`, else `config.devSite` read from `frontend/package.json`; one worker (the stage's API allows 2 rps, burst 10); 180 s per test; `list` reporter with trace and video off, because an HTML report or trace records typed values such as the password.
      - `frontend/e2e/support.ts`: `watchCsp` (an `exposeBinding` plus an init-script `securitypolicyviolation` listener on every document, with a console "Refused to … Content Security Policy" backstop; Property 8); `expectNoAxeViolations` (`page.evaluate` of `axe-core/axe.min.js`'s source once per document, then `axe.run(document)` with the component tests' WCAG 2.2 AA and best-practice tags, colour contrast and landmarks on; no `addScriptTag`); `expectNoHorizontalScroll` (320 px and 1440 px, `scrollWidth − clientWidth ≤ 0`, then the project's viewport back); `checkScreen` (the `<h1>`, nothing `aria-busy` in `<main>`, axe, both widths, no violation so far); `press` (clicks the `<label>` round React Aria's hidden checkbox and switch inputs); `testUser`.
      - **Test users (agent's decision, for your review):** the first-run setup only shows for a user with no saved preferences (R13.6), and there is no API to delete them, so the three projects can't share one user. `E2E_EMAIL` is a base address and each project signs in as `<local>+<project-slug>@<domain>` (`iphone-15`, `pixel-8`, `desktop-chrome`) with the one `E2E_PASSWORD`. A missing variable fails the test at its first line with "Set E2E_EMAIL and E2E_PASSWORD …"; neither value appears in any message or assertion output (token and password comparisons assert booleans).
      - `frontend/e2e/smoke.spec.ts`, two tests per project in file order. `R28.4 …`: Landing, Sign in, Setup (Highbury only, "Weekday evenings", "Turn on alerts", PUT 200, `/home`), Home and a reload, `/alerts` showing the saved values before and after a reload, pause (switch, PUT 200, still paused after a reload) and Resume (PUT 200), History through "See all", then pause again so dev's SES sandbox doesn't retry alerts to the test address into `UserNotificationDlq` before clean-up, Account and Sign out (Landing_Page, no refresh token left in `localStorage`). `checkScreen` runs on 10 screens: Landing, Sign in, the three setup steps, Home, Alerts, Home paused, History, Account. `R28.5 …`: signs in, moves the Auth_Library's stored `clockDrift` an hour ahead (the app's `CognitoAuth` instance is inside the bundle, so the library's own expiry check forces the refresh at the next start-up), reloads, and checks that `GetTokensFromRefreshToken` answers 200, the first API request after it answers 200 and carries the new ID token, and the stored refresh token changed; it prints `[<project>] R28.5 refresh token rotated …` for the evidence and adds an `R28.5` annotation.
      - `frontend/e2e/search.spec.ts` (Desktop Chrome): `HEAD /` and `/home` 200; `GET /no-such-page` 404 with the "Page not found" body, a link to `/` and no `<script`; `HEAD /home/` and `/Home` 301 with `location` `<BASE_URL>/home`; `GET /` holds exactly one `<h1>`, `LANDING.promise`; with `javaScriptEnabled: false` the page shows that `<h1>`; `robots.txt` is exactly `User-agent: *\nDisallow: /\n`. No redirect is followed.
      - `frontend/package.json`: `test:e2e:dev` is `BASE_URL="$npm_package_config_devSite" playwright test`, so it always targets dev. `frontend/tsconfig.json` includes `e2e/**/*.ts` and `playwright.config.ts`, so the root `build` (`tsc --noEmit -p frontend`, still last) type-checks them; ESLint already covers `frontend/**`. The Frontend_Project's `testMatch` is `frontend/test/**`, so Jest doesn't load `e2e/`. The `.gitignore` entries from 4.2 (`frontend/test-results/`, `playwright-report/`, `blob-report/`, `playwright/.cache/`) already cover the output; no change.
    - **Recorded (19.1): checks.** `npx playwright test --list` (from `frontend/`, no browsers installed): 12 tests in 2 files (2 smoke × 3 projects, 6 search in Desktop Chrome); `npm run test:e2e:dev -w frontend -- --list` gives the same. `npm run build` passes; `npx eslint frontend` passes; `jest --selectProjects frontend --listTests` lists 66 files, 0 under `e2e`; `scripts/test/workspace.test.ts` and `fcAssert.test.ts` pass (53 tests). Not run against a stage: untested so far are the label clicks, Playwright's `evaluate`, binding and init script under the Csp in WebKit, and the clock-drift refresh; 20.4 is the first real run.
    - _Requirements: 22.1, 23.1, 24.4, 28.4, 28.5, 28.10_

- [x] 20. Dev deploy and evidence (USER-RUN)
  - [x] 20.1 Prepare and review the diff
    - The agent runs `npm run build` and `npm run verify` and pastes the summary; the user runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/` and pastes it; the agent checks it against R28.1
    - **Recorded (20.1): `npm run build`** passes (all five `tsc --noEmit` projects). **`npm run verify`** (exit 0,
      first run, no rerun needed, no flaky case showed up; log `/tmp/s10-verify-20.log`; no process from the
      cancelled earlier attempt was still running):
      ```
      Verify summary:
        PASS  typecheck                9.8s
        PASS  lint                    12.9s
        PASS  layer-rules              1.0s
        PASS  unit                    36.6s
        PASS  frontend-build           6.0s
        PASS  integration              8.4s
        PASS  infrastructure-tests    50.9s
        PASS  synth                    8.4s
        PASS  audit                    2.7s
      All 9 steps passed.
      ```
      Same counts as 18.6: `unit` 212 suites, 3,267 tests, coverage `100 | 99.7 | 100 | 100` (only the 3 known Home
      `act` warnings); `frontend-build` size check 200.38 / 123.61 / 6.68 kB gzip, prerender with 10 app routes, 3
      suites, 43 tests; `integration` 9 suites, 126 tests; `infrastructure-tests` 21 suites, 2,243 tests, 7
      snapshots passed (none written); `synth` all seven stacks; `audit` only GHSA-wp8c-jm64-5g84 on `parse5`,
      allowed by the exception.
    - **Recorded (20.1): the diff is of the current tree.** Before build and verify, the three `TennisDev-*`
      templates in `cdk.out` (written 10:27, by the user's `cdk diff`) were copied aside; after verify's `synth`
      (10:34) all three are byte-identical to the copies, so build and verify changed no hash and the diff needs no
      re-run. The template's keys are the diff's: worker `a8c0fa3c…afb4`, GetPreferences `a0a5b540…ef2d`,
      PutPreferences `abed4caf…85e4`, ListNotifications `feaf4263…944b`, ListCourts (new) `d539d64f…2ec5`;
      `AssetsDeployment` `023dc580…5251`; `EntryDeployment` `96abc096…4fe4` (app.html), `361a11f3…098f`
      (index.html), `020d9c6b…22ab` (config.json), `c9196f60…e54e` (dev robots.txt, `User-agent: *` /
      `Disallow: /`). The five site keys equal the App snapshot's. The snapshot's Lambda `S3Key`s differ from
      `cdk synth`'s, as at 3.2 (the test synthesis bundles differently); the snapshot test passed unchanged, so the
      code is the same. The other four engine functions (orchestrator, stream handler, subscription sync, notifier)
      keep their keys, so they don't appear in the diff (R27.7).
    - **Recorded (20.1): R28.1 result: met.** `TennisDev-Stateful`: no differences (Cognito user pool and SPA
      client, tables unchanged, R27.5). `TennisDev-Edge` (pulled in as a dependency): no differences (certificate
      and web ACL unchanged). `TennisDev-App`: 7 added resources, the R27.6 courts set
      (`PreferencesApiListCourtsLogs87F2307B`, `…FunctionServiceRoleA9EA6ACA`,
      `…FunctionServiceRoleDefaultPolicy19B7B6B2`, `…Function92FCEE66`, integration `…GETcourtsListCourtsE0A75568`,
      permission `…GETcourtsListCourtsPermissionC6335647`, route `PreferencesApiGETcourts0EAB2284`); 4 `Code.S3Key`
      updates (worker and the three S07 functions); the `WebHostingRouting` code (R31, 2,076 bytes, dev host
      `dev.courtping.net`, no redirect hosts); and the two `Custom::CDKBucketDeployment` property updates (the site's
      asset hash and rendered HTML, and R31.4's entry files). Nothing removed. Assessment:
      - *"May be replaced" on the two bucket deployments:* `cdk diff` marks every property of a custom resource
        that way because it has no schema for them. CloudFormation replaces a custom resource only if the handler
        returns a new physical ID. The handler in use (`@aws-cdk/aws-s3-deployment:modernResource`, Node.js, from
        aws-cdk-lib 2.279.0) allocates `aws.cdk.s3deployment.<uuid>` only on `Create`; on `Update` it returns none,
        so the old ID is kept and the update is in place. Neither resource sets `RetainOnDelete`, so it defaults to
        true: no delete-prefix runs on update or delete. `EntryDeployment` has `Prune: false`, so it only overwrites
        or adds `app.html`, `index.html`, `config.json`, `robots.txt` and invalidates those four paths.
        `AssetsDeployment` (`assets/`, also `Prune: false`) adds the new hashed files and keeps S09's. No site file
        is deleted and the bucket is never empty, so there is no downtime; old `assets/` files stay as unused
        objects (a few kB).
      - *Marker alignment:* the template has 4 `SourceObjectKeys` (app.html, index.html, config.json, robots.txt)
        and 3 `SourceMarkers` / `SourceMarkersConfig` entries (`{}`, `{}`, `{jsonEscape: true}`), because CDK's
        `removeTrailingEmptyObjects` drops robots.txt's trailing `{}`; the handler reads a missing entry as no
        markers and rejects only a list longer than the sources. So `jsonEscape` applies to config.json only, and
        app.html and index.html each get marker 0 (the API endpoint) unescaped, matching the staged files (marker 0
        once in each HTML file; markers 0 to 2 in config.json; none in robots.txt). 18.5's note that `SourceMarkers`
        gains "an empty `{}` for robots.txt" is wrong in that detail: neither list holds a robots.txt entry.
      - *IAM:* only new statements: the ListCourts role's `sts:AssumeRole` for `lambda.amazonaws.com`,
        `AWSLambdaBasicExecutionRole`, the X-Ray `PutTraceSegments` / `PutTelemetryRecords` on `*` that every
        `TennisFunction` has, and `lambda:InvokeFunction` for `apigateway.amazonaws.com` scoped to
        `…:${PreferencesApi}/*/GET/courts`. No data-table grant, and no existing role or policy changed.
      - *Cost:* one arm64 256 MB Lambda (10 s timeout), one log group (30-day retention) and one route on the
        existing HTTP API (still 2 rps, burst 10). At dev's traffic this is within the Lambda free tier and well
        under £0.10 a month; nothing here nears the £5 limit.
      - *Prod:* `cdk diff` synthesises the whole app, so it also bundled `TennisProd-App`'s assets. That only
        writes `cdk.out`; nothing in prod is touched.
    - _Requirements: 28.1, 28.9_
  - [x] 20.2 Deploy dev
    - The user runs `aws-vault exec tennis -- npx cdk deploy TennisDev-App` from `infrastructure/`; record `UPDATE_COMPLETE`
    - **Recorded (20.2): run.** On 2026-12-30 at about 10:39 local time the user ran the command from
      `infrastructure/` on `spec/10-frontend-app` with the uncommitted changes, the same tree 20.1's diff was checked
      against (20.1's build and verify changed no template). The command names only `TennisDev-App` (R28.9).
    - **Recorded (20.2): dependency stacks.** CDK deployed the dependencies first: `✅ TennisDev-Stateful (no
      changes)` and `✅ TennisDev-Edge (no changes)`, so Cognito, the tables, the certificate and the web ACL were
      not touched. Stateful outputs unchanged: user pool `eu-west-2_hHAKjxxDr`, SPA client
      `1leqn50rieaqguluotski84j2a`.
    - **Recorded (20.2): assets.** Published: the five Lambda code assets (worker, GetPreferences, PutPreferences,
      ListNotifications, ListCourts), `WebHosting/AssetsDeployment/Asset1`, and `WebHosting/EntryDeployment/Asset1`,
      `Asset2` and `Asset4`. `Asset3` is config.json, unchanged since S09, so it was not re-published.
    - **Recorded (20.2): `TennisDev-App` (R28.2: met).** CDK showed the same IAM statement and policy changes as
      20.1's diff (ListCourts invoke permission scoped to `<api>/*/GET/courts`, the ListCourts role's assume-role
      trust, X-Ray on `*` in its default policy, `AWSLambdaBasicExecutionRole`); `--require-approval broadening`
      prompted and the user approved. 17 resource operations; result `✅ TennisDev-App`, deployment time 68.18 s,
      total 132.61 s. CDK prints ✅ only once the stack reaches `UPDATE_COMPLETE` with no rollback. Stack
      `arn:aws:cloudformation:eu-west-2:711801599713:stack/TennisDev-App/853f4620-014e-11f2-9d08-02ffc3514415`.
    - _Requirements: 28.2, 28.9_
  - [x] 20.3 Check the courts route
    - The user calls `GET /courts` with an ID token, an access token and no token; record the three statuses and that the 200 body passes `CourtsResponse`
    - **Prepared (20.2): USER-RUN commands**, from the repository root in one zsh session (`npx tsx` resolves
      `@tennis/api-contracts` from there). S07 15.5–15.6 used `admin-initiate-auth --auth-flow
      ADMIN_USER_PASSWORD_AUTH`; dev's SPA client allows it (`UserAuth.ts`: `userSrp: true, adminUserPassword:
      adminPasswordAuth`, true in dev, S07 15.4). S07's test user was deleted in 15.9, so a throwaway user is created
      the way 19.1 does (`admin-create-user`, `admin-set-user-password --permanent`) and deleted at the end. Type the
      password at the prompt, not in place of `PW` (S07 15.5's first attempt). The password reaches the AWS CLI as
      an argument or through jq, never as literal text in a command, so it stays out of shell history.
      ```sh
      API=$(curl -fsS https://dev.courtping.net/config.json | jq -r .apiUrl); echo "$API"
      POOL=eu-west-2_hHAKjxxDr CLIENT=1leqn50rieaqguluotski84j2a U='courtping-courts-check@example.com'
      read -rs 'PW?Throwaway password (12+ chars, upper, lower, digit, symbol): '; echo
      aws-vault exec tennis -- aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$U" \
        --user-attributes Name=email,Value="$U" Name=email_verified,Value=true --message-action SUPPRESS --region eu-west-2
      aws-vault exec tennis -- aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$U" \
        --password "$PW" --permanent --region eu-west-2
      read -r ID_TOKEN ACCESS_TOKEN <<< "$(aws-vault exec tennis -- aws cognito-idp admin-initiate-auth \
        --user-pool-id "$POOL" --client-id "$CLIENT" --auth-flow ADMIN_USER_PASSWORD_AUTH \
        --auth-parameters "$(jq -nc --arg u "$U" --arg p "$PW" '{USERNAME:$u,PASSWORD:$p}')" \
        --query 'AuthenticationResult.[IdToken,AccessToken]' --output text --region eu-west-2)"
      echo "ID token ${#ID_TOKEN} chars, access token ${#ACCESS_TOKEN} chars"
      OUT=$(mktemp -d)
      curl -sS -o "$OUT/id.json" -w 'ID token: %{http_code}  cache-control: %header{cache-control}\n' \
        -H "Authorization: $ID_TOKEN" "$API/courts"
      curl -sS -o "$OUT/access.json" -w 'access token: %{http_code}  cache-control: %header{cache-control}\n' \
        -H "Authorization: $ACCESS_TOKEN" "$API/courts"
      curl -sS -o "$OUT/none.json" -w 'no token: %{http_code}  cache-control: %header{cache-control}\n' "$API/courts"
      cat "$OUT/access.json"; echo; cat "$OUT/none.json"; echo
      npx tsx -e 'import { readFileSync } from "node:fs"; import { CourtsResponse, ErrorResponse } from "@tennis/api-contracts"; const [ok, ...errs] = process.argv.slice(1); const read = (f: string) => JSON.parse(readFileSync(f, "utf8")); const c = CourtsResponse.safeParse(read(ok)); console.log(c.success ? `CourtsResponse OK: ${c.data.courts.length} courts (${c.data.courts.map((x) => x.id).join(", ")}), limits ${JSON.stringify(c.data.limits)}` : c.error.issues); for (const f of errs) console.log(f.split("/").pop(), ErrorResponse.safeParse(read(f)).success ? "ErrorResponse OK" : "ErrorResponse FAIL"); process.exit(c.success ? 0 : 1)' "$OUT/id.json" "$OUT/access.json" "$OUT/none.json"
      ```
      Expected (R28.3): `ID token: 200  cache-control: private, max-age=3600`; `access token: 401` with
      `{"message":"an ID token is required"}` (the handler's `identityFrom`); `no token: 401` with
      `{"message":"Unauthorized"}` (the JWT authorizer, before the Lambda); then `CourtsResponse OK: …` with
      `limits {"maxCourts":10,"maxSubscriptionRows":50}` and both 401 bodies `ErrorResponse OK`. The schema check needs
      no AWS (dry-run here against sample bodies). Tokens last 60 minutes; rerun the `admin-initiate-auth` line if the
      ID-token call gets an unexpected 401. Paste the output from `echo "$API"` onwards, except the `admin-create-user`
      JSON. Clean-up, in the same session (`GET /courts` writes nothing and ListCourts has no table grant, so there is
      no UserPreferences item to delete; `admin-delete-user` prints nothing on success):
      ```sh
      aws-vault exec tennis -- aws cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$U" --region eu-west-2
      rm -rf "$OUT"; unset ID_TOKEN ACCESS_TOKEN PW
      ```
    - **Recorded (20.3): run.** On 2026-12-30 at about 10:49 UK time the user ran the prepared commands from the
      repository root in one zsh session. The deployed `https://dev.courtping.net/config.json` gave the API URL
      `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com`. Throwaway user `courtping-courts-check@example.com`
      (sub `a662c204-60d1-70a9-7224-c1368afc1333`): `admin-create-user` (status `FORCE_CHANGE_PASSWORD`), then
      `admin-set-user-password --permanent`; `admin-initiate-auth` `ADMIN_USER_PASSWORD_AUTH` returned an ID token of
      1,154 characters and an access token of 1,121. The password was typed at the `read -rs` prompt and never
      appeared in a command.
    - **Recorded (20.3): responses.** ID token: 200, `cache-control: private, max-age=3600` (R2.4). Access token:
      401, no `cache-control`, `{"message":"an ID token is required"}` (the handler's `identityFrom`, R2.3). No
      token: 401, no `cache-control`, `{"message":"Unauthorized"}` (the JWT authorizer, before the Lambda, R3.2).
      The local schema check (`npx tsx -e` with `@tennis/api-contracts`):
      ```
      CourtsResponse OK: 3 courts (highbury-tennis, tennis-court-outdoor, tufnell-park-tennis), limits {"maxCourts":10,"maxSubscriptionRows":50}
      access.json ErrorResponse OK
      none.json ErrorResponse OK
      ```
      The three courts are the catalogue's, in its order (`backend/src/domain/courts/courts.ts`), and the limits are
      R2.2's.
    - **Recorded (20.3): clean-up.** `admin-delete-user` printed nothing (success); `rm -rf "$OUT"` and
      `unset ID_TOKEN ACCESS_TOKEN PW` ran in the same session. `GET /courts` writes nothing and ListCourts has no
      table grant, so the user left no UserPreferences, CourtSubscription or NotificationHistory item.
    - **Recorded (20.3): R28.3 result: met.** ID token: 200 with a body that passes `CourtsResponse`. Access token:
      401 with the handler's Error_Response (`ErrorResponse` passes). No token: 401 `Unauthorized`.
    - _Requirements: 28.3_
  - [x] 20.4 Run the smoke and search suites
    - The user creates the test user (`admin-create-user`, `admin-set-user-password --permanent`), runs `aws-vault exec tennis -- npm run test:e2e:dev -w frontend`, and pastes the summary for all three projects, including the refresh-token result and the search checks; then deletes the test user and its UserPreferences item
    - **Prepared (19.1, checked at 20.3): USER-RUN commands**, from the repository root in one zsh session. One test
      user per project (see 19.1): `support.ts` reads `E2E_EMAIL` (a base address with no `+` part) and
      `E2E_PASSWORD`, and each project signs in as `<local>+<slug>@<domain>` with the slugs `iphone-15`, `pixel-8` and
      `desktop-chrome`. `test:e2e:dev` sets `BASE_URL` from `config.devSite` (`npm run env -w frontend` shows
      `npm_package_config_devSite=https://dev.courtping.net`). The pool and tables are dev's (20.2; S04 task 4). The
      password is throwaway, typed at the zsh `read -rs` prompt as in 20.3, and goes when the users are deleted.
      Checked against 19.1's version: the env var names, slugs, `read` syntax, `email_verified=true`,
      `--message-action SUPPRESS` and `--region` were already right. Changed: `admin-create-user` prints only the
      status; the clean-up skips a user that doesn't exist, builds the key with jq, and then shows that no
      CourtSubscription or NotificationHistory item is left.
      ```sh
      export E2E_EMAIL='courtping-e2e@example.com'
      read -rs 'E2E_PASSWORD?Test password (12+ chars, upper, lower, digit, symbol): '; export E2E_PASSWORD; echo
      POOL=eu-west-2_hHAKjxxDr
      for p in iphone-15 pixel-8 desktop-chrome; do
        u="courtping-e2e+$p@example.com"
        echo -n "$u: "
        aws-vault exec tennis -- aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$u" \
          --user-attributes Name=email,Value="$u" Name=email_verified,Value=true --message-action SUPPRESS \
          --query User.UserStatus --output text --region eu-west-2
        aws-vault exec tennis -- aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$u" \
          --password "$E2E_PASSWORD" --permanent --region eu-west-2
      done
      (cd frontend && npx playwright install chromium webkit)   # once per machine; downloads the browsers, no AWS
      aws-vault exec tennis -- npm run test:e2e:dev -w frontend
      ```
      The browsers aren't installed yet (19.1 only listed the cases), so the install line is needed on the first run.
      The suite reads no AWS credentials, so `npm run test:e2e:dev -w frontend` without `aws-vault` works the same.
      Expected: 12 passed (2 smoke tests in each of the three projects, 6 search tests in Desktop Chrome), with each
      project's `[<project>] R28.5 refresh token rotated …` line. If a project fails, its user may already have
      saved preferences, and setup only shows without them (R13.6): delete that user's UserPreferences item (the
      `delete-item` line below) before rerunning it with `-- --project "<name>"`. Clean-up (R28.6), in the same
      session. UserPreferences' key is `userId` (S), the Cognito `sub`, with no sort key (DATA_MODEL.md §3.1,
      `DataTables.ts`):
      ```sh
      PREFS=TennisDev-Stateful-DataTablesUserPreferencesE5A02176-1RJ7G1A2P49S6
      SUBS_TABLE=TennisDev-Stateful-DataTablesCourtSubscriptionC9E73F90-U50L5AW3WW0V
      HIST=TennisDev-Stateful-DataTablesNotificationHistory5A18C1D8-L860K2KUJHII
      typeset -a SUBS=()
      for p in iphone-15 pixel-8 desktop-chrome; do
        u="courtping-e2e+$p@example.com"
        sub=$(aws-vault exec tennis -- aws cognito-idp admin-get-user --user-pool-id "$POOL" --username "$u" \
          --query "UserAttributes[?Name=='sub'].Value" --output text --region eu-west-2)
        [[ -n $sub ]] || { echo "$u: no such user"; continue; }
        echo "$u sub $sub"; SUBS+=("$sub")
        aws-vault exec tennis -- aws dynamodb delete-item --table-name "$PREFS" \
          --key "$(jq -nc --arg s "$sub" '{userId:{S:$s}}')" --return-values ALL_OLD --region eu-west-2
        aws-vault exec tennis -- aws cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$u" --region eu-west-2
      done
      sleep 30   # the REMOVE reaches subscription-sync in seconds (no batching window); the GSI is eventually consistent
      for s in "${SUBS[@]}"; do
        v=$(jq -nc --arg s "$s" '{":u":{S:$s}}')
        rows=$(aws-vault exec tennis -- aws dynamodb query --table-name "$SUBS_TABLE" --index-name SubscriptionsByUser \
          --key-condition-expression 'userId = :u' --expression-attribute-values "$v" --select COUNT \
          --query Count --output text --region eu-west-2)
        sent=$(aws-vault exec tennis -- aws dynamodb query --table-name "$HIST" \
          --key-condition-expression 'userId = :u' --expression-attribute-values "$v" --select COUNT \
          --query Count --output text --region eu-west-2)
        echo "$s: CourtSubscription $rows, NotificationHistory $sent"
      done
      unset E2E_EMAIL E2E_PASSWORD
      ```
      `--return-values ALL_OLD` prints each deleted item (paused, Highbury, Monday to Friday 18 to 22), which shows the
      item existed; `admin-delete-user` prints nothing on success. Expected counts are 0 and 0 for each user.
      CourtSubscription: setup's PUT makes subscription-sync add the user's rows, and the final pause removes them
      (DATA_MODEL.md AP-13: no rows when `active = false`); deleting the item sends a REMOVE, which also removes any
      rows left by a run that failed before the pause. NotificationHistory: the notifier records only after a send
      succeeds (`NotifyUser.ts`, "send before record"), and dev's SES is in the sandbox with a send grant naming only
      the verified sandbox recipients (INFRASTRUCTURE.md §6.5), so no send to an `example.com` address can succeed.
      If either count isn't 0, paste it and the agent prepares the deletes. Paste back: the three `FORCE_CHANGE_PASSWORD` lines, the suite's full list output and summary,
      and the whole clean-up output (subs, the three `ALL_OLD` items and the count lines).
    - **Recorded (20.4): first run, 2026-12-30: 6 passed, 6 failed.** The user ran the prepared commands. Users
      `courtping-e2e+{iphone-15,pixel-8,desktop-chrome}@example.com` were created (`FORCE_CHANGE_PASSWORD`, then
      set permanent). Browsers installed: Chromium 161.0.8219.4, WebKit 27.2. Passed: the six R28.10 search checks in
      Desktop Chrome (`/` and `/home` 200; `/no-such-page` 404 "Page not found"; `/home/` and `/Home` 301 to
      `/home`; `/`'s HTML holds its one `<h1>` without JavaScript; the `<h1>` shows with JavaScript off; dev's
      `robots.txt` disallows all). Failed: R28.4 in all three projects at its first step, "Landing page: axe, 320 px
      and 1440 px, no CSP violation", with `style-src-elem blocked inline
      (https://dev.courtping.net/assets/index-B0iIUXjE.js:17)` (all three; WebKit also logged "Refused to apply a
      stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive") and
      `script-src blocked eval (https://dev.courtping.net/assets/schemas-ByU89f99.js:1)`. R28.5 failed in all three as
      a knock-on: its users had no saved preferences because R28.4 stopped before setup, so sign-in went on to
      `/setup` (iPhone 15 and Desktop Chrome passed the `/home$` check and then lost the status heading; Pixel 8
      ended on `https://dev.courtping.net/setup`).
    - **Recorded (20.4): first-run clean-up.** Subs `c642f254-8001-70c6-d626-d645aa53836c`,
      `96e2f2b4-6051-70ae-16e5-958b7a906718` and `1632c274-d0d1-7057-5102-2e1681d97aaf`. `delete-item` printed no old
      item (none was saved); the Cognito users were deleted; after 30 s each showed `CourtSubscription 0,
      NotificationHistory 0`. R28.6 hygiene met.
    - **Recorded (20.4): diagnosis.** (1) React Aria 3.54 (under React Aria Components 1.23) prepends `<style>`
      elements to `<head>` at run time: `dist/private/interactions/usePress.mjs` (id `react-aria-pressable-style`,
      `@layer { [data-react-aria-pressable] { touch-action: pan-x pan-y pinch-zoom; } }`, `.trim()`ed) on the first
      pressable, and `dist/private/overlays/usePreventScroll.mjs` (`@layer { * { overscroll-behavior: contain; } }`,
      `.trim()`ed) while a modal is open on iOS. usePress skips under `NODE_ENV=test` and usePreventScroll's block is
      iOS only, so 6.3's `expectNoStyleElements` checks couldn't see either. (2) Zod 4.6.7's `allowsEval` probes
      `new Function("")` (caught) when an object schema is built, unless `jitless` is set; the browser reports the
      blocked eval anyway. A nonce isn't possible: the static site has one fixed policy. Other injections were
      checked in `frontend/dist` and `src/`: the only other `createElement("style")` is React's `<style precedence>`
      path, which runs only if the app renders a `<style>` element (none in `src/`); no `style=` attributes in the
      built HTML or `style={…}` props in `src/`, no `insertRule`, `cssText` or `setAttribute("style")`, and no other
      `Function`, `new Function` or `eval` in the bundle. React Aria's other inline styling goes through the CSSOM
      (`element.style`), which the CSP doesn't block. The policy has no `style-src-elem` or `style-src-attr`, so
      `style-src` governs `<style>` elements.
    - **Recorded (20.4): fix (your decision "Zod jitless + style hashes", design D43, requirements RI7).** Tests
      first; each new case failed on the unfixed code (frontend 4 of 4; infrastructure 5, including the two changed
      S09 cases), then passed.
      - `frontend/src/config/zodConfig.ts` (new) runs `z.config({ jitless: true })`. `config/runtimeConfig.ts` and
        `lib/api/HttpApi.ts`, the only `src/` files that import `zod` or `@tennis/api-contracts` as values, import it
        first. Zod keeps the setting on `globalThis.__zod_globalConfig`, so the hoisted zod 4.6.7 that api-contracts
        uses sees it. Test `frontend/test/config/zodConfig.test.ts` (R24.8, 4 cases): `z.config().jitless` is true
        after the import; loading `runtimeConfig` or `HttpApi` in a fresh registry and parsing every schema they use
        calls `globalThis.Function` 0 times (calls from Jest's coverage instrumentation, `new Function("return
        this")`, are left out); and a source scan checks that every value importer of zod or the contracts imports
        `zodConfig` first. Checked in the build too: Vite named the shared chunk `zodConfig-wjuBur6f.js` (zod, then
        the `jitless` call last), and importing `HttpApi-5TstVdaP.js` or `clients-fvwTV3Zq.js` in Node with a
        counting `Function` proxy gave 0 calls, against 1 with the chunk's `jitless:!0` edited to `!1`.
      - `infrastructure/lib/constructs/webContent.ts`: `style-src 'self'
        'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=' 'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='`
        (usePress, usePreventScroll). The CSP is set only here, through `renderIndexHtml` into both HTML files;
        `WebHosting` uses the managed `SECURITY_HEADERS` response-headers policy, which sets no CSP. No
        `'unsafe-inline'` or `'unsafe-eval'`. New test `infrastructure/test/cspStyleHashes.test.ts` (R24.7, R24.8, 4
        cases) reads the react-aria the frontend resolves, checks that only those two `.mjs` modules create a
        `<style>`, extracts each `textContent` template (filling in its `${…}` constant and applying `.trim()`),
        hashes it and expects `style-src` to be exactly `'self'` and the two hashes, with no `style-src-elem`,
        `style-src-attr` or `'unsafe-inline'`, and `script-src` `'self'` alone. The texts in the built bundle hash to
        the same two values.
      - Changed S09 tests (authorised by the decision; design "Existing tests that change"): `webContent.test.ts` "R10.1
        and R10.2 contentSecurityPolicy › returns the ten directives in order, …" and `webContent.property.test.ts`'s
        `expectedCsp` (Property 3) gain the two hashes; names unchanged.
      - `frontend/e2e/smoke.spec.ts`: R28.4's setup steps move unchanged into `completeSetup(page, config, check)`.
        R28.5 now waits for Home's status heading or Setup's "Set up alerts" heading after sign-in, runs
        `completeSetup` when it is on `/setup`, and after the refresh check pauses alerts again, so its user is left
        as R28.4 leaves one. Its log line ends ` (set up first)` when it did. Each project still uses its own user.
      - Docs: requirements R24.6 changed, R24.7 and R24.8 new, RI7; design D43, D5b's correction, D24, the Stack
        table, Security, "Existing tests that change" and "Existing files that change"; 21.2 gains the CSP hashes for
        INFRASTRUCTURE.md §6.6.
    - **Recorded (20.4): checks.** Targeted: `zodConfig.test.ts` and `HttpApi.test.ts` 86 passed;
      `cspStyleHashes`, `webContent` and `webContent.property` 81 passed. `npm run build -w frontend` passed;
      `jest --selectProjects frontend-build` 43 passed. `npx playwright test --list` (from `frontend/`): 12 tests in 2
      files, as before. Infrastructure with `-u`: 22 suites, 2,248 tests passed; 2 snapshots updated. The snapshot
      diff from this change alone (the pre-fix build was rebuilt, giving the deployed `index-B0iIUXjE.js` and
      `schemas-ByU89f99.js` again, and snapshotted for comparison) is three asset keys in each App stack:
      `WebHostingAssetsDeploymentCustomResource` `SourceObjectKeys` `023dc580….zip` → `eb39d2f4….zip` (the new
      `assets/` chunks), and `WebHostingEntryDeploymentCustomResource` `96abc096….zip` → `57b9d5b8….zip` and
      `361a11f3….zip` → `eabb9707….zip` (`index.html` and `app.html` with the new policy and script names); the
      third entry key (`020d9c6b….zip`) is unchanged. `npm run verify` (log `/tmp/s10-verify-20-4.log`): all 9
      steps passed (unit 3,271 tests, frontend-build 43, integration 126, infrastructure 2,248; synth and audit
      passed, audit with the one known exception). An earlier verify failed only `unit`: under `--coverage`, Jest's
      instrumentation of `lib/api/HttpApi.ts` calls `new Function("return this")`, which the Zod test's spy counted;
      the test now leaves that call out. The build in verify gave the same chunk names and the snapshots matched.
    - **Prepared (20.4): re-run, USER-RUN, in this order.** `npm run build -w frontend` and `npm run verify` ran just
      before; change nothing in `frontend/` or `infrastructure/` before deploying, as synth reads `frontend/dist`.
      (1) From `infrastructure/`: `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`. Expected:
      `TennisDev-Stateful` no differences; `TennisDev-App` only the two `Custom::CDKBucketDeployment` resources,
      `WebHosting/AssetsDeployment/CustomResource` (one `SourceObjectKeys` entry `023dc580….zip` →
      `eb39d2f4….zip`) and `WebHosting/EntryDeployment/CustomResource` (`96abc096….zip` → `57b9d5b8….zip`,
      `361a11f3….zip` → `eabb9707….zip`), with no IAM, function, routing-function or distribution change. Paste
      the diff. (2) Then `aws-vault exec tennis -- npx cdk deploy TennisDev-App`. (3) Then the commands under
      "Prepared (19.1, checked at 20.3)" above, unchanged, in one zsh session from the repository root: the user
      set-up loop, the suite and the clean-up. The browsers are already installed, so the `npx playwright install`
      line can be skipped. Expected: 12 passed, each project's R28.5 line without ` (set up first)` when R28.4
      passed, and clean-up counts 0 and 0 with three `ALL_OLD` items (paused, Highbury, Monday to Friday 18 to 22).
    - **Recorded (20.4): re-deploy.** The user redeployed `TennisDev-App` after the D43 fix and asked to continue
      without pasting the `cdk diff` or `cdk deploy` output, so neither is in the evidence: R28.1's diff and R28.2's
      `UPDATE_COMPLETE` are shown only for 20.2's deploy, not this one. The re-run below shows the fixed build is live:
      the first run failed every R28.4 on a CSP violation at the Landing page, and the re-run found none on any screen
      in any project.
    - **Recorded (20.4): re-run, 2026-12-30: 12 passed (1.8 m).** `aws-vault exec tennis -- npm run test:e2e:dev -w
      frontend`, 12 tests, 1 worker.
      - iPhone 15: R28.4 passed (55.2 s); R28.5 passed (10.4 s), `[iPhone 15] R28.5 refresh token rotated by
        GetTokensFromRefreshToken (200); the next API request, GET /me/preferences, answered 200`.
      - Pixel 8: R28.4 passed (17.7 s); R28.5 passed (4.5 s), the same line for `[Pixel 8]`.
      - Desktop Chrome: R28.4 passed (11.1 s); R28.5 passed (3.7 s), the same line for `[Desktop Chrome]`.
      - R28.10 search checks, Desktop Chrome, all passed: `/` and `/home` 200 (211 ms); `/no-such-page` 404 "Page
        not found" (86 ms); `/home/` and `/Home` 301 to `/home` (112 ms); `/`'s HTML holds its one `<h1>` without
        JavaScript (95 ms); `/` shows its `<h1>` with JavaScript off (513 ms); dev's `robots.txt` disallows every
        crawler (106 ms).
      - No R28.5 line ends with ` (set up first)`, so in each project R28.4 had completed setup before R28.5 ran.
      - The user-setup lines weren't pasted. The three users existed with permanent passwords, since every project
        signed in.
    - **Recorded (20.4): re-run clean-up: open.** The user didn't paste the clean-up output, so R28.6 isn't evidenced
      for the re-run. Users `courtping-e2e+{iphone-15,pixel-8,desktop-chrome}@example.com` and their UserPreferences
      items may still exist in dev. Each was left paused by the suite (R28.4's last pause, R28.5's pause after the
      refresh check), so it has no subscription rows and gets no alert emails. To close it, run the clean-up block
      under "Prepared (19.1, checked at 20.3)" above, from `PREFS=…` to `unset …`, after setting
      `POOL=eu-west-2_hHAKjxxDr` in the session; it skips users that no longer exist. 20.5's clean-up block can also
      take these three addresses.
    - **Recorded (20.4): results.** R28.4: met on iPhone 15 (WebKit), Pixel 8 (Chromium) and Desktop Chrome: sign
      in, setup, reload shows the saved values, pause and resume, History, sign out, axe on every screen with no
      violation, and no Csp violation (Property 8). The creation commands for this run's users weren't pasted (see
      above). R28.5: met in all three projects: the stored refresh token changed and the next Http_Api request
      answered 200. This settles INFRASTRUCTURE.md §12 item 11 (21.2 records it). R28.6: **open** until the clean-up
      output is pasted. R28.10: the HTTP parts are met (200, 404, the 301s, the `<h1>` without JavaScript and dev's
      `robots.txt`); the Rich Results Test and the WhatsApp preview are left to 20.5.
    - _Requirements: 28.4, 28.5, 28.6, 28.10_
  - [x] 20.5 Record Lighthouse, structured data and the real-phone checks
    - Lighthouse mobile scores for `/`, `/sign-in` and `/home`; Google's Rich Results Test on `/`; a WhatsApp link preview; the R28.8 checks on an iPhone and an Android phone
    - **Prepared (20.4): 20.5 USER-RUN steps.** The steps need no AWS except the optional test user. Do them in
      this order: phones, Lighthouse, Rich Results, clean-up. Two things on dev are expected to fall short of the
      literal targets, and neither is a page fault. If either shows up, paste it and the agent raises it for your
      decision:
      - **Lighthouse SEO on `/`.** Dev's `robots.txt` is `Disallow: /` (R31.5, D38). Lighthouse's "Page isn't
        blocked from indexing" audit reads `robots.txt`, so `/` on dev should fail that audit and score below R28.7's
        SEO 100.
      - **Preview image.** `og:image` is `https://courtping.net/assets/og-image.v1.png` and `og:url` is
        `https://courtping.net/` (R20.3, D32). `courtping.net` gets its DNS records only at S11's first prod deploy
        (INFRASTRUCTURE.md §2, DNS records), so a dev preview card should show the title and description without
        the image.

      **1. Real phones (R28.8), on an iPhone (Safari) and an Android phone (Chrome).** Cognito sends the codes from its
      default sender (`UserPoolEmail.withCognito()` in `UserAuth.ts`, `no-reply@verificationemail.com`, 50 a day),
      so any real address works; check spam. Each address can sign up only once, so use two, for example
      `you+iphone@…` and `you+android@…` if your provider supports plus addresses. Dev's SES sandbox sends alerts
      only to dev's `sandboxRecipients`, so pause straight after setup, as the list says. On each phone:
      - Sign up at `https://dev.courtping.net/sign-up` with the real address
      - Confirm with the emailed code on `/confirm`, and land signed in
      - Set up: pick courts and times, "Turn on alerts", land on Home
      - Pause on Alerts; still paused after a reload
      - Add to the home screen (iPhone: Share > Add to Home Screen; Android: ⋮ > Add to home screen or Install
        app). Open it from the icon: no browser bar, the CourtPing name and icon, opens on `/home`. An iPhone
        home-screen app has its own storage, so a sign-in prompt there is expected.
      - Link preview: in WhatsApp, open the chat with yourself ("Message yourself"), paste
        `https://dev.courtping.net/` and wait for the card before sending. Expected: the title "CourtPing ·
        Islington tennis court alerts" and the description "Free email alerts when a tennis court opens up at
        Highbury Fields, …"; no image until S11 (above). WhatsApp caches previews per URL, so if a stale or empty
        card appears, retry with `https://dev.courtping.net/?p=2`. Optional: `curl -sI
        https://courtping.net/assets/og-image.v1.png | head -1` is expected to fail to resolve the host.
      - Screen reader on `/alerts` (VoiceOver on iPhone, TalkBack on Android): swipe through every control (court
        cards, day toggles, times, the Court_Hours meter, the pause switch, Save). Each should announce a name, a
        role and its state, and work with a double-tap. Saving should be announced.

      Paste back, per phone: the device and OS, the browser version, and a tick or a note for each item, with what
      the preview card showed (title, description, image yes or no).

      **2. Lighthouse mobile (R28.7)** in Chrome DevTools. Use an Incognito window (⌘⇧N), so no extension affects the
      scores. Open DevTools (⌥⌘I) > Lighthouse and choose Mode "Navigation (Default)", Device "Mobile", and the
      categories Performance, Accessibility, Best practices and SEO. Leave the gear's settings at their defaults
      (simulated throttling, "Clear storage" ticked), then click "Analyze page load":
      - `https://dev.courtping.net/` while signed out
      - `https://dev.courtping.net/sign-in` while signed out
      - `https://dev.courtping.net/home`: first sign in, in the same window, with an account whose alerts are set up
        and paused (one of the phone accounts, or the test user below), so Home shows and not `/setup`. Open
        `/home`, untick "Clear storage" in the gear (otherwise Lighthouse wipes `localStorage`, which signs you out,
        and audits the sign-in page), and run. Check that the report's URL is `/home`. Without "Clear storage" the
        HTTP cache is kept too, so `/home`'s Performance is a warm-cache figure; it is recorded as such.

      Targets: `/` Performance ≥ 95, Accessibility 100, Best Practices 100, SEO 100. `/sign-in` and `/home`
      Performance ≥ 90, Accessibility 100, Best Practices 100. Their SEO isn't a target, because `app.html` is
      `noindex`. The design's lab targets are LCP < 2.5 s and CLS < 0.1. Alternative for `/` and `/sign-in` only
      (needs Chrome installed; Lighthouse 13.9.1 is npm's `latest` and needs Node ≥ 22.19):
      ```sh
      npx -y lighthouse@13.9.1 https://dev.courtping.net/ --form-factor=mobile \
        --only-categories=performance,accessibility,best-practices,seo --output=json \
        --output-path=/tmp/lh-root.json --chrome-flags=--headless=new --quiet
      jq -r '.categories[] | "\(.title) \(.score * 100 | round)"' /tmp/lh-root.json
      jq -r '.audits[] | select(.scoreDisplayMode == "binary" and .score == 0) | "FAIL \(.id): \(.title)"' /tmp/lh-root.json
      ```
      (and the same with `/sign-in` and `/tmp/lh-sign-in.json`). Paste back, per URL: the four scores, LCP, CLS and
      TBT, the title of every failing audit with what it flags, and the Lighthouse and Chrome versions (shown at the
      foot of the report).

      **3. Rich Results Test (R28.10).** Open `https://search.google.com/test/rich-results` and test the URL
      `https://dev.courtping.net/`. Dev's `robots.txt` disallows every crawler, so the test will probably refuse to
      fetch it; note what it says. Then run `curl -fsS https://dev.courtping.net/ | pbcopy`, paste the HTML into the
      "Code" tab and click "Test code". Expected: a "Software App" item read from `/`'s JSON-LD.
      - The test lists only Google's rich-result types. `WebSite` no longer has one, so it may not be listed.
      - Google's Software App result also asks for `aggregateRating` or `review`. CourtPing has no real rating and
        mustn't invent one, so an error or warning about that alone is expected.

      Any other error is a fault. To show that both objects parse, paste the same HTML into
      `https://validator.schema.org/` > "Code snippet". Expected: `WebSite` and `SoftwareApplication`, 0 errors, 0
      warnings. Paste back: the items detected and every error or warning, from both tools.

      **Optional test user for `/home`.** It isn't needed if you sign in on the desktop with a phone account. If you
      use one, create it from the repository root in one zsh session. Type the password at the prompt; you'll also
      type it into the sign-in page:
      ```sh
      POOL=eu-west-2_hHAKjxxDr U='courtping-lighthouse@example.com'
      read -rs 'PW?Throwaway password (12+ chars, upper, lower, digit, symbol): '; echo
      aws-vault exec tennis -- aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$U" \
        --user-attributes Name=email,Value="$U" Name=email_verified,Value=true --message-action SUPPRESS \
        --query User.UserStatus --output text --region eu-west-2
      aws-vault exec tennis -- aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$U" \
        --password "$PW" --permanent --region eu-west-2
      ```
      Sign in as it and complete setup (Highbury, "Weekday evenings", "Turn on alerts"). Then pause it on Alerts
      straight away, as 20.4's suite does, because no send to `example.com` can succeed in the sandbox. Clean-up, in
      the same session. It also closes 20.4's open R28.6 item if you uncomment the second `USERS` line. Add a phone
      account's address to `USERS` only if you want that account gone, because the app has no account deletion
      (R29.6 hand-off):
      ```sh
      PREFS=TennisDev-Stateful-DataTablesUserPreferencesE5A02176-1RJ7G1A2P49S6
      SUBS_TABLE=TennisDev-Stateful-DataTablesCourtSubscriptionC9E73F90-U50L5AW3WW0V
      HIST=TennisDev-Stateful-DataTablesNotificationHistory5A18C1D8-L860K2KUJHII
      POOL=eu-west-2_hHAKjxxDr
      typeset -a USERS=(courtping-lighthouse@example.com) SUBS=()
      # USERS+=(courtping-e2e+{iphone-15,pixel-8,desktop-chrome}@example.com)   # 20.4's open clean-up
      for u in "${USERS[@]}"; do
        sub=$(aws-vault exec tennis -- aws cognito-idp admin-get-user --user-pool-id "$POOL" --username "$u" \
          --query "UserAttributes[?Name=='sub'].Value" --output text --region eu-west-2)
        [[ -n $sub ]] || { echo "$u: no such user"; continue; }
        echo "$u sub $sub"; SUBS+=("$sub")
        aws-vault exec tennis -- aws dynamodb delete-item --table-name "$PREFS" \
          --key "$(jq -nc --arg s "$sub" '{userId:{S:$s}}')" --return-values ALL_OLD --region eu-west-2
        aws-vault exec tennis -- aws cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$u" --region eu-west-2
      done
      sleep 30   # subscription-sync handles the REMOVE; the GSI is eventually consistent
      for s in "${SUBS[@]}"; do
        v=$(jq -nc --arg s "$s" '{":u":{S:$s}}')
        rows=$(aws-vault exec tennis -- aws dynamodb query --table-name "$SUBS_TABLE" --index-name SubscriptionsByUser \
          --key-condition-expression 'userId = :u' --expression-attribute-values "$v" --select COUNT \
          --query Count --output text --region eu-west-2)
        sent=$(aws-vault exec tennis -- aws dynamodb query --table-name "$HIST" \
          --key-condition-expression 'userId = :u' --expression-attribute-values "$v" --select COUNT \
          --query Count --output text --region eu-west-2)
        echo "$s: CourtSubscription $rows, NotificationHistory $sent"
      done
      unset PW U
      ```
      Expected: one `ALL_OLD` item per user that had one (paused, Highbury, Monday to Friday 18 to 22), and
      `CourtSubscription 0, NotificationHistory 0` for each. Paste the whole clean-up output.
    - **Recorded (20.5): deferred by the user (2026-12-30).** The user asked to "continue and close out" without
      running 20.5's checks, so none of them was run. The prepared steps above stay as they are for whoever runs them
      later. Open, with no evidence, and **not met**:
      - R28.7: Lighthouse mobile scores for `/`, `/sign-in` and `/home`.
      - R28.8: the real-phone checks on an iPhone and an Android phone.
      - R28.10: the Rich Results Test and the link preview. Its HTTP parts were met at 20.4.
      - R28.6 (carried from 20.4): the users `courtping-e2e+{iphone-15,pixel-8,desktop-chrome}@example.com` and their
        paused UserPreferences items may still be in dev. The clean-up block above removes them with the second
        `USERS` line uncommented.

      Prod is the right place for R28.7's SEO on `/` and for the link preview, because of the two dev-only shortfalls
      noted above: dev's `robots.txt` is `Disallow: /`, and `og:image` has no host until `courtping.net` resolves at
      S11. Hand-off for 21.4: the SPEC_IMPLEMENTATION_PLAN.md entry must say S10 closed with R28.7, R28.8 and R28.10's
      Rich Results Test and link preview open, to be run against prod at S11 or earlier, and with R28.6's dev clean-up
      open.
    - _Requirements: 28.7, 28.8, 28.10_

- [x] 21. Update docs and close out
  - [x] 21.1 Write `docs/architecture/FRONTEND.md`
    - Including the search design: the one public page, prerendering, the Route_Manifest, the routing outcomes, canonical URLs and `robots.txt`
    - **Recorded (21.1): written.** New `docs/architecture/FRONTEND.md`, in the style of SOFTWARE_ARCHITECTURE.md
      and INFRASTRUCTURE.md (status block, numbered sections, tables), written from the code and the Recorded notes
      of tasks 4 to 20, linking to design.md and requirements.md by section rather than copying them. Sections:
      summary; stack with the pinned versions; the `frontend/` layout and the layer rules with how each is enforced;
      start-up (hydrated public page with the idle session check, the App_Shell through Boot, lazy chunks, local
      dev); auth; API client, retry policy and query hooks; routing, guards and navigation; screens; design system
      and accessibility, with how it's tested; security (the CSP through the placeholder, D43's two `style-src`
      hashes and Zod jitless, no inline code, console removal, the three auth supply-chain checks); budgets with the
      16.4 revision; search (one public page, prerendering, head data, JSON-LD, the Route_Manifest, the routing
      function's outcomes, canonical URLs, `robots.txt` per stage); testing (the Jest projects, fakes, axe, property
      tests, the Playwright suites and how to run them); known limits, 20.5's deferred checks and the R29.6
      hand-offs. Sizes were re-measured with `npm run build -w frontend` on 2026-12-30: Home-route JS 200.40 kB (20.4's
      D43 build; 16.4 recorded 200.38), Landing_Page JS 123.61 kB, CSS 6.68 kB; the `dist/assets` file names were
      unchanged by the rebuild. No code, test or other doc changed. Also in this task: the seven `- [ ]` bullets of
      20.5's "On each phone:" list became plain `- ` bullets (text and indentation unchanged), so the task tool no
      longer reads them as tasks; a search then found 85 checkbox lines in this file, all numbered tasks.
    - _Requirements: 29.1_
  - [x] 21.2 Update SOFTWARE_ARCHITECTURE.md and INFRASTRUCTURE.md
    - SOFTWARE_ARCHITECTURE.md §7 (courts route) and §8 (`frontend/` layout); INFRASTRUCTURE.md §6.3 (`ListCourts`), §6.6 (Web_Hosting as built, with the search routing, `robots.txt` and the CSP's two React Aria `style-src` hashes, D43), §7 (the new role), §10 (S10 deploy notes and the TOTP turn-off command, D21), §12 item 11 settled with 20.4's evidence
    - **Recorded (21.2): written.** Only the two docs changed, from the code (`PreferencesApi.ts`, `WebHosting.ts`,
      `webContent.ts`, `AppStack.ts`, the list-courts handler, composition and use case), design D21 and D43, and the
      Recorded notes of 3.2, 18.1 to 18.5 and 20.1 to 20.5; frontend detail links to FRONTEND.md.
      - SOFTWARE_ARCHITECTURE.md: status line for S10; §7 the list-courts row, the four API entries and factories, a
        "Courts route (S10)" block (use case, composition, factory, the handler's steps, `Cache-Control: private,
        max-age=3600` on the 200 only), `toCourtsResponse`, and `CourtView`, `CourtsResponse` and `/courts` in the
        contracts paragraph; §8 the `frontend/` subtree (pointing at FRONTEND.md §3), `api/` and Jest-project
        comments, `test/fixtures/site/`, the `build` and `verify` (nine steps) rows, and a note on `frontendRules`.
      - INFRASTRUCTURE.md: status line; §4 tree (`site/` removed, `test/fixtures/site/` and `site-s10/`, the
        `frontend/dist` requirement and its two failure messages); §5 nine functions; §6.2 a "Settled (S10)" line
        on rotation; §6.3 the routes and permission bullets, an "As built (S10)" block (10 s, no environment, no
        grant, `<api>/*/GET/courts`, the 7 resources, 32 in `PreferencesApi`, cdk-nag, tests, 20.3's dev check, cost)
        and the table row; §6.6 "Changed in S10" notes on the plan rows and S09 table, and an "As built (S10)" block
        (`builtSiteDirectory`/`builtRouteManifest`, the entry deployment and its four invalidation paths,
        `route-manifest.json` not deployed, `robots.txt` per stage, the routing outcomes table, the CSP with both
        hashes and `cspStyleHashes.test.ts`, caching, 20.4's search checks); §7 the table row and an "As built (S10)"
        role block; §9's Hosting row (fixture path and the S10 test files); §10 "Deploy notes (S10)" (diff, the
        "may be replaced" assessment, IAM, `UPDATE_COMPLETE`, the courts check, the CSP fix redeploy without pasted
        output, 12 passed, what's still open) with the D21 command, to which `--region eu-west-2` was added as in the
        other runbook commands, plus an `admin-get-user` check; neither was run. §12 item 11 settled with R28.5's
        evidence. Every remaining `infrastructure/site/` mention is historical and names the new path.
      - Not changed: SOFTWARE_ARCHITECTURE.md §5.1 doesn't list `ListCourts` (outside 21.2's sections; §7 describes
        it), and INFRASTRUCTURE.md §1 and §11 are unchanged (no cost change worth a row).
    - _Requirements: 29.2, 29.3, 29.4_
  - [x] 21.3 Update README.md
    - Running the Spa locally (`config:dev`, `dev`) and the smoke suite
    - **Recorded (21.3): written.** README.md only, from the code (`frontend/package.json` scripts and
      `config.devSite`, `vite.config.ts`, `playwright.config.ts`, `e2e/support.ts`, `scripts/verify.ts`,
      `scripts/synth.ts`) and 20.4's commands. New "Frontend" section under Workspaces: a scripts table; "Run the app
      locally" (`config:dev` writes the gitignored `frontend/public/config.json` from the dev site, never committed or
      shipped; `dev` on 5173, the only port dev's CORS allows; no CSP in dev, as the `<meta>` is build-only); "Build
      the app" (audit signatures, the CSP placeholder, the auth and size checks with the 210 / 130 / 30 kB budgets,
      prerender and the Route_Manifest; synth needs the build first); "Smoke and search suites (user-run)" (the
      projects, `E2E_EMAIL` / `E2E_PASSWORD` and the `+iphone-15|pixel-8|desktop-chrome` users, the one-time
      `npx playwright install chromium webkit`, the user-creation loop under `aws-vault exec tennis --`, no AWS
      credentials for the suite itself, clean-up pointing to 20.4). Also: `frontend` in the workspaces list and the
      repo layout, the status paragraph's S10 sentence (replacing "placeholder page until S10"), the `npm run build`
      and `npm run synth` rows, the verify list now nine steps (with `frontend-build` and both depcruise trees), the
      `GET /courts` row in the Preferences API table ("four routes"), and a FRONTEND.md link under Documentation.
      Every AWS command shown keeps the `aws-vault exec tennis --` prefix. No code, test or other doc changed.
    - _Requirements: 29.5_
  - [x] 21.4 Correct design.md and mark S10 done in SPEC_IMPLEMENTATION_PLAN.md
    - design.md: RI1 to RI4; the plan: status and evidence, scope changes including RI6, the Q-R1 SPEC.md contradiction, and the R29.6 hand-offs (support inbox, account deletion, email footer links, two-step sign-in, passkeys, privacy notice and ICO fee check, Search Console with the shared TXT record, per-court pages and more venues)
    - **Recorded (21.4): design.md.** RI1: "Retention and activation" and the Home paused line now say "Alerts
      paused. Your choices are saved." with no duration, and why. RI2: the 30-day count is from the first page, "20+"
      when full. RI3: "Auth screens" adds the optional first name (`given-name`, the pool's `name`). RI4: "Tooling"'s
      ESLint bullet drops `eslint-plugin-jsx-a11y` with the reason, and its Risks row says it happened. The status
      block notes the correction; RI5 to RI7 were already folded in (D22 to D26 and D32, D33 to D42, D43).
      requirements.md unchanged.
    - **Recorded (21.4): SPEC_IMPLEMENTATION_PLAN.md.** S10 only: a Status row (done 2026-12-30 with open items;
      evidence from 20.1 to 20.4 and 20.4's verify), a Scope changes row (open items from 17, 20.4 and 20.5; RI6;
      RI1 to RI5; RI7/D43; the audit exception, `fc.assert`, `zod`, `on-ball`, budgets, `frontend-build`, R6.3,
      R13.4 and lazy Home, each with its task; Q-R1; the R29.6 hand-offs (a) to (h)), and §4's S10 row (21 tasks).
      `git diff` before and after differs only in those three S10 places; your uncommitted build order, S08 and S09
      Order rows, S12, S13 and their §4 rows are unchanged.
    - _Requirements: 29.6, 29.7_
  - [x] 21.5 Run the final verify
    - Run `npm run verify` and paste the summary here
    - **Recorded (21.5): `npm run verify`** (exit 0, first run, so no rerun was needed and no flaky case showed up;
      log `/tmp/s10-verify-final.log`), after 21.1 to 21.4's doc edits:
      ```
      Verify summary:
        PASS  typecheck                9.1s
        PASS  lint                    11.5s
        PASS  layer-rules              0.9s
        PASS  unit                    25.8s
        PASS  frontend-build           5.7s
        PASS  integration              8.5s
        PASS  infrastructure-tests    38.2s
        PASS  synth                    7.8s
        PASS  audit                    2.0s
      All 9 steps passed.
      ```
      - `unit` (`jest --selectProjects unit frontend --coverage`): 213 suites, 3,271 tests passed, 0 snapshots (20.4's
        counts; 18.6 had 212 suites and 3,267 tests before 20.4 added `zodConfig.test.ts`). Coverage
        `All files | 100 | 99.7 | 100 | 100` (statements, branches, functions, lines), no threshold error. The only
        console output is `routes.test.tsx`'s 3 known Home `act` warnings.
      - `frontend-build`: `npm audit signatures` (189 packages verified), `vite build` with the auth check,
        `size check: Home-route JS 200.40 kB, Landing_Page JS 123.61 kB, CSS 6.68 kB (gzip)` (budgets 210 / 130 / 30;
        the sizes 21.1 measured), `prerender: index.html, app.html, route-manifest.json (10 app routes)`, then
        `jest --selectProjects frontend-build`: 3 suites, 43 tests.
      - `integration`: 9 suites, 126 tests. `infrastructure-tests`: 22 suites, 2,248 tests, 7 snapshots passed (20.4's
        counts, with `cspStyleHashes.test.ts`); its console output is the unchanged `RequireRetention.test.ts` W3011
        logging. `synth` (`cdk synth --strict --quiet`): all seven stacks. `audit`: only GHSA-wp8c-jm64-5g84 on
        `parse5`, allowed by the exception; no other high or critical advisory.
      - The 21.1 to 21.4 edits changed no code or test, and no test failed on doc content or links.
    - _Requirements: 29.8_

## Notes

- No sub-task is optional. Every property test (Properties 1 to 7 and 9 to 11) is required, as in S04 to S07.
  Property 8 runs only in the USER-RUN smoke suite.
- No test calls AWS or the network. The agent's only network use is `npm install`, `npm view` and
  `npm audit signatures`. The only live calls are the USER-RUN steps in task 20.
- Task 18 depends on S09 being merged. If S09 is late, tasks 18 to 21 wait; tasks 1 to 17 can all be done and
  reviewed first. S10 changes S09's code only as R26.4 and Requirement 31 allow (the site path, the routing function
  and the entry deployment); any other change goes back to S09.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting
  snapshots, fixtures, images and `package-lock.json`. Tasks 6.4, 8.6 and 10.2 are the likeliest to need splitting.
- **Audit exception (task 4.5).** `verify`'s `audit` step allows one advisory, GHSA-wp8c-jm64-5g84 in `parse5`
  7.3.0, which only the test-only `jest-environment-jsdom` 30.5.2 pulls in (through `jsdom` 26.1.0) and which has no
  fixed `jsdom` for that version yet. The list is `AUDIT_EXCEPTIONS` in `scripts/audit.ts`; the audit level stays
  `high`. Revisit whenever `jest-environment-jsdom` updates, and remove the entry once the advisory is gone (the step
  prints a note when it is). Design "Audit exception".
- Cost (design Cost section): about $0 a month. One Lambda with no table access; the site sits inside the CloudFront
  Free plan. **Flag (not built):** the deferred privacy notice may bring the ICO data protection fee, £52 a year at
  the lowest tier (design "Hand-off: privacy notice").
- Twenty-one top-level tasks, against the design's outline of about 19 with search: the checkpoints, the build-time
  checks and the smoke suite got their own tasks.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "4.1"] },
    { "id": 3, "tasks": ["2.2", "4.2"] },
    { "id": 4, "tasks": ["2.3", "4.3"] },
    { "id": 5, "tasks": ["2.4", "4.4"] },
    { "id": 6, "tasks": ["3.1", "4.5"] },
    { "id": 7, "tasks": ["3.2", "4.6"] },
    { "id": 8, "tasks": ["5"] },
    { "id": 9, "tasks": ["6.1", "7.3", "9.1"] },
    { "id": 10, "tasks": ["6.2", "7.4", "9.2"] },
    { "id": 11, "tasks": ["6.3", "9.3"] },
    { "id": 12, "tasks": ["6.4"] },
    { "id": 13, "tasks": ["7.1", "8.1", "8.3"] },
    { "id": 14, "tasks": ["7.2", "8.2", "8.4"] },
    { "id": 15, "tasks": ["8.5", "10.1"] },
    { "id": 16, "tasks": ["8.6", "10.2"] },
    { "id": 17, "tasks": ["11.1", "12.1", "13.1", "14.1"] },
    { "id": 18, "tasks": ["11.2", "12.2", "13.2", "14.2"] },
    { "id": 19, "tasks": ["15.1"] },
    { "id": 20, "tasks": ["15.2"] },
    { "id": 21, "tasks": ["16.1", "16.3"] },
    { "id": 22, "tasks": ["16.2", "16.4"] },
    { "id": 23, "tasks": ["17"] },
    { "id": 24, "tasks": ["18.1"] },
    { "id": 25, "tasks": ["18.2", "18.4"] },
    { "id": 26, "tasks": ["18.3", "18.5"] },
    { "id": 27, "tasks": ["18.6", "19.1"] },
    { "id": 28, "tasks": ["20.1"] },
    { "id": 29, "tasks": ["20.2"] },
    { "id": 30, "tasks": ["20.3", "20.4"] },
    { "id": 31, "tasks": ["20.5"] },
    { "id": 32, "tasks": ["21.1", "21.2", "21.3", "21.4"] },
    { "id": 33, "tasks": ["21.5"] }
  ]
}
```
