# Requirements Document

## Introduction

S10 (`10-frontend-app`) builds CourtPing, the React single-page app that lets people sign up, choose which courts and
times they want alerts for, pause and resume alerts, and see the alerts they were sent. It also adds one
authenticated API route, `GET /courts`, so the app reads the court catalogue, booking-link templates and preference
caps from the backend instead of copying them.

The design is `.kiro/specs/10-frontend-app/design.md` (draft 4 approved at gate 1; draft 6 adds search and
discovery, D33 to D42, at your request after gate 3, with Requirements 30 and 31 and the changes listed under RI6). Decision IDs `D<n>` and property
numbers refer to it. The scope comes from `docs/development/SPEC_IMPLEMENTATION_PLAN.md` (S10) and the hand-offs in
its S07 row: the SPA sends the ID token (S07 D3), refreshes through `GetTokensFromRefreshToken` (S07 D5,
INFRASTRUCTURE.md §12 item 11), and uses Vite's default port, which dev CORS already allows (S07 D21). S09 is being
built in parallel; S10 follows S09's hosting contract (design D22 to D26 and D32, revised after gate 2 once S09's
design existed) and only points S09's `WebHosting` at the built app.

Criterion IDs are written `R<n>.<m>` elsewhere (R5.2 is Requirement 5, criterion 2). S10 adds no DynamoDB access
pattern: `GET /courts` reads no table. Criteria starting `FOR ALL` are property-based tests. The requirements issues
RI1 to RI3 at the end record where this document departs from the design.

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/10-frontend-app`.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.
- **Visitor**: a person using the Spa who isn't signed in. **Signed_In_User**: a person using the Spa with a session.
- **Spa**: the CourtPing single-page app built from `frontend/`.
- **Frontend_Workspace**: the npm workspace in `frontend/`.
- **Auth_Library**: the npm package `amazon-cognito-identity-js`, version 10.1.0.
- **Auth_Service**: the port in `frontend/src/lib/auth/AuthService.ts`. **Cognito_Auth_Service**: its only adapter,
  built on the Auth_Library. **Fake_Auth_Service**: its test double under `frontend/test/`.
- **Api_Client**: the port in `frontend/src/lib/api/`. **Http_Api_Client**: its adapter, which takes a `fetch`
  function. **Fake_Api**: its test double under `frontend/test/`.
- **Runtime_Config**: the `/config.json` object `{ apiUrl, userPoolId, userPoolClientId, region }` and its Zod schema
  in `frontend/src/config/runtimeConfig.ts`.
- **Http_Api**: the S07 API Gateway HTTP API. **Api_Stage**: its `$default` stage.
- **Courts_Route**: `GET /courts`. **List_Courts_Handler**: the `api/list-courts` Lambda and its handler factory.
- **Courts_Response**, **Court_View**: the Api_Contracts schemas the Courts_Route returns.
- **Api_Contracts**: the `@tennis/api-contracts` workspace in `packages/api-contracts/`.
- **Limits**: the `limits` object of a Courts_Response, `{ maxCourts, maxSubscriptionRows }`.
- **Editor_State**: the alerts editor's state in `frontend/src/features/alerts/model/`.
- **Court_Hours**: for an Editor_State, the number of selected courts times the number of distinct (day, hour) pairs
  its time ranges cover. It equals the CourtSubscription row count `Preferences.create` checks.
- **Alerts_Editor**: the `/alerts` screen. **Setup_Flow**: the `/setup` screen. **Home**: `/home`.
  **Landing_Page**: `/`, the one public page. **History**: `/history`. **Account_Page**: `/account`.
- **Court_Hours_Meter**: the meter in the Alerts_Editor and Setup_Flow showing Court_Hours against
  `maxSubscriptionRows`.
- **Save_Bar**: the bar holding the Alerts_Editor's Save button; sticky above the tab bar on small screens.
- **Tokens_Css**: `frontend/src/styles/tokens.css`, which defines the colour tokens.
- **Csp**: the Content Security Policy in the `<meta http-equiv="Content-Security-Policy">` tag of the built
  `index.html`.
- **Csp_Placeholder**: S09's literal `{{CONTENT_SECURITY_POLICY}}`, which S09's `renderIndexHtml` replaces with S09's
  `contentSecurityPolicy` at deploy time (S09 D12).
- **Web_Hosting**: S09's `WebHosting` construct in the App stacks.
- **Site_Dir**: the `siteDirectory` Web_Hosting deploys: `frontend/dist` for the real app, S09's placeholder folder
  under `infrastructure/test/fixtures/site/` in the construct tests.
- **Verify_Command**: `npm run verify` at the repository root.
- **Frontend_Project**: the `frontend` project in the root `jest.config.mjs`.
- **Smoke_Suite**: the Playwright tests in `frontend/e2e/`, run by the User against a deployed stage.
- **Support_Address**: `help@courtping.net`.
- **App_Shell**: `frontend/dist/app.html`, the HTML every app route is served, marked `noindex`.
- **Route_Manifest**: the file the build writes listing the public page paths with their HTML files and the app
  route paths, read by the routing function generator.
- **Routing_Function**: S09's CloudFront viewer-request function, generated by `routingFunctionCode`.
- **Prod_Origin**: `https://courtping.net`.
- **London_Time**: wall-clock time in the `Europe/London` time zone.

## Requirements

### Requirement 1: Courts contract

**User Story:** As a developer, I want the courts response defined once in the shared contracts package, so that the
backend and the Spa can't disagree about its shape.

#### Acceptance Criteria

1. THE Api_Contracts SHALL export `CourtView`, a strict Zod object with `id` (1 to 64 characters), `name` (1 to 100 characters) and `bookingUrlTemplate` (at most 512 characters, starting `https://` and containing `{date}`).
2. THE Api_Contracts SHALL export `CourtsResponse`, a strict Zod object with `courts` (an array of 1 to 50 `CourtView`s) and `limits` (a strict object with integer `maxCourts` and `maxSubscriptionRows`, each at least 1).
3. THE Api_Contracts `ROUTES` object SHALL gain `courts: "/courts"` and keep its existing two entries unchanged.
4. THE Api_Contracts entry module SHALL export exactly `ROUTES`, the nine S07 schemas, `CourtView` and `CourtsResponse`.
5. THE existing Api_Contracts schemas SHALL be unchanged.

### Requirement 2: Courts route in the backend

**User Story:** As a Signed_In_User, I want the Spa to show the real courts and booking links, so that I choose from
what the backend actually polls.

#### Acceptance Criteria

