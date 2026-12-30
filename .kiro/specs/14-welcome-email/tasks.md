# Implementation Plan: 14-welcome-email

## Overview

S14 is built in TypeScript (strict), in this order:

1. Check the starting point: S13 merged, and its Notifier code as the design assumes (task 1).
2. The message and the queue (task 2), then the trigger in the sync handler (task 3).
3. The building blocks for the welcome: shared matching and London time of day (task 4), and the email (task 5).
4. The `SendWelcomeEmail` use case (task 6), the Notifier's dispatch and wiring (task 7), and the send interval
   (task 8, design Q8).
5. The infrastructure (task 9), a checkpoint (task 10), and the dev deploy and evidence (tasks 11–12).
6. Docs and close-out (task 13).

Conventions:

- **Test first.** Each implementation sub-task follows a sub-task that writes or updates the failing tests for it. An
  implementation sub-task edits no test, except where its own text says so.
- **Test names.** New blocks are prefixed `S14` and name the requirement, for example
  `describe("S14 R1.4 stale INSERT queues nothing", ...)`.
- **Property tests** use fast-check with `numRuns: 100`, `await fc.assert(...)`, and a comment tag
  `Feature: 14-welcome-email, Property N: <title>`. Oracles are plain loops, not the code under test's helpers.
- **Snapshots.** Sub-tasks that change synthesised templates or bundled code regenerate them with
  `npm test -w infrastructure -- -u`, and the sub-task lists what the snapshot diff should contain.
- **Golden files.** New welcome golden files are written with `UPDATE_GOLDEN=1` and reviewed. The Alert_Golden_Files
  must not change (R10.1).
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command and checks the evidence. The agent never runs `aws-vault exec` and never deploys `TennisProd-*`.
- **Branch.** S14 runs on its own branch, `spec/14-welcome-email`, made from `main` after S13 is merged (design Q7).
  Never stage any `tasks.meta.json`.
- **Q8 is open.** Task 8 is written for design Q8's recommended answer, (a). If you choose Q8 (b) or (c), change or
  drop this task before starting it, along with R13 and task 13's R13.5 bullet.

## Tasks

- [ ] 1. Starting point
  - Confirm S13 is merged to `main` and `spec/14-welcome-email` is branched from it
  - Check the S13 facts in design "Confirmed facts" against the code: `PermanentEmailRejection` in
    `application/ports/EmailSender.ts`; `NotifyUserLimits` and its `allowedRecipients` set; `ALLOWED_RECIPIENTS` and
    `SITE_URL` in `NotifierEnv`; `EmailComposer`'s `siteUrl` constructor argument, footer link and sign-off
  - Record any difference in this task and, if one changes the design, stop and ask before task 2
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 10.2_

- [ ] 2. The welcome message and `enqueueWelcome`
  - [ ] 2.1 Write failing tests
    - `backend/test/unit/application/ports/UserNotificationQueue.test.ts`:
      `S14 R2.1` (both shapes accepted; `kind: "alert"`, `kind: ""` and an extra field rejected)
    - `backend/test/unit/adapters/sqs/SqsUserNotificationQueue.test.ts`: `S14 R2.3` (an `enqueue` of 1 and of 11
      users sends the same bodies and batches as before), `S14 R2.4` (one request, one entry, the Welcome_Message
      body), `S14 R2.5` (a `Failed` entry throws `UserNotificationQueueError` naming the user)
    - Run the two files: only the new cases fail
    - _Requirements: 2.1–2.5_
  - [ ] 2.2 Implement
    - `UserNotificationQueue.ts`: `NotificationKind`, the optional `kind` in the strict schema, `enqueueWelcome` on
      the port, with doc comments citing D5
    - `SqsUserNotificationQueue.ts`: `enqueueWelcome` through the existing `sendBatch` and failure handling;
      `encode` unchanged for `enqueue`
    - Update `backend/test/fakes/RecordingUserNotificationQueue.ts` so it implements the port and records welcome
      calls separately (this sub-task may edit the fake only)
    - _Requirements: 2.1–2.5_

