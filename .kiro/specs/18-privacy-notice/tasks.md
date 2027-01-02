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
- [-] 1. Starting point and fact check
  - Answer design Q1–Q5 (Q1 needs your name for the notice)
  - Confirm `spec/18-privacy-notice` is branched from `main`, and commit the spec files as the first commit
  - Check each "Confirmed facts" row against the code and record the result under this task:
    - the alert-history TTL in `backend/src/` (design says 90 days; the docs disagree elsewhere)
    - what the Cognito pool stores (`infrastructure/`), and whether `name` is optional
    - what the Lambdas and the API access log write: whether an email address or IP is logged
    - what browser storage `amazon-cognito-identity-js` uses in this app (`grep -rn "storage" frontend/src/lib/auth`)
    - that S16 is deployed and the bucket keeps messages 30 days (S16's evidence)
    - that `prerender.ts`'s manifest reaches the routing function with no other edit (`infrastructure/lib/constructs/webContent.ts`)
  - If a fact differs from the design, or the design lacks one, stop and ask before task 2 (R2.6)
  - Add an S18 entry to SPEC_IMPLEMENTATION_PLAN.md §3 and §4, status "in progress"
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 2.1, 2.2, 2.6_
- [ ] 2. The notice content
  - [~] 2.1 Write failing tests
    - `frontend/test/content/privacy.test.ts`: `S18 R1.2, R1.3, R2.3–R2.5`. As design "Testing strategy" lists
    - Run the file: it fails
    - _Requirements: 1.2, 1.3, 2.3–2.5_
  - [~] 2.2 Implement
    - `frontend/src/content/privacy.ts`: `PRIVACY` with the design's "Notice text", Q1's name and task 1's verified
      periods, with a comment on where each claim comes from
    - Run the file: it passes
    - _Requirements: 1.2, 1.3, 2.1–2.5_
- [ ] 3. The page and route
  - [~] 3.1 Write failing tests
    - `frontend/test/features/privacy/PrivacyPage.test.tsx`: `S18 R1.1–R1.5`. As design lists, including the route's
      `handle` (title, description, canonical, no `noindex`) and that the chunk is lazy (the public first-load test
      in `test/app/` still passes)
    - Run the file: it fails
    - _Requirements: 1.1–1.5, 5.1, 6.2_
  - [~] 3.2 Implement
    - `frontend/src/features/privacy/PrivacyPage.tsx` and the lazy `privacy` route in `frontend/src/app/routes.tsx`,
      under `PublicLayout`, with the "why" comment (D3)
    - Run the file and the route tests: they pass
    - _Requirements: 1.1–1.5, 5.1, 6.2_
- [ ] 4. Prerender and manifest
  - [~] 4.1 Write failing tests
    - `frontend/test/build/prerender.test.ts`: `S18 R1.1, R5.1, R5.2`. `privacy.html` exists with title, description,
      canonical, one `<h1>` and the footer; the manifest lists `/privacy`; `index.html` is unchanged
    - `frontend/test/build/publicPages.property.test.ts`: confirm it passes with the new page (it checks links on the
      prod origin)
    - Infrastructure: find any test that pins the manifest or the routing function's paths, and add `/privacy`
      (R6.4)
    - Run them against the current `dist`: the new cases fail
    - _Requirements: 1.1, 5.1, 5.2, 6.4_
  - [~] 4.2 Implement
    - `frontend/src/app/publicPage.tsx`: `PUBLIC_PAGES` gets `{ path: "/privacy", file: "privacy.html" }`
    - `npm run build -w frontend`, then the tests again: they pass. Check the size budgets still pass (R6.1)
    - _Requirements: 1.1, 5.1, 5.2, 6.1_
- [ ] 5. The public footer link
  - [~] 5.1 Write failing tests
    - `frontend/test/features/landing/PublicFooter.test.tsx`: `S18 R3.3, R3.4, R3.6`. As design lists
    - The existing S10 and S15 cases are unchanged
    - Run the file: only the new cases fail
    - _Requirements: 3.3, 3.4, 3.6_
  - [~] 5.2 Implement
    - `frontend/src/features/landing/PublicFooter.tsx`: the "Privacy notice" `Link` between the support paragraph and
      the Coffee_Line
    - Run the file: it passes
    - _Requirements: 3.3, 3.4_
- [ ] 6. The sign-up link
  - [~] 6.1 Write failing tests
    - `frontend/test/features/auth/SignUpScreen.test.tsx`: `S18 R3.1, R3.2, R3.5`. As design lists; the S10 cases are
      unchanged
    - Run the file: only the new cases fail
    - _Requirements: 3.1, 3.2, 3.5_
  - [~] 6.2 Implement
    - `frontend/src/features/auth/SignUpScreen.tsx`: the line and the Sign_Up_Link under the submit button, with the
      "why" comment (D5)
    - Run the file: it passes
    - _Requirements: 3.1, 3.2_
- [ ] 7. The deletion runbook
  - [~] 7.1 Write `docs/development/ACCOUNT_DELETION.md` (R4.1–R4.3)
    - Find the user's `sub` from their email (`cognito-idp list-users --filter`)
    - Delete the Cognito user; delete the UserPreferences item (the stream clears the CourtSubscription rows); delete
      the user's NotificationHistory items (query by `userId`, then delete), or say they expire by TTL
    - Support emails: delete the S3 object and the Gmail thread
    - The periods that remain after the steps: PITR, logs, the inbox bucket; then set the notice's backup wording to
      match (R4.4)
    - Every command uses `aws-vault exec tennis --`, in `eu-west-2`, for the User to run (the agent prepares them)
    - _Requirements: 4.1–4.4_
  - [~] 7.2 Dev trial (USER-RUN)
    - Make a dev test user, save alerts, wait for or trigger one alert, then follow the runbook. Paste evidence that
      the Cognito user, the preferences and the history are gone and the sign-in fails (R4.5)
    - Fix the runbook and the notice if a step was wrong
    - _Requirements: 4.5_
- [~] 8. Checkpoint
  - Run `npm run verify` and paste its summary, including the size check's printed sizes
  - `git status --short backend packages legacy frontend/package.json` is empty (R6.1, R6.3)
  - `git diff --stat main -- infrastructure` shows tests only, or nothing (R6.4)
  - `grep -rniE "analytics|gtag|pixel" frontend/src` finds nothing new (R2.4)
  - _Requirements: 2.4, 6.1–6.5, 7.1_
- [~] 9. Dev deploy (gate 5, USER-RUN)
  - You run, after reading the agent's summary of the expected diff:
    - `aws-vault exec tennis -- npx cdk diff TennisDev-App` in `infrastructure/`. The agent checks it changes only what
      R7.2 allows
    - `aws-vault exec tennis -- npx cdk deploy TennisDev-App`
  - _Requirements: 7.1, 7.2_
- [~] 10. Dev evidence (USER-RUN, the agent checks)
  - Signed out: `https://dev.courtping.net/privacy` loads with the Notice_Copy, a reload works (R7.3)
  - The footer on `/` and `/sign-in` shows "Privacy notice"; `/sign-up` shows the line, and its link opens the notice in
    a new tab with the typed email still in the form (R7.4)
  - The browser console shows no CSP violation on `/privacy` (R7.5)
  - Save the ICO self-assessment result and record its date here (R7.6)
  - _Requirements: 7.3–7.6_
- [~] 11. Update docs and close out
  - FRONTEND.md §8 table (`/privacy`), the hand-off list (drop the privacy notice and the ICO fee check), and the
    note that the notice goes to prod with S11 (R8.1)
  - DATA_MODEL.md §8 Q4: point "Account deletion" at the Deletion_Runbook
  - SPEC_IMPLEMENTATION_PLAN.md: S18 done with any scope changes; S11's scope notes "S18 first" (R8.3)
  - Check the steering and the other architecture docs need no change
  - Run `npm run verify` and paste its summary here (R8.4)
  - Run `spec-reviewer` over the S18 branch and record its verdict
  - _Requirements: 8.1–8.4_