1. THE backend SHALL add a `ListCourts` use case that returns every court of the court catalogue in catalogue order, together with the `maxCourts` and `maxSubscriptionRows` values of the preference policy.
2. WHEN the List_Courts_Handler receives a request whose token claims pass the S07 identity check, THE List_Courts_Handler SHALL respond 200 with a body that passes `CourtsResponse`, holding one `CourtView` per catalogue court (its ID, its display name and its booking-link template) and the Limits `{ maxCourts: 10, maxSubscriptionRows: 50 }`.
3. IF the token claims fail the S07 identity check, including an access token, THEN THE List_Courts_Handler SHALL respond 401 with an Error_Response, as the S07 handlers do.
4. THE List_Courts_Handler SHALL set the response header `Cache-Control: private, max-age=3600` on a 200 response.
5. THE Better adapter SHALL export `bookingUrlTemplate(venue)`, next to `bookingUrl`, returning the booking URL with `{date}` in place of the date.
6. FOR ALL catalogue courts and London dates, `bookingUrlTemplate(venue)` with `{date}` replaced by the date's ISO string SHALL equal `bookingUrl(venue, date)` (Property 9).
7. THE List_Courts_Handler SHALL follow the S07 handler shape: a one-route Powertools Router, every error caught in the route handler, errors logged as plain objects, and a fixed 404 `Not found` from the `notFound` handler.
8. THE List_Courts_Handler SHALL make no DynamoDB, SQS or SES call.

### Requirement 3: Courts route in the infrastructure

**User Story:** As the owner, I want the courts route to have the same protection as the other routes and no data
access, so that it adds no new risk or cost.

#### Acceptance Criteria

1. THE `PreferencesApi` construct SHALL add a `ListCourts` `TennisFunction` with a 10-second timeout and no environment variables beyond the `TennisFunction` defaults.
2. THE `PreferencesApi` construct SHALL add the route `GET /courts` with the existing default authorizer, payload format 2.0 and an integration with the `ListCourts` function.
3. THE `PreferencesApi` construct SHALL grant API Gateway permission to invoke the `ListCourts` function only from the `GET /courts` route, with the source ARN `<api>/*/GET/courts`.
4. THE `ListCourts` function's role SHALL hold only the `TennisFunction` default statements (logs and X-Ray) and no DynamoDB, SQS or SES statement.
5. THE route keys of the Http_Api SHALL equal the `ROUTES` values of `packages/api-contracts/src/routes.ts` with their methods, as `PreferencesApi.test.ts` checks.
6. THE existing three routes, their functions, permissions and logical IDs, the Api_Stage throttle (2 per second, burst 10), the access-log format and the CORS methods and headers SHALL be unchanged.
7. THE cdk-nag checks SHALL report no new finding, and the `GET /courts` route SHALL comply with `AwsSolutions-APIG4` through the authorizer, with no new acknowledgement.

### Requirement 4: Frontend workspace and toolchain

**User Story:** As a developer, I want the frontend to use the repository's existing tooling conventions, so that one
set of commands checks everything.

#### Acceptance Criteria

1. THE Repository SHALL add `frontend` to the root npm `workspaces`, and the Frontend_Workspace SHALL pin every dependency and devDependency to an exact version.
2. THE Frontend_Workspace SHALL build with Vite 8, React 19, TypeScript in strict mode, Tailwind CSS 4, React Aria Components, React Router 8, TanStack Query 5 and the Auth_Library, at the versions the design's Confirmed facts list.
3. THE `frontend/tsconfig.json` SHALL extend `tsconfig.base.json` with `module` `ESNext`, `moduleResolution` `Bundler`, the `DOM` and `DOM.Iterable` libs and `jsx` `react-jsx`, and the root `build` script SHALL type-check it with `tsc --noEmit -p frontend`.
4. THE Spa source SHALL not read `import.meta.env`.
5. THE root `jest.config.mjs` SHALL define the Frontend_Project with the jsdom environment, ts-jest using `frontend/tsconfig.json`, CSS and asset imports mapped to stubs, `@testing-library/jest-dom` loaded after the environment, and `transformIgnorePatterns` that transform `fast-check`, `react-router` and `amazon-cognito-identity-js`.
6. THE root coverage settings SHALL collect coverage from `frontend/src/features/*/model/**` and `frontend/src/lib/**` and require 100 % lines, functions and statements and at least 95 % branches there.
7. THE root ESLint config SHALL lint `frontend/**/*.{ts,tsx}` with the existing TypeScript rules and `eslint-plugin-react-hooks`, and SHALL report an error for any use of `dangerouslySetInnerHTML` (RI4).
8. THE `frontend/` folder SHALL hold no hand-written `.js` file, because the root `.gitignore` ignores `*.js`.
9. THE `.gitignore` SHALL ignore `frontend/public/config.json` and the Playwright output folders.
10. THE Frontend_Workspace SHALL provide the scripts `dev` (Vite on port 5173), `build`, `preview`, `config:dev` and `test:e2e:dev`.
11. WHEN the User runs `npm run config:dev -w frontend`, THE script SHALL download the dev site's `/config.json` into `frontend/public/config.json` without using AWS credentials.

### Requirement 5: Verification and layer rules

**User Story:** As the owner, I want the frontend checked by the same single command as the rest of the repository,
so that "done" still means `verify` passed.

#### Acceptance Criteria

1. THE Verify_Command SHALL run nine steps in this order: `typecheck`, `lint`, `layer-rules`, `unit`, `frontend-build`, `integration`, `infrastructure-tests`, `synth`, `audit`.
2. THE `unit` step SHALL run `jest --selectProjects unit frontend --coverage`.
3. THE `layer-rules` step SHALL run dependency-cruiser over `backend/src` and `frontend/src` with the root config.
4. THE `frontend-build` step SHALL run `npm run build -w frontend`, which SHALL run `npm audit signatures`, the Vite production build with the auth shipped-code check (R6.3), and the size check (R25.1, R25.2), and then `jest --selectProjects frontend-build`, the tests of `frontend/dist` under `frontend/test/build/`, which the Frontend_Project leaves out; the step SHALL fail if any of them fails (your decision in task 15.1: `unit` runs before the build, so it would read a missing or stale `dist/`).
5. IF `frontend/dist/index.html` is missing, THEN `npm run synth` SHALL fail with the message `Run npm run build -w frontend first`.
6. THE dependency-cruiser config SHALL report an error when a file under `frontend/src/ui/` imports any other file under `frontend/src/`.
7. THE dependency-cruiser config SHALL report an error when a file under `frontend/src/features/*/model/` imports React, a file under `frontend/src/lib/`, or any package other than `@tennis/api-contracts`.
8. THE dependency-cruiser config SHALL report an error when a file under one `frontend/src/features/<name>/` folder imports a file under another feature's folder.
9. THE dependency-cruiser config SHALL report an error when a file under `frontend/src/` imports `backend/`, `infrastructure/` or a `node:` module.
10. THE ESLint or dependency-cruiser config SHALL report an error when code outside `frontend/src/lib/api/` and `frontend/src/config/` calls `fetch`.

### Requirement 6: AWS-managed auth packages only

**User Story:** As the owner, I want sign-in code to depend only on packages AWS maintains, so that the most sensitive
code has the smallest and most trusted supply chain.

#### Acceptance Criteria

