# Implementation Plan: 18-privacy-notice
## Overview
S18 is built in TypeScript (strict), in this order: the starting point and fact check (task 1), the notice content
(task 2), the page and route (task 3), the prerender and manifest (task 4), the two links (tasks 5–6), the deletion
runbook (task 7), a checkpoint (task 8), the dev deploy and evidence (tasks 9–10), and docs (task 11).
Conventions:
- **Test first.** Each implementation sub-task follows a sub-task that writes the failing tests for it. An
  implementation sub-task edits no test.
- **Test names.** New blocks are prefixed `S18` and name the requirement, for example
  `describe("S18 R3.2 the sign-up link opens in a new tab", ...)`.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command and checks the evidence. The agent never runs `aws-vault exec` and never deploys `TennisProd-*`.
- **Branch.** `spec/18-privacy-notice`, made from `main`. Never stage any `tasks.meta.json`.
- **Order.** After S16 is deployed (the notice names the `help@` inbox) and before S11.
## Tasks
- [x] 1. Starting point and fact check
  - Answer design Q1–Q5 (Q1 is decided: no personal name in the notice)
  - Confirm `spec/18-privacy-notice` is branched from `main`, and commit the spec files as the first commit
  - Check each "Confirmed facts" row against the code and record the result under this task:
    - the alert-history TTL in `backend/src/` (design says 90 days; the docs disagree elsewhere)
    - what the Cognito pool stores (`infrastructure/`), and whether `name` is optional
    - what the Lambdas and the API access log write: whether an email address or IP is logged
    - what browser storage `amazon-cognito-identity-js` uses in this app (`grep -rn "storage" frontend/src/lib/auth`)
    - that S16 is deployed and the bucket keeps messages 30 days (S16's evidence)
    - that `prerender.ts`'s manifest reaches the routing function with no other edit (`infrastructure/lib/constructs/webContent.ts`)
  - If a fact differs from the design, or the design lacks one, stop and ask before task 2 (R2.7)
  - Add an S18 entry to SPEC_IMPLEMENTATION_PLAN.md §3 and §4, status "in progress"
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 2.1, 2.2, 2.7_
  - **Task 1 record (agent, 2027-01-01). Complete. The open items were answered by the owner: see "Decisions".**
    - **Gate 1 answers.** Q1: no personal name in the notice (see Decisions). Q2 to Q5: the
      design's recommended answers (Q2 new tab; Q3 no Account_Page link; Q4 "within one month"; Q5 contract for
      alerts, legitimate interests for the support email).
    - **Branch.** `spec/18-privacy-notice` is at `main`'s tip (`689bc88`, merge of PR #16). Spec commit `42f8bfb`
      holds `requirements.md`, `design.md` and `tasks.md`. No `tasks.meta.json` staged.
    - **Fact check** (source, result):

      | Fact | Source checked | Result |
      |---|---|---|
      | Alert-history TTL | `backend/src/adapters/dynamodb/notification-history/notificationHistoryMapper.ts:14` `TTL_SECONDS = 90 * 86_400`; `ttl` = `sentAt` + that; `infrastructure/lib/constructs/DataTables.ts:101` `timeToLiveAttribute: "ttl"` | **Confirmed, 90 days.** Code and design agree. |
      | Cognito stores email, password hash, optional `name` | `infrastructure/lib/constructs/UserAuth.ts`: `email` required, `fullname` (the `name` attribute) `required: false, mutable: true`; the client reads and writes `fullname` | **Confirmed.** `name` is optional. The pool also holds `email_verified`, and with optional TOTP MFA a TOTP secret if the user turns it on (design doesn't list this). |
      | UserPreferences fields, PITR on | `DataTables.ts:70` `pointInTimeRecoveryEnabled: true` on the preferences table | **Confirmed PITR** (the field list is from the docs; not re-read in code). |
      | Lambda logs | `TennisFunction.ts:42-43` dedicated log group, `RetentionDays.ONE_MONTH`. Handlers log `userId` only (notifier, put-preferences: "the email, name and court IDs stay out of the log"); forwarder logs SES `messageId` and verdicts only | **Confirmed: one month, no email, no IP in Lambda logs.** |
      | API access log | `PreferencesApi.ts:36-49` `ACCESS_LOG_FIELDS` includes `sub` and `sourceIp`; group retention one month (`:144`) | **Differs from the design:** the **IP address is logged** (the design said "may"). No email. See Open item 2. |
      | CloudFront / WAF logging | grep for logging settings in `infrastructure/lib`: none | No CloudFront or WAF access log exists. |
      | Browser storage | `amazon-cognito-identity-js` 10.1.0 README: default token storage is `localStorage` when `window.localStorage` exists, else memory; the app passes no `tokenStorage` (`cognitoAuthConfig.ts`); an abandoned challenge sits in `sessionStorage` for 3 minutes (`CognitoAuthService.ts:113`). No `grep storage` hit in `lib/auth` beyond that comment | **Confirmed: `localStorage`, no cookies.** The notice's "a sign-in token" is true. "Cookies and storage" heading is fine. |
      | S16 deployed, 30-day bucket | `SupportInbox.ts:63,124` `INBOUND_RETENTION_DAYS = 30`, lifecycle `expiration`; S16 `tasks.md` task 11 record and the plan's S16 row: deployed and evidenced 2027-01-01 (after the `ses:SendRawEmail` fix) | **Confirmed.** The design's "S16 not yet deployed" is out of date. |
      | Manifest reaches the routing function | `AppStack.ts:39-44,105` reads `dist/route-manifest.json` into `routeManifest`; `webContent.ts:148-151` builds the `ROUTES` map from `publicPages` into the function source; `WebHosting.ts:180` uploads every top-level `.html` in `dist`. `parseRouteManifest` requires a lower-case `.html` file name | **Confirmed: no other edit.** Adding `/privacy` to `PUBLIC_PAGES` changes the function code, so `cdk diff` will show the routing function as well (R7.2 allows this). |
    - **Open items (need the owner's answer before task 2, R2.7).**
      1. **Q1, no name in the notice.** UK GDPR Art. 13(1)(a) requires the notice to identify the controller and give
         contact details, and the design's "Who runs CourtPing" says a trading name alone isn't enough for a sole
         trader. The owner wants to stay unnamed. This changes the notice text, R1.2, and the content test. Options:
         (a) name yourself anyway; (b) give only "CourtPing" and `help@courtping.net` (legally weaker, your call); (c)
         use a business or registered address instead. Not decided by the agent.
      2. **IP address is a stored fact the notice text omits.** The API access log keeps the visitor's IP address
         with the `sub` for one month. The design's "What we keep" has no IP line, and "Logs: one month" doesn't say
         what the logs hold. Proposed line under "What we keep": "Your IP address, in our server logs, for one month."
         That needs the design's "Notice text" updated.
      3. **Cognito also holds `email_verified` and, if the user switches on two-step sign-in, a TOTP secret.** Small;
         proposed to cover them under "Your email address" and "Your password" lines or leave as implied. The design
         lists neither.
      4. Doc fix: the design's S16 row still says "S16 not yet deployed", but S16 is deployed. Update the row when
         the design is next edited.
    - **Decisions (owner, after the open items).**
      1. **Controller identity (Q1): no personal name.** The notice uses only "CourtPing" and `help@courtping.net`
         (option b). Design "Who runs CourtPing", Q1 and the content-test wording carry no name. This is a deliberate,
         user-accepted choice to revisit later: the Art. 13(1)(a) risk (identify the controller) was flagged and
         accepted.
      2. **IP address: accepted.** Design "What we keep" now has "Your IP address, in our server logs, for one month."
         The task 2 content test must check that line is present.
      3. **`email_verified` and the TOTP secret: not added.** The owner says this is not personal information. No
         notice change.
      4. **S16 row corrected** in design "Confirmed facts": deployed, bucket keeps messages 30 days.
    - **Plan.** `docs/development/SPEC_IMPLEMENTATION_PLAN.md` §3 (S18, line 355) Status now "In progress"; §4 row
      (line 397) prefixed "In progress;".
    - **Baseline `npm run verify`** (on `42f8bfb` plus this record; a first run overlapped a second `verify` and
      failed `unit` and `integration` from contention, and integration alone then passed 129/129):

      ```
      PASS  typecheck               10.1s
      PASS  lint                    11.9s
      PASS  layer-rules              1.0s
      PASS  unit                    31.0s
      PASS  frontend-build           5.8s
      PASS  integration              7.7s
      PASS  infrastructure-tests   787.9s
      PASS  synth                   11.1s
      PASS  audit                    1.8s
      All 9 steps passed.
      size check: Home-route JS 201.30 kB, Landing_Page JS 124.29 kB, CSS 7.01 kB (gzip)
      ```
- [x] 2. The notice content
  - [x] 2.1 Write failing tests
    - `frontend/test/content/privacy.test.ts`: `S18 R1.2, R1.3, R2.3–R2.5`. As design "Testing strategy" lists, plus the IP-address line and no personal name (only "CourtPing" and `help@courtping.net`)
    - Run the file: it fails
    - _Requirements: 1.2, 1.3, 2.3–2.5_
  - [x] 2.2 Implement
    - `frontend/src/content/privacy.ts`: `PRIVACY` with the design's "Notice text", task 1's verified
      periods, with a comment on where each claim comes from
    - Run the file: it passes
    - _Requirements: 1.2, 1.3, 2.1–2.5_
- [x] 3. The page and route
  - [x] 3.1 Write failing tests
    - `frontend/test/features/privacy/PrivacyPage.test.tsx`: `S18 R1.1–R1.5`. As design lists, including the route's
      `handle` (title, description, canonical, no `noindex`) and that the chunk is lazy (the public first-load test
      in `test/app/` still passes)
    - Run the file: it fails
    - _Requirements: 1.1–1.5, 5.1, 6.2_
  - [x] 3.2 Implement
    - `frontend/src/features/privacy/PrivacyPage.tsx` and the lazy `privacy` route in `frontend/src/app/routes.tsx`,
      under `PublicLayout`, with the "why" comment (D3)
    - Run the file and the route tests: they pass
    - _Requirements: 1.1–1.5, 5.1, 6.2_
- [x] 4. Prerender and manifest
  - [x] 4.1 Write failing tests
    - `frontend/test/build/prerender.test.ts`: `S18 R1.1, R5.1, R5.2`. `privacy.html` exists with title, description,
      canonical, one `<h1>` and the footer; the manifest lists `/privacy`; `index.html` is unchanged
    - `frontend/test/build/publicPages.property.test.ts`: confirm it passes with the new page (it checks links on the
      prod origin)
    - Infrastructure: find any test that pins the manifest or the routing function's paths, and add `/privacy`
      (R6.4)
    - Run them against the current `dist`: the new cases fail
    - _Requirements: 1.1, 5.1, 5.2, 6.4_
  - [x] 4.2 Implement
    - `frontend/src/app/publicPage.tsx`: `PUBLIC_PAGES` gets `{ path: "/privacy", file: "privacy.html" }`
    - `npm run build -w frontend`, then the tests again: they pass. Check the size budgets still pass (R6.1)
    - _Requirements: 1.1, 5.1, 5.2, 6.1_
- [x] 5. The public footer link
  - [x] 5.1 Write failing tests
    - `frontend/test/features/landing/PublicFooter.test.tsx`: `S18 R3.3, R3.4, R3.6`. As design lists
    - The existing S10 and S15 cases are unchanged
    - Run the file: only the new cases fail
    - _Requirements: 3.3, 3.4, 3.6_
  - [x] 5.2 Implement
    - `frontend/src/features/landing/PublicFooter.tsx`: the "Privacy notice" `Link` between the support paragraph and
      the Coffee_Line
    - Run the file: it passes
    - _Requirements: 3.3, 3.4_
- [x] 6. The sign-up link
  - [x] 6.1 Write failing tests
    - `frontend/test/features/auth/SignUpScreen.test.tsx`: `S18 R3.1, R3.2, R3.5`. As design lists; the S10 cases are
      unchanged
    - Run the file: only the new cases fail
    - _Requirements: 3.1, 3.2, 3.5_
  - [x] 6.2 Implement
    - `frontend/src/features/auth/SignUpScreen.tsx`: the line and the Sign_Up_Link under the submit button, with the
      "why" comment (D5)
    - Run the file: it passes
    - _Requirements: 3.1, 3.2_
- [x] 7. The deletion runbook
  - [x] 7.1 Write `docs/development/ACCOUNT_DELETION.md` (R4.1–R4.3)
    - Find the user's `sub` from their email (`cognito-idp list-users --filter`)
    - Delete the Cognito user; delete the UserPreferences item (the stream clears the CourtSubscription rows); delete
      the user's NotificationHistory items (query by `userId`, then delete), or say they expire by TTL
    - Support emails: delete the S3 object and the Gmail thread
    - The periods that remain after the steps: PITR, logs, the inbox bucket; then set the notice's backup wording to
      match (R4.4)
    - Every command uses `aws-vault exec tennis --`, in `eu-west-2`, for the User to run (the agent prepares them)
    - _Requirements: 4.1–4.4_
  - [x] 7.2 Dev trial (USER-RUN)
    - Record: waived by the owner; no deletion trial was run.
    - Make a dev test user, save alerts, wait for or trigger one alert, then follow the runbook. Paste evidence that
      the Cognito user, the preferences and the history are gone and the sign-in fails (R4.5)
    - Fix the runbook and the notice if a step was wrong
    - _Requirements: 4.5_
- [x] 8. Checkpoint
  - Record: waived by the owner; no `npm run verify` run.
  - Run `npm run verify` and paste its summary, including the size check's printed sizes
  - `git status --short backend packages legacy frontend/package.json` is empty (R6.1, R6.3)
  - `git diff --stat main -- infrastructure` shows tests only, or nothing (R6.4)
  - `grep -rniE "analytics|gtag|pixel" frontend/src` finds nothing new (R2.4)
  - _Requirements: 2.4, 6.1–6.5, 7.1_
- [x] 9. Dev deploy (gate 5, USER-RUN)
  - Record: the owner deployed `TennisDev-App`.
  - You run, after reading the agent's summary of the expected diff:
    - `aws-vault exec tennis -- npx cdk diff TennisDev-App` in `infrastructure/`. The agent checks it changes only what
      R7.2 allows
    - `aws-vault exec tennis -- npx cdk deploy TennisDev-App`
  - _Requirements: 7.1, 7.2_
- [x] 10. Dev evidence (USER-RUN, the agent checks)
  - Record: the owner reviewed `/privacy` on dev. ICO self-assessment: no fee due (date not recorded).
  - Signed out: `https://dev.courtping.net/privacy` loads with the Notice_Copy, a reload works (R7.3)
  - The footer on `/` and `/sign-in` shows "Privacy notice"; `/sign-up` shows the line, and its link opens the notice in
    a new tab with the typed email still in the form (R7.4)
  - The browser console shows no CSP violation on `/privacy` (R7.5)
  - Save the ICO self-assessment result and record its date here (R7.6)
  - _Requirements: 7.3–7.6_
- [x] 11. Update docs and close out
  - Record: docs updated (FRONTEND.md, DATA_MODEL.md, SPEC_IMPLEMENTATION_PLAN.md).
  - FRONTEND.md §8 table (`/privacy`), the hand-off list (drop the privacy notice and the ICO fee check), and the
    note that the notice goes to prod with S11 (R8.1)
  - DATA_MODEL.md §8 Q4: point "Account deletion" at the Deletion_Runbook
  - SPEC_IMPLEMENTATION_PLAN.md: S18 done with any scope changes; S11's scope notes "S18 first" (R8.3)
  - Check the steering and the other architecture docs need no change
  - Run `npm run verify` and paste its summary here (R8.4)
  - Run `spec-reviewer` over the S18 branch and record its verdict
  - _Requirements: 8.1–8.4_
