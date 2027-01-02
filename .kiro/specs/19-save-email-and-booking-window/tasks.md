# Implementation Plan: 19-save-email-and-booking-window
## Overview
S19 is built in TypeScript (strict). Order: the starting point and evidence (tasks 1 to 2), Part A (tasks 3 to 5), Part B
(tasks 6 to 8), docs and copy (task 9), a checkpoint (task 10), the dev deploy and evidence (tasks 11 to 12), and
close-out (task 13). Part B can be built and shipped without Part A. The two parts touch different files, except
`tasks.md`'s docs task and the deploy.
Conventions:
- **Test first.** Each implementation sub-task follows a sub-task that writes the failing tests for it. An
  implementation sub-task edits no test.
- **Test names.** New blocks are prefixed `S19` and name the requirement, for example
  `describe("S19 R1.3 a pause queues nothing", ...)`.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command and checks the evidence. The agent never runs `aws-vault exec` and never deploys `TennisProd-*`.
- **Branch.** `spec/19-save-email-and-booking-window`, made from `main`. Never stage any `tasks.meta.json`.
- **Order.** After S18 is merged, or on its own branch from `main`. Independent of S11.
## Tasks
- [-] 1. Booking-window evidence (agent, one evening, no AWS credentials)
  - **Already recorded (2027-01-02, from the dev worker's `court checked` logs, 10 days):** H2 holds. At 21:45 on 31 Dec
    every court wrote 0 new slots; at 22:00 they wrote 4 to 15 (Highbury 47 fetched and 0 written, then 58 and 11).
    27 Dec wrote 13 to 15 at 22:00; 30 Dec wrote 8 to 14 at 22:03. Runs after 22:05 wrote 0 to 2. The live Captures
    below now only confirm the minute, so they may be cut to 21:55, 22:00, 22:02 and 22:05 on one court
  - Answer design Q1 to Q7 (recommended answers assumed below)
  - Make the Captures in R6.1. Use one script kept under `/tmp`, not the repo, that sends the headers
    `BetterApiClient` sends (`Accept`, `Origin`, `Referer`, `User-Agent`), waits 1 second between requests and prints
    `London time | court | date | HTTP status | entries by action_to_show.status`. Courts: `highbury-tennis` and
    `tennis-court-outdoor` at `islington-tennis-centre`. 7 times × 2 courts × 4 dates plus 7 `dates` calls is 63
    requests, spread over an hour. Delete the script and any saved bodies after the result is recorded
  - Conclude, with this rule:
    - **H2** if at 22:05 or earlier `today + 6` returns 200 with at least one `BOOK` entry on a court that had a 422
      at 21:30, for both courts, and `today + 7` is still a 422 at 22:30
    - **H1** if `today + 6` is still a 422 at 22:30 for both courts
    - **Neither** otherwise (for example `today + 7` opens, or one court behaves differently): stop and ask
  - Record under this task: every Capture line, the conclusion, the minute `today + 6` first returned any entry and
    first returned a `BOOK` entry (R6.4), and the `dates` endpoint's length before and after 22:00
  - Confirm `spec/19-save-email-and-booking-window` is branched from `main`, and commit the spec files as the first
    commit
  - Re-check design "Confirmed facts" against the code (`courts.ts`, `CheckCourtAvailability.ts`,
    `createSubscriptionSyncHandler.ts`, `NotificationEngine.ts`, `DataTables.ts`, `PreferencesApi.ts`) and record any
    difference
  - Add an S19 entry to SPEC_IMPLEMENTATION_PLAN.md §3 and §4, status "in progress"
  - Run `npm run verify` and paste its summary as the baseline
  - If the result is H1 or neither, stop before task 2 and ask (R6.3, R8.3)
  - _Requirements: 6.1 to 6.5, 8.3_
  - **Task 1 record (agent, 2027-01-02, session at 11:40 London):**
    - **WAIVER (user decision, 2027-01-02): the live Captures are waived.** The user accepted the existing dev worker
      `court checked` log evidence (27, 30 and 31 Dec, "Already recorded" above) as the basis for H2 and waived the
      live 21:30 to 22:30 Captures. No `/tmp` script was written and nothing was fabricated. Not measured, and not
      to be claimed: every Capture line, the minute `today + 6` first returned any entry and first returned a `BOOK`
      entry (R6.4), the `dates` endpoint's length before and after 22:00, and the 21:30 422 baseline and 22:30
      `today + 7` check for both courts.
    - **Conclusion: H2, based on the log evidence only.** It was not reached by the stated Capture rule (which needs
      the live captures), so it is a user-accepted conclusion, not a verified one. The logs show new slots appearing
      in the 22:00 run (0 written at 21:45 on 31 Dec, 4 to 15 at 22:00; 13 to 15 at 22:00 on 27 Dec; 8 to 14 at
      22:03 on 30 Dec), which bounds the release to between the 21:45 and 22:00 runs, in the poll schedule's
      resolution. It does not show the exact minute, whether `today + 7` stays closed, or the `dates` length.
    - **Spec consequences (tasks 6 to 9 must follow):**
      - The design's "release at 22:00" (Q6) is **unverified** as an exact minute. The 22:00 switch in
        `extraDayFrom` is still the right setting, since the 22:00 run is the first that saw the new day, and the
        schedule polls at 22:00, 22:05, 15, 30, 45.
      - Task 6: no change to the code plan. Keep `extraDayFrom: "22:00"`. Comments must say "from the 22:00 run" or
        "observed in the worker logs", not "released at 22:00".
      - Task 7.2: the rewritten 422 comments must not state a verified release minute.
      - Task 8.2: the landing FAQ says new slots appear "around 10pm" (or "from about 10pm"), and the "How far ahead"
        entry says 6 days, or 7 from about 10pm. It must not give a precise minute or say "at 22:00 exactly". The
        `checked` date is the date of the log evidence, and the entry must not say it was tested live.
      - Task 9: SPEC.md, ARCHITECTURE.md, README.md and the other docs use the same "about 10pm" wording and must
        not claim a verified release minute. The R9.4 grep should also find no "exactly 22:00" or "at 22:00"
        claims for the release.
      - Task 12 (dev evidence) is the first live check. The 22:00 run's "court checked" line showing 7 dates
        confirms the code, not the release minute.
    - **Q1 to Q7:** answered as recommended (design.md "Open questions", gate 1): Q1 (a), Q2 (a), Q3 no, Q4 no
      change, **Q5 H2 (log evidence only; live Captures waived by the user on 2027-01-02, release minute and `dates`
      length unverified)**, Q6 22:00 (the switch point, not a verified release minute), Q7 yes.
    - **Branch:** `spec/19-save-email-and-booking-window` points at the same commit as `main` (e549f0b). The spec
      files (`design.md`, `requirements.md`, `tasks.md`) are the first commit. No `tasks.meta.json` is staged.
    - **Design "Confirmed facts" re-check against the code (all hold, no difference found):**
      `courts.ts` has `daysAhead: 6` on 10 courts; `CheckCourtAvailability.ts:75` is
      `LondonDate.today(...).next(court.daysAhead + 1)`; `NotificationEngine.ts:200,206` schedules are
      `0/15` hours `7-21,23` and `0,5,15,30,45` hour `22`, London (60 + 4 + 5 = 69 runs);
      `DataTables.ts:47,69` use `NEW_AND_OLD_IMAGES`; `PreferencesApi.ts:152` throttle 2/s burst 10;
      `createSubscriptionSyncHandler.ts` has `WELCOME_MAX_RECORD_AGE_MS` (15 min) and `isFreshFirstSave` with
      `queueWelcome`; `decodePreferencesChange.ts` reads only NewImage; `UserPreferencesItem.ts` has `updatedAt`;
      `AlertsScreen.tsx:148,215` disables Save unless `unsaved`; `HomeScreen.tsx:187-197` `setActive` PUTs stored
      choices with the new `active`; `LondonTime.ts` has `londonTimeOfDay`. Line-number drift: `NotificationEngine.ts`
      and `DataTables.ts` are in `infrastructure/lib/constructs/`, and the preferences repository is in
      `adapters/dynamodb/user-preferences/`. The `NotificationEngine.ts` named in the task is the infrastructure
      construct, not a backend file.
    - **Plan:** S19 added to `docs/development/SPEC_IMPLEMENTATION_PLAN.md` §3 and §4, status "in progress".
    - **Baseline `npm run verify` (2027-01-02, branch at e549f0b plus spec files):**
      ```
      PASS  typecheck               10.0s
      PASS  lint                    12.8s
      PASS  layer-rules              1.1s
      PASS  unit                    33.1s
      PASS  frontend-build           6.4s
      PASS  integration              9.8s
      PASS  infrastructure-tests    48.0s
      PASS  synth                    8.4s
      PASS  audit                    1.7s
      All 9 steps passed.
      ```
- [~] 2. Find the tests that change
  - Run the backend suite with a temporary local edit of `daysAhead` to 5 (not committed) and list every failing file,
    and grep for `daysAhead: 6`, `next(7)`, `7 dates` and `.length).toBe(7)` in `backend/test/`. Record the list here so
    task 7.1 edits exactly those
  - Grep the S14 tests for "not queued for a MODIFY" and list them for task 4.1 (R5.3)
  - _Requirements: 5.3, 7.1_
- [ ] 3. Part A: domain, decoder and message
  - [~] 3.1 Write failing tests
    - `Preferences.sameChoicesAs`: same; courts reordered; windows reordered or split but watching the same hours;
      each of courts, a window, `active` different; only email or name different (R1.6). Property 2: an equivalence
      relation that agrees with `subscriptionKeys()` set equality plus `active`
    - `decodePreferencesChange`: MODIFY gives `previous`; INSERT and REMOVE give null; a MODIFY with no OldImage or an
      invalid one gives null and does not throw; an invalid NewImage still throws
    - `UserNotificationMessage`: accepts `saved`, rejects other kinds and extra fields (R2.1)
    - `SqsUserNotificationQueue`: `enqueue` bodies and the welcome's `{"userId":…,"kind":"welcome"}` byte for byte;
      `saved` body; a rejected entry throws `UserNotificationQueueError` (R2.2, R2.3)
    - `QueueSavedEmail`
    - _Requirements: 1.6, 2.1 to 2.3_
  - [~] 3.2 Implement them
    - `Preferences.sameChoicesAs`; `previous` in `PreferencesChange`; `NotificationKind` with `saved`;
      `enqueueKind` replacing `enqueueWelcome`; `QueueWelcome` calling it; `QueueSavedEmail`
    - _Requirements: 1.6, 2.1 to 2.3_
- [ ] 4. Part A: the trigger
  - [~] 4.1 Write failing tests
    - `createSubscriptionSyncHandler`: the R1.1 to R1.5 cases. Replace "not queued for a MODIFY" (R5.3). Property 1
    - _Requirements: 1.1 to 1.5, 5.3_
  - [~] 4.2 Implement it
    - `emailKindFor` in the handler, `queueSaved` in `SubscriptionSyncDeps`, its wiring in `subscription-sync.ts`, and
      the `warn` line. `isFreshFirstSave` becomes the INSERT case of `emailKindFor`
    - _Requirements: 1.1 to 1.5_
- [ ] 5. Part A: sending
  - [~] 5.1 Write failing tests
    - `currentOpenSlots` (the welcome's started-slot tests move here); `SendSavedEmail` (each skip and its order,
      started slots, with and without courts, no NotificationHistory calls, rejection, rethrow; Property 3);
      `EmailComposer.composeSaved` with golden files `saved-two-courts`, `saved-no-courts`, `saved-escaped-name`;
      `createNotifierHandler` dispatch and log lines; integration: a save with a free matching slot sends one saved
      email and leaves NotificationHistory empty
    - `SendWelcomeEmail`, `NotifyUser` and the existing golden files are not edited
    - _Requirements: 3.1 to 3.7, 4.1 to 4.4, 5.2_
  - [~] 5.2 Implement them
    - Move the slot steps out of `SendWelcomeEmail` into `services/currentOpenSlots.ts`. Add `SendSavedEmail`,
      `composeSaved`, the handler branch, and the composition in `composition/notifyUser.ts`. Run the welcome and
      alert suites unchanged
    - _Requirements: 3.1 to 3.7, 4.1 to 4.4_
- [ ] 6. Part B: the date list
  - [~] 6.1 Write failing tests
    - `datesToCheck`: 21:59 and 22:00 London on a GMT day and a BST day, the two clock-change days, 23:59, 00:00, a
      court with no `extraDayFrom`. Catalogue: every Better court has `daysAhead` 5 and `extraDayFrom` "22:00"; the
      ClubSpark entries are unchanged (they're commented out, so test the type and a fixture court). Property 4
    - `CheckCourtAvailability`: 6 dates and no `today + 6` at 12:00, 7 at 22:00; a fetched empty date still closes its
      stored slots; a date it didn't request is never written or closed (R7.7)
    - _Requirements: 7.1 to 7.8_
  - [~] 6.2 Implement it
    - `Court.extraDayFrom`, `datesToCheck`, the catalogue values, and the call in `CheckCourtAvailability`. Rewrite
      the `daysAhead` doc comment
    - _Requirements: 7.1 to 7.7_
- [ ] 7. Part B: existing tests and comments
  - [~] 7.1 Update the tests task 2 listed, changing only their expected date counts and dates, each with a comment
    naming S19
  - [~] 7.2 Rewrite the 422 comments in `BetterApiClient.ts` and `betterApi.ts` so they no longer call the 422 "the
    normal state for most of the day". The rule and its tests stay
  - _Requirements: 7.6, 9.6_
- [ ] 8. Landing FAQ
  - [~] 8.1 Write failing tests in the landing content tests for the new "When do new slots appear?" text and the new
    "How far ahead does CourtPing look?" entry, their `source` files and `checked` date (R9.1 to R9.3)
  - [~] 8.2 Edit `frontend/src/content/landing.ts` (and nothing else under `frontend/`). Use task 1's numbers: if they
    differ from the design's text, edit the text to say what was measured
  - _Requirements: 9.1 to 9.3_
- [~] 9. Docs
  - SPEC.md: FR1 (window and release), FR3 (the saved email line replaces "Later saves, pauses and resumes send none"),
    the opening paragraph's "10pm nightly release for the following day", the performance line's dates
  - ARCHITECTURE.md lines 83, 207 and 224 to 226; README.md (the poll description around line 36, the request counts
    near 410, "next 7 days" near 545 and 587); DATA_MODEL.md §4 and §5's poll description and the request counts;
    INFRASTRUCTURE.md §6.4's schedule comments and the Better load paragraph near line 915 and line 1142;
    SOFTWARE_ARCHITECTURE.md's D32 paragraph; `docs/architecture/component-architecture.drawio` only if it states the
    window
  - An amendment note in S14's design ("Out of scope: emails on later saves" is superseded by S19 Q1) and in the S14
    entry of SPEC_IMPLEMENTATION_PLAN.md
  - Check R9.4 with a grep and paste the result (no match without the H2 wording)
  - _Requirements: 9.4, 9.5, 9.7_
- [~] 10. Checkpoint
  - Run `npm run verify` and paste its summary. If a test fails, fix it before task 11
  - State the cost arithmetic (R10.3): Part A adds at most a few SES emails a day at $0.0001 each; Part B removes about
    560 of 4,830 requests a day
  - _Requirements: 10.1 to 10.3, 11.1_
- [~] 11. Dev deploy (gate 5, USER-RUN)
  - Build first, then show the diff: `aws-vault exec tennis -- npx cdk diff TennisDev-App`. It must show only new
    `S3Key`s on Lambda functions (R11.1). If it shows anything else, stop and ask
  - `aws-vault exec tennis -- npx cdk deploy TennisDev-App`
  - The agent prepares the commands and checks the output. `TennisProd-*` is not deployed
  - _Requirements: 11.1, 11.2_
- [~] 12. Dev evidence (USER-RUN, the agent checks)
  - Use a dev user whose address is on the dev allow-list, with a first save done:
    1. Change one court in Alerts, save. Expect one "Alerts saved" email within about 10 seconds that lists the courts
       free now, and the Notifier line "saved email sent". Paste the `From`, `Subject` and the log line
    2. Save again with nothing changed (send the same `PUT` with `curl` and the user's token, since the UI disables
       Save). Expect no email and no "saved email" line
    3. Pause on Home. Expect no email. Resume. Expect one saved email
    4. Query NotificationHistory for the user: no item for any of the above (R5.2)
    5. Create a second dev user, first save. Expect exactly one welcome and no saved email
  - Before 22:00 London: read the worker's `court checked` line for one court and paste it (6 dates, R7.4). After the
    22:00 run: paste the same line (7 dates, R7.5). Commands: `aws-vault exec tennis -- aws logs filter-log-events
    --region eu-west-2 --log-group-name <worker group> --filter-pattern '"court checked"' --start-time <epoch ms>`
  - Clean up the second dev user with S10's clean-up commands
  - _Requirements: 7.4, 7.5, 7.9, 11.3_
- [~] 13. Close-out
  - Update SPEC_IMPLEMENTATION_PLAN.md §3 and §4 to done, with scope changes and the task 1 result
  - Note S18's privacy notice: no change needed if it says only "alert emails". If it lists the emails CourtPing sends,
    add the saved email
  - Run `npm run verify` one last time
  - _Requirements: 11.4_
## Notes
- **Order for a quick win.** Tasks 6 to 8 can ship alone if Part A's questions aren't settled. Task 1 needs one evening
  (21:30 to 22:30 London) and no credentials, so start it first.
- **Risk in task 1.** Better may change its window at any time. The Captures are a snapshot. The worker's 422 rule
  (unchanged) is the safety net if it does.
- **Not verified here.** Whether a free logged-in Better account gets 7 days. CourtPing never logs in, so nothing
  depends on it.