1. THE Auth_Library SHALL be the only package that `frontend/src/lib/auth/` imports apart from React, and no file outside `frontend/src/lib/auth/` SHALL import the Auth_Library.
2. THE workspace tests SHALL fail if the production dependency tree of the Auth_Library contains a package outside this allowlist: `amazon-cognito-identity-js`, `@aws-crypto/*`, `@aws-sdk/*`, `aws-jwt-verify`, `@smithy/*`, `tslib`, `buffer`, `base64-js` and `ieee754`.
3. WHEN the `frontend-build` step builds the Spa, THE build SHALL fail if any `node_modules` package bundled into a module reachable from `frontend/src/lib/auth/` is outside `amazon-cognito-identity-js`, `@aws-crypto/*`, `@aws-sdk/*`, `@smithy/*` and `tslib`. The one exception is React imported directly by a module in `frontend/src/lib/auth/`, which R6.1 allows; React reached any other way, for example through the Auth_Library or an app module, fails the build (your decision in task 16.4).
4. THE Frontend_Workspace SHALL depend on no Amplify package, no AWS SDK client and no other authentication or SRP package.

### Requirement 7: Runtime configuration and start-up

**User Story:** As a Visitor, I want the app to start quickly and tell me plainly if it can't, so that I'm never left
with a blank screen.

#### Acceptance Criteria

1. WHEN the App_Shell starts, THE Spa SHALL fetch `/config.json` with `cache: "no-store"` and parse it with the strict Runtime_Config schema before creating the Cognito_Auth_Service or the Http_Api_Client.
2. IF `/config.json` can't be fetched or fails the Runtime_Config schema, THEN THE Spa SHALL show a full-page "CourtPing is unavailable right now" message with a Retry button, and SHALL make no Cognito or Http_Api request.
3. THE Runtime_Config schema SHALL accept an `apiUrl` only with the `https:` scheme, or `http:` on `localhost`.
4. THE Spa SHALL create one Auth_Library `CognitoAuth` instance per page load, with the Runtime_Config `userPoolId` and `userPoolClientId` and a token refresh threshold of 300 seconds.
5. WHILE the Spa resolves the session and the first data, THE Spa SHALL show a skeleton of the app shell in the space the final content uses.

### Requirement 8: Sign-up and confirmation

**User Story:** As a Visitor, I want to create an account and land straight in setup, so that I can be getting alerts
in a couple of minutes.

#### Acceptance Criteria

1. THE sign-up screen SHALL ask for an email address, a password and an optional first name, with `autocomplete` values `email`, `new-password` and `given-name`.
2. WHILE the Visitor types a password, THE sign-up screen SHALL show a live checklist of the pool's rules: at least 12 characters, an uppercase letter, a lowercase letter, a digit and a symbol.
3. WHEN the Visitor submits a valid form, THE Spa SHALL call the Auth_Service `signUp` with auto sign-in requested and go to `/confirm` for that email address.
4. THE confirmation screen SHALL use one input with `inputmode="numeric"` and `autocomplete="one-time-code"`, and SHALL offer "Send a new code".
5. WHEN the Visitor submits the correct code, THE Spa SHALL confirm the sign-up, complete the auto sign-in, and go to `/setup` without asking for the password again.
6. IF auto sign-in can't complete after a successful confirmation, THEN THE Spa SHALL go to `/sign-in` with the email filled in and the message "Your email is confirmed. Please sign in."
7. IF Cognito answers `UsernameExistsException`, `InvalidPasswordException`, `CodeMismatchException`, `ExpiredCodeException` or `LimitExceededException`, THEN THE Spa SHALL show that error's fixed message from the design's Auth section and SHALL NOT show Cognito's own message.

### Requirement 9: Sign-in, session and sign-out

**User Story:** As a returning user, I want to stay signed in for weeks and sign out cleanly, so that the app is quick
to use and safe on a shared device.

#### Acceptance Criteria

1. WHEN a Visitor signs in with a correct email and password, THE Spa SHALL sign in through the Auth_Service with SRP and go to the `next` target (R13.4), or to `/home` when there is none.
2. IF Cognito answers `NotAuthorizedException` or `UserNotFoundException`, THEN THE Spa SHALL show "Email or password is incorrect" and SHALL not reveal whether the account exists.
3. WHEN sign-in returns `CONFIRM_SIGN_UP`, THE Spa SHALL send a new code and go to `/confirm`.
4. WHEN sign-in returns `RESET_PASSWORD`, THE Spa SHALL go to `/reset-password` after starting a reset for that email.
5. WHEN sign-in returns `CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED`, THE Spa SHALL ask for a new password with the R8.2 checklist and complete sign-in with it.
6. IF sign-in returns any other step, including `CONFIRM_SIGN_IN_WITH_TOTP_CODE`, THEN THE Spa SHALL show "This sign-in method isn't supported. Contact help@courtping.net.", abandon the attempt and leave no session in storage (D21).
7. THE Spa SHALL keep tokens in the Auth_Library's default `localStorage` storage (D11).
8. WHEN a Signed_In_User reopens the Spa within the refresh token's 30-day lifetime, THE Spa SHALL restore the session without asking for a password, refreshing the tokens through `GetTokensFromRefreshToken` when needed.
9. WHEN a Signed_In_User signs out, THE Spa SHALL clear the session through the Auth_Service, clear every cached query, and show the Landing_Page.
10. WHEN a Signed_In_User chooses "Sign out everywhere" and confirms, THE Spa SHALL sign out globally and then behave as in R9.9.
11. WHEN the Auth_Library reports a sign-out or an ended session from another tab, THE Spa SHALL clear every cached query and show `/sign-in` with "Your session has ended. Please sign in again." on protected routes.
12. THE Auth_Service SHALL expose no Auth_Library type in its interface.

### Requirement 10: Password reset and change

**User Story:** As a user who forgot my password, I want to reset it with an emailed code, so that I can get back in
without help.

#### Acceptance Criteria

1. WHEN a Visitor submits an email on `/forgot-password`, THE Spa SHALL start a reset and go to `/reset-password`, with the same message whether or not the account exists.
2. WHEN the Visitor submits a correct code and a new password that meets the R8.2 rules, THE Spa SHALL complete the reset and go to `/sign-in` with "Password changed. Please sign in."
3. WHEN a Signed_In_User submits their current password and a new one on the Account_Page, THE Spa SHALL change the password through the Auth_Service and confirm with a toast.
4. IF a reset or change fails with a Cognito error, THEN THE Spa SHALL show the fixed message for that error and keep the form's input except the password fields.

### Requirement 11: API client

**User Story:** As a developer, I want one typed API client that checks every response, so that contract drift shows
up as a clear error rather than bad data on screen.

#### Acceptance Criteria

1. THE Http_Api_Client SHALL build every URL from the Runtime_Config `apiUrl` and the Api_Contracts `ROUTES`.
2. THE Http_Api_Client SHALL send each request with `Authorization: Bearer <ID token>`, taking the token from the Auth_Service.
3. WHEN a 2xx response arrives, THE Http_Api_Client SHALL parse its body with the matching contract schema (`CourtsResponse`, `PreferencesResponse` or `NotificationsResponse`), and SHALL treat a body that fails the schema as an error.
4. WHEN a non-2xx response arrives, THE Http_Api_Client SHALL produce an `ApiError` with the status and, when the body passes `ErrorResponse`, its `message` and `details`.
5. WHEN `GET /me/preferences` answers 404, THE Http_Api_Client SHALL resolve to `null`, not an error.
6. WHEN a request answers 401, THE Http_Api_Client SHALL force one token refresh and repeat the request once; IF the repeat also answers 401, or the refresh reports no session, THEN THE Spa SHALL sign the user out as in R9.11.
7. THE `PUT /me/preferences` body SHALL pass `PreferencesBody` before it is sent.
8. THE Http_Api_Client SHALL be tested with a recording `fetch`, and the component tests SHALL use the Fake_Api; THE Frontend_Workspace SHALL use no request-mocking library.