- [ ] 3. The sync handler queues a welcome on a fresh first save
  - [ ] 3.1 Write failing tests
    - `backend/test/unit/application/use-cases/QueueWelcome.test.ts`: one `enqueueWelcome` call for the user; an error
      propagates
    - `backend/test/unit/entrypoints/engine/createSubscriptionSyncHandler.test.ts`: `S14 R1.1` (a Fresh_First_Save
      queues once and logs `welcome queued`), `S14 R1.2` (MODIFY, REMOVE), `S14 R1.3` (inactive INSERT), `S14 R1.4`
      (a record exactly 15 minutes old, older, and one with no `ApproximateCreationDateTime`), `S14 R1.5` (a decode
      failure and a sync failure queue nothing and are batch item failures), `S14 R1.6` (an enqueue failure logs
      `warn` and isn't a batch item failure), `S14 R1.7` (the call comes after the `subscriptions synced` line, which
      is unchanged), `S14 R1.8` (no log line holds the email or name from the image). Use a fixed clock
    - Property 1, added to the existing `createSubscriptionSyncHandler.property.test.ts`
    - Run the files: only the new cases fail
    - _Requirements: 1.1–1.8_
  - [ ] 3.2 Implement
    - `application/use-cases/QueueWelcome.ts` as in design "QueueWelcome"
    - `createSubscriptionSyncHandler.ts`: `queueWelcome` and `clock` deps, `WELCOME_MAX_RECORD_AGE_MS`,
      `isFreshFirstSave`, and the best-effort call with a "why" comment citing D3 and D4. Update the existing handler
      tests' deps to pass a no-op `queueWelcome` and a clock (this sub-task may edit those lines only)
    - `composition/syncSubscriptions.ts`: build `QueueWelcome` with `SqsUserNotificationQueue` from
      `USER_NOTIFICATION_QUEUE_URL`, and pass `systemClock`; `entrypoints/engine/subscription-sync.ts` passes them on
    - `config/env.ts`: `USER_NOTIFICATION_QUEUE_URL` on `SubscriptionSyncEnv`, with its `env.test.ts` case written in
      3.1 (R9.3)
    - _Requirements: 1.1–1.8, 9.3_

- [ ] 4. Shared matching and London time of day
  - [ ] 4.1 Write failing tests
    - `backend/test/unit/domain/shared/LondonTime.test.ts`: `S14 R5.3` (a GMT instant, a BST instant, 00:00 and
      23:59, 01:30 on the last Sunday of March and of October)
    - `backend/test/unit/application/services/wantedOpenSlots.test.ts`: reads courts × 7 dates from the clock's
      London date and keeps only wanted slots, using the slot repository fake
    - Run the two files: only the new cases fail. The existing `NotifyUser` tests pass and aren't edited (R5.2)
    - _Requirements: 5.2, 5.3_
  - [ ] 4.2 Implement
    - `domain/shared/LondonTime.ts`: `londonTimeOfDay`, with one module-level `Intl.DateTimeFormat`
    - `application/services/wantedOpenSlots.ts`: the loop and `DAYS_NOTIFIED` moved from `NotifyUser.ts` with their
      comments; `NotifyUser` calls it
    - Check the dependency-cruiser rules still pass for the new files
    - _Requirements: 5.2, 5.3, 10.2_

- [ ] 5. The welcome email
  - [ ] 5.1 Write failing tests
    - `backend/test/unit/application/services/EmailComposer.test.ts`: `S14 R6.1–R6.4` (subject for N = 1 and N = 3,
      text body lines in order, HTML heading and paragraphs, escaping of a hostile name, court name and URL),
      `S14 R7.1–R7.3` (no-courts subject, text and HTML; no slot list or "Book quickly")
    - `EmailComposer.golden.test.ts`: add cases `welcome-two-courts`, `welcome-no-courts` and
      `welcome-escaped-name`; leave their files for 5.2. The existing cases are unchanged (R10.1)
    - Run the two files: only the new cases fail
    - _Requirements: 6.1–6.4, 7.1–7.3, 10.1_
  - [ ] 5.2 Implement
    - `EmailComposer.ts`: `composeWelcome(recipient, slots)` reusing the greeting, grouping, slot lines, styles,
      escaping and footer; `compose` unchanged
    - Write the three new golden files with `UPDATE_GOLDEN=1` and review them against design "Email text". Confirm
      `git diff --stat backend/test/fixtures/emails/` shows only new files
    - _Requirements: 6.1–6.4, 7.1–7.3, 10.1_