### Requirement 12: Caching and retries

**User Story:** As a user on a phone, I want the app to feel instant and cope with a flaky connection, so that I'm not
left waiting or stuck.

#### Acceptance Criteria

1. THE Spa SHALL cache the courts query for 1 hour, the preferences query for 60 seconds and the notifications query for 30 seconds before treating them as stale.
2. THE Spa SHALL refetch the notifications query when the window regains focus, and SHALL not refetch the courts or preferences query on focus.
3. THE Spa SHALL load History pages with an infinite query whose next page parameter is the previous page's `nextCursor`, and SHALL stop when `nextCursor` is `null`.
4. THE Spa SHALL not retry a request that answered 400, 401, 403 or 404, apart from the single R11.6 repeat.
5. WHEN a request answers 429 or 5xx or fails at the network, THE Spa SHALL retry it at most twice, about 1 second and then about 3 seconds later, each delay varied randomly by at most 25 %.
6. FOR ALL request outcomes, THE retry policy SHALL retry only 429, 5xx and network failures, and never more than twice (Property 5).
7. WHEN a signed-in page loads with an empty cache, THE Spa SHALL make at most three Http_Api requests.

### Requirement 13: Routes and navigation

**User Story:** As a user, I want obvious navigation on any screen size and links that take me where I meant, so
that I never get lost.

#### Acceptance Criteria

1. THE Spa SHALL provide the routes `/`, `/home`, `/sign-in`, `/sign-up`, `/confirm`, `/forgot-password`, `/reset-password`, `/setup`, `/alerts`, `/history` and `/account`, and a Not Found screen for any other path.
2. THE Spa route paths SHALL contain no `.` character (D25).
3. WHEN a Visitor opens `/home`, `/setup`, `/alerts`, `/history` or `/account`, THE Spa SHALL go to `/sign-in?next=<path and query>`.
4. FOR ALL strings given as `next`, THE redirect target SHALL be that string when it starts with exactly one `/`, isn't followed by `/` or `\`, and holds no control character (U+0000 to U+001F or U+007F), and `/home` otherwise (Property 6). Control characters are excluded because the URL parser strips tab, LF and CR, so `/<tab>/evil.com` would resolve to `https://evil.com/` (your decision in task 8.3).
5. WHEN a Signed_In_User opens an auth route, THE Spa SHALL go to `/home`; WHEN a Signed_In_User opens `/`, THE Spa SHALL go to `/home` once the session check of R30.4 finds the session.
6. WHEN a Signed_In_User with no saved preferences opens `/home`, `/alerts` or `/history`, THE Spa SHALL go to `/setup`; WHEN a Signed_In_User with saved preferences opens `/setup`, THE Spa SHALL go to `/alerts`.
7. WHILE the viewport is narrower than 768 px, THE Spa SHALL show a bottom tab bar with Home, Alerts, History and Account; from 768 px to 1023 px a top bar; and from 1024 px a left sidebar.
8. WHEN the route changes, THE Spa SHALL set `document.title` to `<screen name> · CourtPing` and move focus to the screen's `<h1>`.
9. THE auth screens, Setup_Flow, Alerts_Editor, History and Account_Page SHALL be lazy-loaded route chunks.

### Requirement 14: First-run setup

**User Story:** As a new user, I want a short guided setup, so that my first alerts are right without learning the
whole editor.

#### Acceptance Criteria

1. THE Setup_Flow SHALL have three steps, courts, times, and review, with a step indicator and Back and Next buttons.
2. THE Setup_Flow SHALL use the Alerts_Editor's court picker, times editor, presets and Court_Hours_Meter components.
3. THE Setup_Flow SHALL not allow Next from a step whose part of the Editor_State has a validation problem (R15.5).
4. WHEN the user finishes the review step, THE Spa SHALL save the preferences with `active` true and go to Home with the toast "Alerts on. We'll email you when a court opens up."
5. IF the save fails, THEN THE Setup_Flow SHALL stay on the review step with the R16.7 or R12 error handling.

### Requirement 15: Alerts editor model

**User Story:** As a developer, I want the editor's rules in pure functions that match the backend exactly, so that a
save the editor allows is one the API accepts.

#### Acceptance Criteria

1. THE Editor_State SHALL hold the selected court IDs, a mode of `same` or `perDay`, the `same` days and range, the `perDay` ranges for each day, and `active`, with days numbered 0 (Sunday) to 6 (Saturday) and ranges `{ start, end }` where `0 ≤ start < end ≤ 24` and `end` is exclusive.
2. WHEN `fromResponse` reads a `PreferencesResponse`, THE result SHALL be in `same` mode when every listed day has exactly one range and all those ranges are equal, and in `perDay` mode otherwise.
3. FOR ALL lists of valid ranges on one day, `normalise` SHALL return ranges sorted by start, with no two overlapping or touching, covering exactly the same hours, and `normalise` applied twice SHALL equal `normalise` applied once (Property 1).
4. FOR ALL `PreferencesResponse`s that `Preferences.restore` accepts, `toBody(fromResponse(r))` SHALL have the same set of courts, the same set of (day, hour) pairs and the same `active` value as `r` (Property 2).
5. THE `validate(state, courts, limits)` function SHALL report: no court selected; no time range; a selected court not in the Courts_Response; more than `maxCourts` courts; Court_Hours above `maxSubscriptionRows`.
6. FOR ALL Editor_States, `validate` SHALL report no problem exactly when `Preferences.create` accepts `toBody(state)` with the catalogue courts and the Limits, and Court_Hours SHALL equal the number of subscription keys `Preferences.create` produces (Property 3).
7. THE `toBody` function SHALL produce windows sorted by day and then by start hour.
8. THE presets SHALL set the times only: "Weekday evenings" Monday to Friday 18 to 22, "Weekend mornings" Saturday and Sunday 8 to 12, "Lunchtimes" Monday to Friday 12 to 14.

### Requirement 16: Alerts editor screen

**User Story:** As a user, I want to change my courts and times in a clear editor that tells me about the limit
before I save, so that saving just works.

#### Acceptance Criteria

1. THE Alerts_Editor SHALL show one selectable card per court of the Courts_Response, in its order, with the court's name.
2. THE Alerts_Editor SHALL offer a segmented control between "Same times every day" and "Per day"; in `same` mode, seven day toggles (Monday first) and one From–To pair; in `perDay` mode, seven rows (Monday first), each with zero or more From–To pairs and "Add time".
3. THE From selector SHALL offer 00:00 to 23:00 and the To selector 01:00 to 24:00, shown as "Midnight", and SHALL not allow a To at or before its From.
4. WHEN an edit makes two ranges on one day overlap or touch, THE Alerts_Editor SHALL merge them and announce the merge in a polite live region.
5. THE Court_Hours_Meter SHALL show Court_Hours as a number against `maxSubscriptionRows`, in the normal style below 45, a warning style from 45 to the cap, and an error style above the cap with the message "Too many court-hours. Pick fewer courts or times."
6. WHILE the Editor_State has a validation problem or no unsaved change, THE Save button SHALL be disabled.
7. WHEN the user saves, THE Spa SHALL send `PUT /me/preferences`, show the Save button as pending, write the response into the preferences cache on success, and show the toast "Saved".
8. IF the save answers 400, THEN THE Alerts_Editor SHALL keep the edits and show an alert above the Save_Bar listing the response's `details`.
9. WHILE the Alerts_Editor has unsaved changes, THE Spa SHALL ask "Discard changes?" before leaving the route, and the browser SHALL warn before the page unloads.
10. THE Alerts_Editor SHALL show "Times are UK time" when the device's time zone isn't `Europe/London`, and SHALL show "Includes sessions starting up to <end − 1>:00" under the range in `same` mode.
11. WHEN `GET /courts` fails after retries, THE Alerts_Editor and Setup_Flow SHALL show an inline error with Retry instead of the court picker.

### Requirement 17: Home and pause

**User Story:** As a user, I want to see at a glance whether alerts are on and pause them in one tap, so that I can
stop emails for a holiday and start them again just as easily.

#### Acceptance Criteria

1. THE Home SHALL show a status card with "Alerts on" or "Alerts paused", a pause switch, the number of courts, the Court_Hours, the court names and an "Edit alerts" link to `/alerts`.
2. WHEN the user toggles the pause switch, THE Spa SHALL send `PUT /me/preferences` with the stored preferences and `active` flipped, show the new state at once, and, IF the request fails, THEN restore the previous state and show an error toast.
3. WHILE alerts are paused, THE status card SHALL use the paused style and say "Alerts paused. Your choices are saved." with a "Resume" button (RI1).
4. THE Home SHALL show a read-only week heatmap of the watched (day, hour) pairs as a table with day column headers (Monday first) and hour row headers.
5. THE Home SHALL show the newest notification with its send time, slot count and the R18.3 booking links, and a "See all" link to `/history`, or an empty state when there is none.
6. THE Home SHALL show the number of notifications on the first notifications page sent in the last 30 days, written as "20+" when the page is full and its oldest item is within those 30 days (RI2).
7. WHEN a Signed_In_User opens `/home?pause=1` while alerts are on, THE Spa SHALL ask "Pause alerts?" and pause only on confirmation, then remove the query parameter.
8. THE Home SHALL show "Know someone who plays? Share CourtPing", which calls the Web Share API with the Prod_Origin URL where `navigator.share` exists and otherwise copies that URL with a "Link copied" toast (D40).

### Requirement 18: History

**User Story:** As a user, I want to see the alerts I was sent and book any slot that's still to come, so that a
missed email isn't a missed court.

#### Acceptance Criteria

1. THE History SHALL list notifications newest first, grouped under London_Time day headings "Today", "Yesterday" or the date as `ddd d MMM` (for example "Sat 2 Jan").
2. EACH notification card SHALL show its London_Time send time, slot count and delivery status, and its slots grouped by court name from the Courts_Response.
3. WHEN a slot's date is today or later in London_Time, THE card SHALL show "Book on Better" for it, linking to the court's `bookingUrlTemplate` with `{date}` replaced by the slot's date, opened in a new tab with `rel="noopener noreferrer"`.
4. THE Spa SHALL render a booking link only when the resulting URL starts with `https://bookings.better.org.uk/`.
5. WHEN the newest notification's status is `bounced`, THE History and Home SHALL show the banner "Alert emails to <email> are bouncing." with the email from the ID token.
6. THE card of a `bounced` notification SHALL show a "Bounced" badge, and of a `failed` notification a "Not delivered" badge.
7. WHEN `nextCursor` isn't `null`, THE History SHALL show a "Load more" button that loads the next page, and SHALL not load pages on scroll.
8. FOR ALL instants and the time zones `UTC`, `America/Los_Angeles` and `Pacific/Auckland`, THE formatted dates and times SHALL be the same, including across the March and October clock changes (Property 4).

### Requirement 19: Account

**User Story:** As a user, I want to manage my sign-in and know where to get help, so that I can look after my
account myself.

#### Acceptance Criteria

1. THE Account_Page SHALL show the email from the ID token, a change-password form (R10.3), "Sign out", "Sign out everywhere" and the Support_Address as a `mailto:` link.
2. THE Spa footer, on the Landing_Page and the auth screens, SHALL show the Support_Address.
3. THE Account_Page SHALL offer no account deletion, email change or two-step sign-in.

### Requirement 20: Landing page and link previews

**User Story:** As someone sent a link by a friend, I want to understand CourtPing in seconds and see a proper
preview when the link is shared, so that I'm tempted to sign up.

#### Acceptance Criteria

1. THE Landing_Page SHALL show, in this order: a hero with the product name, the promise "Get an email the moment an Islington court opens up", "Create free account" (to `/sign-up`) and "Sign in"; "How it works" in three steps; "Courts we watch", one heading per catalogue court with its area; a sample alert card built from HTML elements; a short FAQ ("Is it free?", "Does it book for me?", "Is it run by Better?", "When do new slots appear?"); and the footer.
   - S12 changed the wording (user-approved, 2026-12-30): the promise is now "Get an email the moment a London court opens up" and the third question "Is it run by Better or ClubSpark?".
2. THE Landing_Page SHALL make no Http_Api request.
3. THE built `index.html` SHALL include a description meta tag, Open Graph `og:title`, `og:description`, `og:type`, `og:url` and `og:image` tags, and `twitter:card` `summary_large_image`; `og:url` SHALL be `https://courtping.net/` and `og:image` an absolute `https://courtping.net/assets/…` URL of a 1200 × 630 PNG (D32); the Landing_Page SHALL have a canonical link to `https://courtping.net/`.
4. THE Spa SHALL ship a web app manifest with `display` `standalone`, the CourtPing name, theme colours and icons of 192 and 512 px, plus an `apple-touch-icon` and `theme-color` meta tags for light and dark, all served from `/assets/`, and a `start_url` of `/home`.
5. THE Spa SHALL register no service worker.
6. THE Landing_Page content SHALL come from `frontend/src/content/landing.ts`, which records a source and a checked date for each fact, and SHALL show no prices.
7. THE Landing_Page court list SHALL name exactly the backend catalogue courts, checked by a test that imports `backend/src/domain/courts/courts.ts` (test only).
8. THE Landing_Page SHALL have one `<h1>`, headings in order, a `<title>` of at most 60 characters and a meta description of 70 to 155 characters.
9. THE footer of the Landing_Page SHALL say "CourtPing is independent and isn't affiliated with Better, GLL or Islington Council.", and the Landing_Page SHALL show no Better logo.
   - S12 changed the wording (user-approved, 2026-12-30): the footer now says "CourtPing is independent and isn't affiliated with Better, GLL, ClubSpark, the LTA or any council.", and the web app manifest description is "Email alerts when a London tennis court opens up.".