- [ ] 6. `SendWelcomeEmail`
  - [ ] 6.1 Write failing tests
    - `backend/test/unit/application/use-cases/SendWelcomeEmail.test.ts`: `S14 R4.1–R4.6` (each skip, the order, no
      slot read or send on a skip, no `listFor` call; use recording fakes), `S14 R5.1` (a slot at the current minute
      and earlier today are dropped, later today and tomorrow kept), `S14 R8.1–R8.6` (with and without slots, the
      rejection path with and without slots, other send errors and record errors rethrown)
    - `SendWelcomeEmail.property.test.ts`: Property 2
    - Run the two files: only the new cases fail
    - _Requirements: 4.1–4.6, 5.1, 8.1–8.6_
  - [ ] 6.2 Implement
    - `application/use-cases/SendWelcomeEmail.ts` as in design "SendWelcomeEmail", with "why" comments citing D7,
      D8 and D9
    - _Requirements: 4.1–4.6, 5.1, 8.1–8.6_

- [ ] 7. The Notifier sends each message to its use case
  - [ ] 7.1 Write failing tests
    - `backend/test/unit/entrypoints/engine/createNotifierHandler.test.ts`: `S14 R3.1–R3.7` (dispatch by `kind`, each
      log line and its fields, `failed` not a batch item failure, a throw is one, a bad body still unquoted)
    - `backend/test/unit/composition/notifyUser.test.ts`: both use cases are built and share one paced sender
    - `backend/test/integration/notificationPath.test.ts`: a first save with a matching open slot gives one welcome
      and one notification; with none, the no-courts welcome and no notification
    - Run the files: only the new cases fail
    - _Requirements: 3.1–3.7, 8.1_
  - [ ] 7.2 Implement
    - `createNotifierHandler.ts`: `sendWelcomeEmail` dep, `parseBody` returning `{ userId, kind }`, the dispatch and
      the log lines. Update the existing handler tests' deps to pass a `sendWelcomeEmail` stub (this sub-task may edit
      those lines only)
    - `composition/notifyUser.ts`: build `SendWelcomeEmail` from the same adapters, limits and paced sender;
      `entrypoints/engine/notifier.ts` passes both
    - _Requirements: 3.1–3.7, 8.1_