10. THE Landing_Page SHALL carry JSON-LD `WebSite` and `SoftwareApplication` (free, `applicationCategory` `SportsApplication`) objects that parse and hold their required properties.

### Requirement 21: Visual design system

**User Story:** As a user, I want a calm, modern app with a tennis feel that's easy to read, so that it's pleasant and
trustworthy to use.

#### Acceptance Criteria

1. THE Tokens_Css SHALL define the colour tokens of the design's Colour tokens table with those light and dark values, including `on-ball` (`#0C1B16` in both modes) for text on `ball` fills.
2. THE Spa SHALL switch between the light and dark values only through `prefers-color-scheme`, with no theme toggle and no script.
3. FOR ALL text and background token pairs the design lists, the WCAG contrast ratio computed from the Tokens_Css values SHALL be at least 4.5:1, and at least 3:1 for `control-border` against `surface` and `canvas`, in light and dark (Property 7).
4. THE `ball` token SHALL be used only as a background or fill, never as a text colour, border colour or focus-ring colour.
5. THE Spa SHALL self-host Inter Variable (Latin subset) with `font-display: swap`, and load no font from another origin.
6. THE `src/ui/` folder SHALL provide the components the design's Component inventory lists, each built on React Aria Components where a matching component exists.
7. WHEN `prefers-reduced-motion` is `reduce`, THE Spa SHALL run no transition or animation.

### Requirement 22: Mobile and responsive behaviour

**User Story:** As a phone user, I want the app to fit my screen and thumbs, so that it works one-handed on the move.

#### Acceptance Criteria

1. THE Spa SHALL lay out without horizontal scrolling at viewport widths from 320 px to 1440 px.
2. THE `index.html` viewport meta tag SHALL include `viewport-fit=cover` and SHALL not set `maximum-scale` or `user-scalable=no`.
3. THE tab bar and Save_Bar SHALL pad by `env(safe-area-inset-bottom)`, and full-height layouts SHALL use `dvh` units.
4. EVERY text input SHALL have a computed font size of at least 16 px.
5. THE primary touch controls (tab bar items, Save, the pause switch, court cards and day toggles) SHALL have a target of at least 44 × 44 CSS px, and every other control at least 24 × 24 CSS px.

### Requirement 23: Accessibility

**User Story:** As a user of a screen reader, keyboard or zoom, I want every part of the app to work for me, so that I
can manage my alerts like anyone else.

#### Acceptance Criteria

1. THE Spa SHALL meet WCAG 2.2 level AA.
2. EVERY component test SHALL run axe-core on the rendered output and fail on any violation.
3. THE Spa SHALL provide a "Skip to content" link as the first focusable element, and a visible focus indicator using the `grass` token on every focusable element.
4. EVERY form field SHALL have a label, and its error message SHALL be associated with it through `aria-describedby`.
5. WHEN a form submit fails validation, THE Spa SHALL show an error summary at the top of the form and move focus to it.
6. THE Spa SHALL announce saves and merges in a polite live region and errors in an assertive one.
7. THE Spa SHALL never show status by colour alone.

### Requirement 24: Security

**User Story:** As the owner, I want the app locked down by default, so that a bug or a bad dependency can't easily
steal sessions or data.

#### Acceptance Criteria

1. EVERY HTML file of the production build (`index.html` and `app.html`) SHALL hold exactly one `<meta http-equiv="Content-Security-Policy" content="{{CONTENT_SECURITY_POLICY}}">`, placed straight after `<meta charset>`, and S09's `renderIndexHtml` SHALL render each without error (D24).
2. THE Vite dev server SHALL serve `index.html` without a CSP `<meta>`.
3. THE built HTML files SHALL contain no inline `<script>` content apart from `<script type="application/ld+json">` data blocks, no `<style>` element and no `style` attribute.
4. WHEN the Smoke_Suite visits any screen, THE page SHALL fire no `securitypolicyviolation` event (Property 8).
5. THE production build SHALL remove `console.log` and `console.debug` calls, and THE Spa SHALL never log a token, an email address or a request or response body.
6. THE `ui/` components SHALL be built only on React Aria Components and the Spa's own code, with no component library that injects `<style>` elements apart from React Aria's two fixed blocks, which R24.7 allows (RI7).
7. THE CSP's `style-src` SHALL be `'self'` followed by the SHA-256 hash of each of the two fixed `<style>` texts React Aria injects (usePress's `touch-action` block and usePreventScroll's `overscroll-behavior` block), with no `'unsafe-inline'`, no `style-src-elem` and no `style-src-attr`; an infrastructure test SHALL compute both hashes from the installed react-aria and fail if either is missing from the policy or if any other react-aria module creates a `<style>` element (D43).
8. THE Spa SHALL set Zod's `jitless` option before any schema is built, in every bundle that loads one, so no schema calls `Function`; THE CSP's `script-src` SHALL stay `'self'` with no `'unsafe-eval'` (D43).

### Requirement 25: Performance budgets

**User Story:** As a phone user on a weak connection, I want the app to load fast, so that I can check my alerts on
the court.

#### Acceptance Criteria

1. WHEN the `frontend-build` step runs, THE size check SHALL fail if the gzipped JavaScript loaded for the signed-in Home route exceeds 210 KB (210,000 bytes), or the gzipped JavaScript the Landing_Page loads before first paint exceeds 130 KB (130,000 bytes). These are the design's one budget revision (your decision at task 16.4, from 200 KB and 90 KB): React 19 with react-dom and scheduler (about 67 KB gzipped) and react-router's data router (about 31 KB) cost about 99 KB before any app code, and the Landing_Page is prerendered with its JavaScript deferred, so the HTML gives first paint without it.
2. WHEN the `frontend-build` step runs, THE size check SHALL fail if the gzipped CSS exceeds 30 KB (30,000 bytes).
3. THE Spa SHALL load one font file on first view.
4. THE built `frontend/dist` SHALL hold only `index.html`, `app.html`, the Route_Manifest and an `assets/` folder; every JavaScript, CSS and font file under `assets/` SHALL have a content hash in its name, and every file copied from `frontend/public/assets/` SHALL have a version (`.v<n>.`) in its name (D23).

### Requirement 26: Hosting contract

**User Story:** As the owner, I want S09's hosting to serve the real app with no change to how it caches or secures
the site, so that S10 only swaps the placeholder for the app.

#### Acceptance Criteria

1. THE `AppStack` SHALL pass `frontend/dist` as Web_Hosting's `siteDirectory`.
2. THE S09 placeholder site SHALL move to `infrastructure/test/fixtures/site/`, and the Web_Hosting construct tests SHALL use it as their Site_Dir with unchanged expectations, apart from the two `R9.2` entry-deployment cases that gain `robots.txt` for R31.4 (agreed in task 18.4).
3. WHEN S09's `renderIndexHtml` renders the built `frontend/dist/index.html` with a policy, THE result SHALL hold that policy in the CSP `<meta>` and no Csp_Placeholder.
4. S09's `contentSecurityPolicy`, `renderIndexHtml`, `siteConfig`, the `assets/` deployment, the certificates, web ACL, DNS records and the Stage_Config `siteOrigins` SHALL be unchanged by S10; the Routing_Function and the entry deployment change only as Requirement 31 says (D42, Q-SEO2).
5. THE app-level infrastructure tests and `synth` SHALL read `frontend/dist`, and SHALL fail with the R5.5 message when it hasn't been built.

### Requirement 27: What must not change

**User Story:** As the owner, I want S10 to add the app and one route without disturbing anything already built, so
that dev keeps polling and emailing throughout.

#### Acceptance Criteria

1. THE files under `legacy/`, `har/` and `docs/reference/`, root `SPEC.md` and root `ARCHITECTURE.md` SHALL be unchanged (Q-R1).
2. THE three S07 routes, their handlers, factories, mappers and responses SHALL be unchanged.
3. THE files under `backend/src/domain/`, `backend/src/application/ports/` and `backend/src/adapters/dynamodb/` SHALL be unchanged.
4. THE files under `backend/src/adapters/` SHALL be unchanged apart from the addition of `bookingUrlTemplate` to `BetterProvider.ts`.
5. THE Stateful stacks' snapshots SHALL be unchanged, and the Cognito user pool and SPA client settings, including optional TOTP, SHALL be unchanged.
6. THE App stacks' snapshots SHALL differ from S09's merged `main` only by the `ListCourts` function, role, policy, log group, route, integration and permission, their cdk-nag metadata, `S3Key` lines, the site's asset hash and rendered HTML, and the Requirement 31 changes to the Routing_Function code and the entry deployment.
7. THE orchestrator, worker, stream handler, notifier and subscription-sync code, schedules, queues, event source mappings and IAM statements SHALL be unchanged.
8. THE existing tests SHALL pass with unchanged case names and expected outcomes, apart from the cases the design's "Existing tests that change" list names (including the root devDependencies case, which gains `eslint-plugin-react-hooks`, agreed in task 4.1, and the frontend runtime dependencies case, which gains `zod`, agreed in task 7.2, and the two S09 `R9.2` entry-deployment cases in `WebHosting.test.ts`, which gain `robots.txt` in their names and expectations, agreed in task 18.4); outside those cases, test code may change only mechanically. Every existing `fc.assert` call that was neither awaited nor returned is awaited, with its case name and expectations unchanged, and a source-scan test keeps every fast-check `assert` call awaited or returned (agreed at task 5).
9. THE Repository SHALL add only the dependencies the design names to `frontend/package.json` (including `zod` at the version `@tennis/api-contracts` pins, for the Runtime_Config schema, agreed in task 7.2), the root `package.json` devDependencies needed for the Frontend_Project and ESLint plugins, and the packages npm adds to `package-lock.json` for them.

### Requirement 28: Dev deploy and evidence (user-run)

**User Story:** As the owner, I want S10 proven on real phones against dev, so that S11 launches an app that's known to
work.

#### Acceptance Criteria