- [ ] 8. The send interval (design Q8 (a))
  - If you choose Q8 (b) or (c), change or drop this task before starting it
  - [ ] 8.1 Write failing tests
    - `backend/test/unit/composition/notifyUser.test.ts`: replace S06's `R6.12 SEND_INTERVAL_MS` "is 1,000" case
      with `S14 R13.1` (`SEND_INTERVAL_MS` is 150) and `S14 R13.2` (`NOTIFIER_MAX_CONCURRENCY * 1_000 /
      SEND_INTERVAL_MS` is at most 14, with `NOTIFIER_MAX_CONCURRENCY = 2` declared in the test and a comment
      naming `NotificationEngine.ts`, because the backend can't import the infrastructure). This sub-task may edit
      that case only; the `R6.12` PacedEmailSender wiring case stays as it is
    - Run the file: only `S14 R13.1` fails. `S14 R13.2` already passes at 1,000; it guards a later change to either
      number
    - `PacedEmailSender.test.ts` and `PacedEmailSender.property.test.ts` aren't edited (R13.4)
    - _Requirements: 13.1, 13.2, 13.4_
  - [ ] 8.2 Implement
    - `composition/notifyUser.ts`: `SEND_INTERVAL_MS = 150`, with its comment rewritten to cite the production quota
      of 14 a second (S13 task 13) and the Notifier's `maxConcurrency` of 2 (2 × 1,000 / 150 ≈ 13.3), and S14 Q8
    - `NotificationEngine.ts`: rewrite the comment above the Notifier's `maxConcurrency` so it no longer expects a
      throttle at today's settings, and says that raising it means working out `SEND_INTERVAL_MS` again. No property
      changes
    - Regenerate snapshots with `npm test -w infrastructure -- -u`. This change moves only the Notifier's `S3Key` in
      each App entry; any other `S3Key` in the diff comes from tasks 2–7's backend changes. No template property
      changes
    - _Requirements: 13.1–13.4_

- [ ] 9. Infrastructure
  - [ ] 9.1 Write failing tests
    - `infrastructure/test/NotificationEngine.test.ts`: `S14 R9.1`, `S14 R9.2` (exactly one new statement,
      `sqs:SendMessage` on the queue's ARN; still nothing on UserPreferences), `S14 R9.4` (the sync mapping's
      properties and the Notifier's environment and policy unchanged)
    - `nag.test.ts` passes unchanged (R9.5)
    - Run the files: only the new cases fail
    - _Requirements: 9.1, 9.2, 9.4, 9.5_
  - [ ] 9.2 Implement
    - `NotificationEngine.ts`: after the queue is created, `subscriptionSync.fn.addEnvironment(...)` and
      `userNotificationQueue.grant(subscriptionSync.fn, "sqs:SendMessage")`, with a comment citing S14 D2
    - Regenerate snapshots: each App entry changes only in `SubscriptionSync`'s environment and policy and the
      `S3Key`s
    - _Requirements: 9.1, 9.2, 9.4, 9.5_

- [ ] 10. Checkpoint
  - Run `npm run verify` and `npx cdk synth --strict` in `infrastructure/` (no credentials needed) and paste both
    summaries
  - Review the whole snapshot diff against the lists in tasks 8.2 and 9.2. Confirm
    `git status --short frontend legacy packages` is empty and `git diff --stat main -- backend/test/fixtures/emails/` shows only the three new files
  - _Requirements: 10.1, 10.4, 11.1_

- [ ] 11. Dev deploy (gate 5, USER-RUN)
  - You run, after reading the agent's summary of the expected diff:
    - `aws-vault exec tennis -- npx cdk diff TennisDev-App` in `infrastructure/`. The agent checks it changes only
      `SubscriptionSync`'s environment and policy and the functions' code (R11.2)
    - `aws-vault exec tennis -- npx cdk deploy TennisDev-App`
  - _Requirements: 11.1, 11.2_

- [ ] 12. Dev evidence (USER-RUN, the agent checks)
  - **Fresh user.** The agent prepares the commands to delete the dev test account's UserPreferences item, then the
    Cognito user, then to sign up again with `winseyjro@googlemail.com` (design "Deploy and evidence", step 3)
  - **With courts** (R11.3): complete `/setup` with a court and times that have a slot free now. Paste the save time,
    the `welcome queued` and `welcome sent` lines, the email's arrival time, subject and body, and a screenshot or
    note that History lists it
  - **Second save** (R11.4): change a time on `/alerts` and save; paste the `subscriptions synced` line and confirm no
    `welcome queued` line follows
  - **No courts** (R11.5): repeat the fresh-user steps, then choose times with nothing free; paste the email and
    confirm History is empty
  - **Allow-list** (R11.6): a dev user not on the list, made as in S13 task 10, completes setup; paste the
    `welcome skipped` line with `recipient-not-allowed` and confirm SES shows no send. Delete the user after
  - _Requirements: 11.3–11.6_

- [ ] 13. Update docs and close out
  - INFRASTRUCTURE.md §6.4 and §7 (R12.1); DATA_MODEL.md §4 (R12.2); SPEC.md FR3 (R12.3)
  - Send interval (R13.5, if task 8 was built): an "Amended by S14" note on S06 `requirements.md` R6.12, and the new
    interval in INFRASTRUCTURE.md §6.4 "Pacing and the sandbox", SOFTWARE_ARCHITECTURE.md (the `PacedEmailSender`
    lines), DATA_MODEL.md §4 "Notifying" and README.md "Notifications" ("at least a second apart")
  - SPEC_IMPLEMENTATION_PLAN.md: S14 done, with scope changes and the measured save-to-inbox time (R12.4)
  - S13 `tasks.md` task 10: replace "or trigger by changing preferences" (R12.5)
  - Fold the design's decisions into the architecture docs, and check the steering needs no change
  - Run `npm run verify` and paste its summary here (R12.6)
  - Run `spec-reviewer` over the S14 branch and record its verdict
  - S13's SES production access request (2026-12-30) described only Cognito account emails and alerts; record whether AWS needs to be told about the welcome email.
  - _Requirements: 12.1–12.6, 13.5_