1. WHEN the User runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`, THE diff SHALL show no change to `TennisDev-Stateful`, and in `TennisDev-App` only the R27.6 changes, with no resource replaced or removed.
2. WHEN the User deploys `TennisDev-App` immediately after the Agent's Verify_Command has passed, THE stack SHALL reach `UPDATE_COMPLETE` in eu-west-2.
3. WHEN the User calls `GET /courts` with a dev ID token, an access token and no token, THE responses SHALL be 200 with a body that passes `CourtsResponse`, 401 with the handler's Error_Response, and 401 `Unauthorized`.
4. WHEN the User runs the Smoke_Suite against the dev site with a test user created by `admin-create-user` and `admin-set-user-password --permanent`, THE suite SHALL pass on the iPhone 15 (WebKit), Pixel 8 (Chromium) and Desktop Chrome projects: sign in, setup, reload shows the saved values, pause and resume, History, sign out, axe on every screen with no violation, and no Csp violation.
5. WHEN the Smoke_Suite forces a token refresh, THE stored refresh token SHALL change and the next Http_Api request SHALL answer 200, and the evidence SHALL record this as settling INFRASTRUCTURE.md §12 item 11.
6. WHEN the Smoke_Suite has finished, THE User SHALL delete the test user and its UserPreferences item.
7. THE evidence SHALL record Lighthouse mobile scores for `/` of at least 95 for Performance and 100 for Accessibility, Best Practices and SEO, and for `/sign-in` and `/home` of at least 90 for Performance and 100 for Accessibility and Best Practices.
8. THE evidence SHALL record a sign-up with a real email address, confirmation, setup and pause on a real iPhone (Safari) and Android phone (Chrome), adding the Spa to the home screen, the link preview of a shared link, and a VoiceOver and TalkBack pass over the Alerts_Editor.
9. THE deploy commands in this spec SHALL name only `TennisDev-Stateful` and `TennisDev-App`.
10. WHEN the User runs the search checks against the dev site, `curl -I` SHALL show 200 for `/` and `/home`, 404 for `/no-such-page`, and 301 to the canonical path for `/home/` and `/Home`; the HTML of `/` fetched without JavaScript SHALL hold its `<h1>`; dev's `robots.txt` SHALL be `Disallow: /`; Google's Rich Results Test SHALL read `/`'s structured data; and a link to the dev site shared in WhatsApp SHALL show the preview card.

### Requirement 29: Documentation close-out

**User Story:** As a developer, I want the docs to match what S10 built, so that S11 and later specs start from the
truth.

#### Acceptance Criteria

1. THE Repository SHALL add `docs/architecture/FRONTEND.md` describing the Spa's architecture, layer rules, auth, data fetching, design system, security, budgets and testing as built.
2. THE SOFTWARE_ARCHITECTURE.md SHALL describe the Courts_Route in §7 and the `frontend/` layout in §8.
3. THE INFRASTRUCTURE.md SHALL describe the `ListCourts` function and route in §6.3, Web_Hosting as built in §6.6, the new role in §7, and §12 item 11 as settled.
4. THE INFRASTRUCTURE.md §10 deploy notes (the runbook until S00 adds `deploy-runbook.md`) SHALL describe turning TOTP off for a user with `admin-set-user-mfa-preference` (D21).
5. THE README.md SHALL describe running the Spa locally with `config:dev` and `dev`, and running the Smoke_Suite.
6. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S10 as done, record its scope changes (including RI1 to RI5), record that root SPEC.md's non-goals and FR4 are now contradicted by a built web UI and public API (Q-R1), and record the hand-offs: the support inbox, account deletion, email footer links (S06 wording), two-step sign-in, passkeys, the privacy notice and the ICO fee check (design "Hand-off: privacy notice"), Google Search Console with its TXT value in the same record as S11's apex SPF record (D39), per-court pages and more venues (D41).
7. THE design.md SHALL be corrected for RI1 to RI4 at close-out (RI5 is already folded in).
8. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary SHALL be recorded in the final task.

### Requirement 30: Prerendered landing page

**User Story:** As someone searching for a tennis court in Islington, I want CourtPing's page to show up and load
instantly, so that I find it and understand it straight away.

#### Acceptance Criteria

1. WHEN `npm run build -w frontend` runs, THE build SHALL render the Landing_Page with `prerender` from `react-dom/static` into `frontend/dist/index.html`, holding the page's full content, title, meta description, canonical link, Open Graph tags and JSON-LD, and SHALL build the App_Shell into `frontend/dist/app.html` with `<meta name="robots" content="noindex">`.
2. WHEN the browser loads a page whose root element already holds prerendered markup, THE Spa SHALL hydrate it with `hydrateRoot` without a hydration mismatch warning, and SHALL use `createRoot` otherwise.
3. THE Landing_Page SHALL fetch no `/config.json`, load no Auth_Library code and make no Cognito or Http_Api request before first paint.
4. WHEN the Landing_Page has hydrated, THE Spa SHALL check for a stored session in an idle callback, loading the Auth_Service only then, and SHALL show "Open CourtPing" in the header when a session exists.
5. WHEN the router moves between routes, THE Spa SHALL update the document's title, meta description and canonical link from the route's head data, with no head-management library.
6. FOR ALL public pages in the Route_Manifest, the built HTML SHALL hold one `<h1>`, a title of at most 60 characters, a meta description of 70 to 155 characters, a canonical link equal to the Prod_Origin plus the path, JSON-LD that parses with its required properties, and only internal links that resolve to a public page or an app route (Property 10).
7. THE build SHALL write the Route_Manifest with the public page `/` and its file `index.html`, and every app route path, generated from the Spa's route definitions.

### Requirement 31: Routing, canonical URLs and robots

**User Story:** As the owner, I want every URL to answer honestly, with one address per page and the dev site kept
out of search, so that search engines trust the site.

#### Acceptance Criteria

1. THE Routing_Function SHALL be generated from the Route_Manifest and SHALL rewrite `/` to `/index.html` and every app route to `/app.html`, leave a path whose last segment holds a `.` unchanged, answer a trailing-slash or upper-case variant of a known path with a 301 to the canonical path, and answer every other path with a 404 holding a small HTML "Page not found" body that links to `/` and contains no script.
2. THE Routing_Function SHALL keep S09's `www.` redirect behaviour unchanged.
3. FOR ALL request paths, THE generated Routing_Function SHALL return exactly the outcome of R31.1 for that path (Property 11).
4. THE Web_Hosting entry deployment SHALL render with `renderIndexHtml` and deploy every `.html` file in the Site_Dir, and deploy `config.json` and a per-stage `robots.txt`, all with `Cache-Control: no-cache`, and SHALL invalidate exactly those paths.
5. THE prod `robots.txt` SHALL allow all user agents to crawl everything, and the dev `robots.txt` SHALL be `User-agent: *` and `Disallow: /`.
6. THE Routing_Function code SHALL stay under CloudFront Functions' 10 KB limit, checked by a test.

## Requirements issues found while writing

- **RI1. "Paused 12 days ago" isn't possible.** The design's Home screen and retention section say Home shows how
  long alerts have been paused. `PreferencesResponse` has no timestamp, and adding one would change an S07 contract,
  which this spec must not do (R27.2). R17.3 shows "Alerts paused. Your choices are saved." without a duration. The
  design is corrected at close-out; a later spec can add `updatedAt` to the response if wanted.
- **RI2. "N alerts in the last 30 days" counts one page.** `ListNotifications` returns 20 items a page, newest first.
  Counting a full 30 days could take several requests, which works against the 2 rps throttle. R17.6 counts from the
  first page and shows "20+" when the page is full and still within 30 days.
- **RI3. Optional first name at sign-up.** The design doesn't say whether sign-up asks for a name. The pool has an
  optional `name` that the alert email uses as a greeting, so R8.1 adds an optional first-name field. Without it,
  every account has no name.

- **RI4. No `eslint-plugin-jsx-a11y`.** Found while writing tasks: version 6.10.2 declares `eslint` `^3 … || ^9` as
  its peer, and the repository runs ESLint 10.17.0, so installing it fails with a peer conflict. Forcing it with
  `--legacy-peer-deps` would hide real conflicts for every later install. R4.7 drops the plugin, which is the design's
  stated fallback; axe-core in every component test (R23.2) and in the Smoke_Suite covers the same ground at run time.
  Revisit when the plugin supports ESLint 10.
- **RI5. Hosting follows S09.** Found while writing tasks, once S09's design existed: S09 builds the CSP itself
  into a `{{CONTENT_SECURITY_POLICY}}` placeholder, deploys only `assets/` plus `index.html` and `config.json`, and
  already adds the dev site origin. R20.3, R20.4, R24.1, R24.2, R25.4, R26 and R27.6 now follow S09 instead of
  draft 4's `__API_ORIGIN__` marker and S10-owned deployments. The CSP is slightly looser than draft 4's
  (`default-src 'self'` and `base-uri 'self'` instead of `'none'`, no `manifest-src`), which still blocks every
  third-party origin. Static files move under `assets/` with versioned names, there's no `robots.txt`, and link
  previews use absolute prod URLs (design D23, D32).

- **RI6. Search and discovery (after gate 3).** Your request added design D33 to D42. Requirements 30 and 31 are
  new; R7.1, R9.1, R13.1, R13.3, R13.5, R13.6, R17.7, R20.1, R20.3, R20.4, R24.1, R24.3, R25.1, R25.4, R26.4, R27.6,
  R28.7 and R29.6 changed; R17.8, R20.6 to R20.10 and R28.10 are new. R26.4 now lets S10 change S09's routing
  function and entry deployment (Q-SEO2).

- **RI7. React Aria and Zod under the strict CSP (task 20.4).** The first smoke run failed on its first screen with
  two CSP violations the jsdom tests couldn't see. React Aria 3.54 (under React Aria Components 1.23) injects two
  fixed `<style>` blocks at run time (usePress, and usePreventScroll on iOS), and skips the first under
  `NODE_ENV=test`. Zod 4.6.7 probes `Function("")` when it builds an object schema unless `jitless` is set. Your
  decision: allow the two blocks by hash in `style-src` and run Zod jitless. R24.6 changed; R24.7 and R24.8 are new
  (design D43). A nonce can't work, because the static site has one fixed policy. The policy gains no
  `'unsafe-inline'` or `'unsafe-eval'`.

## Gate 2 answers

- **Q-R1. Root `SPEC.md` and `ARCHITECTURE.md`.** Answer: leave them unchanged and record the contradiction at
  close-out (R27.1, R29.6). SPEC.md still lists a web UI as a non-goal and FR4 says "no API Gateway or public
  endpoints"; S00's rewrite fixes both.
- **Q-R2. RI1 to RI3.** Answer: accepted. RI4 and RI5 were found after the gate, while writing tasks; they need
  your confirmation at gate 3.
