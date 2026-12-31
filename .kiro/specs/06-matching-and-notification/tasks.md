# Implementation Plan: 06-matching-and-notification

## Overview

S06 is built in TypeScript (strict). The Better bug fix comes first, so polling recovers before anything relies on it:
the stray file and the schema (task 1), then the recorded fixture, which needs an evening window and your approval
(task 2). The backend follows from the inside out: the SES client and env schemas (task 3), the two adapters and the
pacing decorator (tasks 4 and 5), the golden files (task 6), the stream handler with its half of the engine (task 7),
the notifier handler (task 8), a DynamoDB Local test of the whole path (task 9) and a backend checkpoint (task 10).
The infrastructure comes next: the stage config, `Monitoring` and `EmailSending` (task 11), the Notifier in the engine
(task 12), the dev trigger (task 13) and a full checkpoint (task 14). Then the dev deploy and its evidence (task 15,
USER-RUN, with the ops address asked for just before the deploy), and the documentation close-out (task 16).

Task 7 includes the engine's stream-handler changes because the stream-handler entry parses
`COURT_SUBSCRIPTION_TABLE` and `USER_NOTIFICATION_QUEUE_URL` at cold start from the moment it is wired: without the
matching construct change in the same task, `bundles.test.ts` would fail until task 12 and the backend checkpoint
couldn't pass.

Conventions:

- **Test first.** Each implementation sub-task is preceded by a sub-task that writes or updates the failing tests for
  it. An implementation sub-task edits no test, except where its own text says so (for example to fill in a logical
  ID captured at the first synthesis).
- **Test names.** New files use S06 requirement numbers, for example `describe("R4.11 a batch that opens nothing makes
  no lookup", ...)`. New blocks in existing files are prefixed `S06`. Existing cases change only as the design's
  "Existing tests that change" table lists, and each sub-task that makes such a change names the row.
- **Unlisted test changes stop the task.** If any existing case outside that table has to change, stop and ask before
  editing it; the table and R15.10 are then updated with the answer. Mechanical changes R15.10 allows (imports, setup
  helpers, construct props, `StageConfig` literals) need no question, but are listed in the sub-task's notes.
- **Running one test file.** `npx jest --selectProjects unit -- <path>`; integration files
  `npx jest --selectProjects integration -- <path>` (needs Docker); infrastructure files
  `npm test -w infrastructure -- --runTestsByPath test/<File>.test.ts`; scripts files
  `npx jest --selectProjects unit -- scripts/test/<file>`. Never run Jest in watch mode.
- **Type-check the infrastructure.** ts-jest in `infrastructure/` doesn't type-check, so every sub-task that touches
  `infrastructure/` also runs `npx tsc -p infrastructure` (and `npm run build`), and a type error counts as a failure.
- **No prettier.** It isn't a dependency and `npx prettier` hangs. Formatting is checked by `npm run lint`.
- **Property tests** use fast-check 5.0.1 (`import * as fc from "fast-check"`), `numRuns: 100`, one test per property,
  and a comment tag `Feature: 06-matching-and-notification, Property N: <title>`. Oracles are plain conditions and
  loops over the generated data. `fc.record` builds null-prototype objects, so expected values are plain literals.
  Every property sub-task is required, as in S04, S05 and S07.
- **Powertools 2.38 facts to rely on, not rediscover:** `processPartialResponse` throws `FullBatchFailureError` when
  every record fails, and reports a DynamoDB record with no `SequenceNumber` as `""`. The Logger copies every own
  property of an `Error`, so every error attribute in a log line is a plain `{ name, message }` (design D17).
- **IAM as synthesised.** CDK integration defaults can widen grants (S07 found `scopePermissionToRoute`). After each
  synthesis that adds a grant, compare the role's statements with the design's IAM table; anything extra is a stop.
- **Lint rules for constructs.** `awscdk/no-construct-in-public-property-of-construct` and
  `awscdk/no-construct-in-interface` reject concrete construct types in public properties and props, so use `ITopic`,
  `SesSending` and strings, as the design's sketches do.
- **Snapshots.** A sub-task that changes a bundled backend file or a template regenerates the snapshots with
  `npm test -w infrastructure -- -u`, reads the diff with `git diff --patience main --
  infrastructure/test/__snapshots__/` (git's default algorithm misaligns the Dev and Prod blocks), and records what
  changed. `TennisAccount` must stay identical to `main` throughout, and the Stateful entries too except for the
  `SendingDomain` resources that 11.2 adds (D35, D36); any other change there is a stop. Sub-tasks that write the snapshot file sit in different dependency waves.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command with `aws-vault exec tennis --` and `--region eu-west-2` and its placeholders filled in, and checks the
  evidence. The agent never runs `aws-vault` or any AWS command, never deploys `TennisProd-*`, `TennisAccount` or the
  legacy stack, and runs `npm run build` and `npm run verify` immediately before the deploy.
- **The only live calls by the agent** are `npm install` in 3.2 and the Better GETs you approve in 2.1.
- **Project domain (Q11, added 2026-12-28).** Email is sent from `mail.dev.courtping.net` (dev) and
  `mail.courtping.net` (prod), whose identities and DNS records the Stateful stacks create in the existing
  `courtping.net` zone (design D36–D39). Tasks 11, 14, 15 and 16 carry the change; tasks 1–10 are unaffected.
- **Never stage or commit.** Leave changes uncommitted. Never stage any `tasks.meta.json` or
  `.kiro/specs/00-dev-workflow/`, which were untracked before S06 began.

## Tasks

- [x] 1. Fix the Better schema (bug fix)
  - [x] 1.1 Remove the stray `better-d7.json`
    - Run `cmp better-d7.json backend/test/fixtures/better/times-not-viewable-422.json` and
      `node -e "const f=require('fs'),u=require('util');console.log(u.isDeepStrictEqual(JSON.parse(f.readFileSync('better-d7.json','utf8')),JSON.parse(f.readFileSync('backend/test/fixtures/better/times-not-viewable-422.json','utf8'))))"`
    - Show both results. While designing, the bytes differed (184 vs 223, whitespace only) and the parsed JSON was
      equal (D10). Delete `better-d7.json` only after the user confirms; if the JSON differs, stop and ask
    - _Requirements: 2.7_
  - [x] 1.2 Write failing tests for entries that can't be booked yet
    - `backend/test/unit/adapters/booking-providers/better/BetterApiClient.test.ts`, new `S06` block: an entry with `action_to_show: { status: null }` and one with `action_to_show: {}` are returned with `status` `null` (R1.1, R1.2); `action_to_show` missing, `null` or a string, and `status` as `42`, `true`, `{}` or `[]`, each throw `BetterApiError` naming `2026-11-12` and the field (R1.4). Design table row 1: remove the row `a missing status` from the `R5.5 … names the date and the field for %s` table
    - `BetterProvider.test.ts`, new `S06` block: a body mixing BOOK (with spaces), FULL, BOOK with 0 spaces and `null`-status entries, one of them with the price `Members only`, gives only the bookable slots and doesn't throw (R1.3)
    - New `backend/test/unit/application/use-cases/CheckCourtAvailability.nullStatus.test.ts`, with `forbidLiveFetch`, the real `BetterProvider` over `fakeFetch`, `InMemorySlotRepository` and `FixedClock`: a slot stored open whose entry is now `null` is closed by AP-03 (R1.7); a date whose body holds BOOK, other string statuses and `null` entries makes `execute` resolve with no failed date (R3.2)
    - Run the three files: only the new cases fail
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.7, 2.6, 3.2, 15.11_
  - [x] 1.3 Accept `null` and missing statuses in `betterApi.ts`
    - Per the design's "Better schema": `status: string | null`, `z.string().nullable().default(null)` (D1); comments in `BetterApiClient.ts` (doc comment of `fetchTimes`) and `BetterProvider.ts` (`isBookable`); no other code change (D12, R1.6)
    - Regenerate the snapshots: only the worker's `S3Key` in both App entries may change; record it
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - Recorded: `git diff --patience main -- infrastructure/test/__snapshots__/` changes 2 lines, both the `S3Key` of
      `NotificationEngineWorkerFunction868CD230`, in `TennisDev-App` and `TennisProd-App`:
      `6737deae1efa969f9814caf17865bf80f9fc8dda87f0a1ea081bf78c50762e93.zip` →
      `f162322c090c5b5daa5509b0ae2f2524e451c105e39620712a8dfa7d0af5d8ac.zip`. The Stateful entries and `TennisAccount`
      are unchanged. `npm run test:unit`: 2,125 passed, 21 failed, all of them 3.1's cases for 3.2 (`env.test.ts` 19,
      `clients.test.ts` 1, `workspace.test.ts` 1); `npm test -w infrastructure`: 1,225 passed
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 1.7, 3.1, 3.2_
  - [x] 1.4 Write the property test for entries that can't be booked yet
    - **Property 1: Entries that can't be booked yet change nothing**, in `backend/test/unit/adapters/booking-providers/better/BetterProvider.nullStatus.property.test.ts`, reusing S02 Property 6's entry arbitrary and `forbidLiveFetch`
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.5**

- [ ] 2. Capture the null-status fixture (needs an evening window and approval)
  - [ ] 2.1 Read the failures and capture one response
    - **USER-RUN**, first: the Q9 log read of the requirements (`describe-log-groups` for the worker log group, then `filter-log-events` for `court check failed` from `1798372800000`). The agent records in the design's D11 which dates and London times failed, and whether failures recur each evening
    - **Ask the user to approve**, once, up to 3 GETs per D9, then send them between 21:05 and 21:55 London, from this machine, in this order, stopping at the first body that holds an entry with `action_to_show.status` `null`: `tennis-court-outdoor`, `highbury-tennis`, `tufnell-park-tennis`, each for London today + 6, with `curl -sS -o <file> -w '%{http_code}\n' -H 'Accept: application/json' -H 'Origin: https://bookings.better.org.uk' -H 'Referer: https://bookings.better.org.uk/' -H 'User-Agent: Mozilla/5.0 (compatible; TennisCourtNotifier/1.0)' 'https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/<court>/v2/times?date=<date>'`
    - Keep that body unedited as `backend/test/fixtures/better/times-<court>-<date>.json`; add the name to `BetterFixture` in `betterFixtures.ts` and the capture date and London time to its doc comment (R2.1). If none of the 3 holds a `null` status, stop and ask; never commit a hand-edited body (R2.3)
    - _Requirements: 2.1, 2.2, 2.3, 2.5_
  - [ ] 2.2 Test the provider on the recorded fixture and record the finding
    - `BetterProvider.test.ts`, `S06` block: the fixture through `fakeFetch` gives exactly one open slot per entry with status `"BOOK"` and spaces > 0, with the expected list computed from the parsed JSON by the test, and no other slot (R2.4)
    - This tests 1.3's code; if it fails, stop and report rather than changing `backend/src`
    - Update the design's D11 with whether the hypothesis holds (null entries on the newest date in the hour before the 22:00 release), from the fixture and 2.1's log read (R2.5)
    - Run `npx jest --selectProjects unit -- backend/test/unit/adapters/booking-providers/better`
    - _Requirements: 2.4, 2.5, 2.6_

- [x] 3. Add the SES client and the backend config
  - [x] 3.1 Write failing tests for the env schemas, the client and the dependency list
    - `backend/test/unit/config/env.test.ts`, new `S06` block: `StreamHandlerEnv` reads exactly `COURT_SUBSCRIPTION_TABLE` and `USER_NOTIFICATION_QUEUE_URL`; `NotifierEnv` exactly `USER_PREFERENCES_TABLE`, `COURT_AVAILABILITY_TABLE`, `NOTIFICATION_HISTORY_TABLE`, `SENDER_ADDRESS` and `SES_CONFIGURATION_SET`; each rejects a missing or empty value, and `SENDER_ADDRESS` `not-an-address`, with the variable's name and no value in the message (R8.4)
    - `backend/test/unit/composition/clients.test.ts`, new `S06` case: `sesClient()` returns one shared `SESv2Client`
    - `scripts/test/workspace.test.ts` (design table: `BACKEND_RUNTIME_DEPENDENCIES` gains `@aws-sdk/client-sesv2`)
    - Run the three files: only these cases fail
    - _Requirements: 8.4, 15.12_
  - [x] 3.2 Install `@aws-sdk/client-sesv2` and add the schemas and `sesClient()`
    - `npm install @aws-sdk/client-sesv2@3.1197.0 --save-exact -w backend`; check `git diff package-lock.json` adds only that package and what npm needs for it, and record the added entries here
    - `config/env.ts` and `composition/clients.ts` per the design (D19, D21)
    - Regenerate the snapshots: only `S3Key` lines of functions that import `config/env.ts` change; record them
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - Recorded, lockfile: `npm install` reported "added 1 package". `git diff package-lock.json` adds 21 lines: the
      line `"@aws-sdk/client-sesv2": "3.1197.0"` in the `backend` workspace's `dependencies`, and one entry
      `node_modules/@aws-sdk/client-sesv2` 3.1197.0 (Apache-2.0, `engines.node >=20.0.0`, integrity
      `sha512-6iZU5CDexZCNYME25MXR46mzNci1xv2gll8jQJeEuLF3VKOgemprhsGlAl8kI+PKCMGtupGKnMxAusXhPwzeyg==`). Its
      dependencies (`@aws-sdk/core` 3.982.2, `@aws-sdk/credential-provider-node` 3.973.2,
      `@aws-sdk/signature-v4-multi-region` 3.996.53, `@aws-sdk/types` 3.975.2, `@smithy/core`,
      `@smithy/fetch-http-handler`, `@smithy/node-http-handler`, `@smithy/types`, `tslib`) were already in the
      lockfile, so nothing else was added or changed
    - Recorded, snapshots: `git diff --patience main -- infrastructure/test/__snapshots__/` changes 24 lines, all
      `S3Key`, for the six functions whose composition imports `config/env.ts`, in both `TennisDev-App` and
      `TennisProd-App`. Against 1.3's state:
      `NotificationEngineOrchestratorFunction83206A75` `ba8f35b2…d005d0` → `cc04294d59735a8055830f4c56cbb2b5ea141d099240669569b779359d2f4b02.zip`;
      `NotificationEngineSubscriptionSyncFunction7C108AC1` `5751afbf…a967` → `2e396451e6f29c53529f8d8b16b99f68777cdc8fc21ab6a51c30f2f42bbe4355.zip`;
      `NotificationEngineWorkerFunction868CD230` `f162322c…d5d8ac` (1.3's) → `1ccae82f1991fab2515eb2b79f2e6c1d000a177dac70654929331139f236353d.zip`;
      `PreferencesApiGetPreferencesFunction2CA4399D` `6483b4b4…c54c` → `16677136ccfd28c8d55db8ccf287c45a8b7104595ee2c54977df83b8def7c85a.zip`;
      `PreferencesApiListNotificationsFunctionFB7340B8` `479c7974…5dec` → `88e3db13b7f205ce7c16d4fd4d19632d3bb1534e205a38105f79fc8dcaac410e.zip`;
      `PreferencesApiPutPreferencesFunctionC23D04E1` `2e47923e…7c26` → `4eb0901737fa812c577a4eff1593fa54cda87939101809af7c5de57cc6de267a.zip`.
      The stream handler's `S3Key` is unchanged (its entry doesn't import `config/env.ts` yet). The Stateful entries
      and `TennisAccount` are unchanged. `npm run build` and `npm run lint` pass; `npm run test:unit`: 2,146 passed,
      0 failed (3.1's 21 cases now pass); `npm test -w infrastructure`: 1,225 passed, 5 snapshots passed
    - _Requirements: 8.4, 15.12_

- [x] 4. Build the user-notification queue adapter
  - [x] 4.1 Write failing tests for `SqsUserNotificationQueue`
    - New `backend/test/unit/adapters/sqs/SqsUserNotificationQueue.test.ts`, with a recording client as in `SqsCourtCheckQueue.test.ts`: 1, 10, 11 and 25 users give 1, 1, 2 and 3 `SendMessageBatch` calls of at most 10 entries, in order, to the queue URL; each body is exactly `{"userId":"<id>"}`; a `Failed` entry in the first of three batches still sends the other two, then throws `UserNotificationQueueError` naming that user ID, code and message; a rejected `send` is rethrown unchanged; an empty list makes no call (R5.1, R5.2)
    - Run it: fails with "Cannot find module"
    - _Requirements: 5.1, 5.2_
  - [x] 4.2 Implement `adapters/sqs/SqsUserNotificationQueue.ts`
    - Per the design (D20): bodies through `UserNotificationMessage.parse`; the port and the schema unchanged (R5.4)
    - No test edited. Run `npm run build`, `npm run lint` and the file
    - _Requirements: 5.1, 5.2, 5.4_
  - [x] 4.3 Write the property test for the queue adapter
    - **Property 2: The user-notification adapter sends each user once, in batches of ten, and reports every rejection**, in `backend/test/unit/adapters/sqs/SqsUserNotificationQueue.property.test.ts`
    - **Validates: Requirements 5.1, 5.2, 5.3**

- [x] 5. Build the SES sender and the send pacing
  - [x] 5.1 Write failing tests for `SesEmailSender` and `PacedEmailSender`
    - New `backend/test/unit/adapters/ses/SesEmailSender.test.ts`, with a recording client: the exact `SendEmailCommand` input for one composed email (R8.1); the `MessageId` is returned (R8.2); a rejection whose message is SES's "Email address is not verified. The following identities failed the check in region EU-WEST-2: alice@example.com" gives an `EmailSendError` whose message has the SES error name and `<address>` instead of the address; a response with no `MessageId` gives `EmailSendError`; neither error has a `cause` (R8.3, D18)
    - New `backend/test/unit/adapters/ses/PacedEmailSender.test.ts`, with a manual clock and a recording `sleep`: the first send doesn't wait; sends 200 ms apart wait 800 ms; sends 1,500 ms apart don't wait; a rejected inner send still starts the interval and its rejection is passed on (R6.12)
    - Run both: fail with "Cannot find module"
    - _Requirements: 6.12, 8.1, 8.2, 8.3_
  - [x] 5.2 Implement `adapters/ses/SesEmailSender.ts` and `adapters/ses/PacedEmailSender.ts`
    - Per the design (D7, D18, D19); `describeSesError` redacts addresses
    - No test edited. Run `npm run build`, `npm run lint` and both files; `npm run verify`'s layer-rules step accepts the new folder
    - _Requirements: 6.12, 8.1, 8.2, 8.3_
  - [x] 5.3 Write the property test for the SES adapter
    - **Property 3: The SES adapter sends exactly the composed email and never leaks an address in an error**, in `backend/test/unit/adapters/ses/SesEmailSender.property.test.ts`
    - **Validates: Requirements 8.1, 8.2, 8.3**
  - [x] 5.4 Write the property test for the pacing
    - **Property 4: Sends start at least a second apart, and never wait longer than needed**, in `backend/test/unit/adapters/ses/PacedEmailSender.property.test.ts`
    - **Validates: Requirements 6.12**

- [x] 6. Lock the email with golden files
  - [x] 6.1 Write the golden-file test and generate the files
    - New `backend/test/unit/application/services/EmailComposer.golden.test.ts` and `backend/test/fixtures/emails/`, per the design's "Golden files": the five cases, subject, text and HTML each compared byte for byte; writes files only with `UPDATE_GOLDEN=1`, and a missing file otherwise fails naming the flag (R9.1, R9.2)
    - Run it once without the flag (fails: files missing), once with `UPDATE_GOLDEN=1` (writes 15 files), then without (passes). Check the files hold S03's wording (R9.3) and that `git diff main -- backend/src/application/services` is empty; list the files here
    - Recorded: without the flag, the 15 R9.1 cases failed with `Golden file … is missing; run the test with
      UPDATE_GOLDEN=1 to write it`, and the 2 R9.2 cases passed; with `UPDATE_GOLDEN=1`, 17 passed and 15 files were
      written; without the flag again, 17 passed. `git diff main -- backend/src/application/services` is empty, so the
      wording and layout are S03's (R9.3). `npx eslint` on the test file passes. Files in
      `backend/test/fixtures/emails/` (bytes; UTF-8, `\n` only, no trailing newline):
      `one-slot.subject.txt` 30, `one-slot.text.txt` 341, `one-slot.html` 1,729;
      `two-courts.subject.txt` 31, `two-courts.text.txt` 696, `two-courts.html` 2,547;
      `dropped-court.subject.txt` 30, `dropped-court.text.txt` 335, `dropped-court.html` 1,723;
      `no-name.subject.txt` 30, `no-name.text.txt` 335, `no-name.html` 1,723;
      `escaped-name.subject.txt` 30, `escaped-name.text.txt` 358, `escaped-name.html` 1,780
    - _Requirements: 9.1, 9.2, 9.3_

- [x] 7. Queue subscribers from the stream handler (AP-04)
  - [x] 7.1 Write failing backend tests for the stream handler, its builder and its entry
    - `backend/test/unit/entrypoints/engine/createStreamHandler.test.ts`, new `S06` block per the design's unit tests, with a real `FindSubscribersForOpenedSlots` on `InMemorySubscriptionRepository` and `RecordingUserNotificationQueue` (R4.2–R4.8, R4.11). Design table row 2: the case `an INSERT of an open slot logs one info line…` expects exactly `slot opened` then `subscribers queued`. Mechanical: `handlerWith` passes `findSubscribers`
    - New `backend/test/unit/composition/findSubscribers.test.ts`, as `checkCourtAvailability.test.ts` does
    - `backend/test/unit/architecture/entrypoint-layout.test.ts` (design table row 3, first half): the stream-handler entry's builder list gains `composition/findSubscribers`
    - Run the three files: only the new and changed cases fail
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.8, 4.9, 4.11, 13.1, 13.2_
  - [x] 7.2 Implement the stream handler, its builder and its entry
    - `createStreamHandler.ts` per the design (D13–D15, D17); `composition/findSubscribers.ts`; `stream-handler.ts` wires `buildFindSubscribers()` and keeps `decodeSlotChange` (R13.2), and its header comment no longer says it reads no variable
    - Expected until 7.5: `bundles.test.ts`' StreamHandler load and R14.2 cases fail (the construct doesn't set the two variables yet), and the snapshot test fails on the stream handler's `S3Key`; 7.5 regenerates it. Record the failing case names; nothing else in `npm test -w infrastructure` may fail
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - Recorded: `npm run build` and `npm run lint` clean; `npm run test:unit`: 135 suites, 2,195 passed.
      `npm test -w infrastructure`: 1,220 passed, 5 failed, all expected until 7.5. `bundles.test.ts`:
      `R14.1 each bundle loads in Node and exports a handler function › StreamHandler`,
      `R14.2 the StreamHandler bundle handles the INSERT fixture without calling AWS › returns { "batchItemFailures": [] }`
      and `… › logs exactly one \`slot opened\` line for the fixture's slot (R9.1, R9.2)`, each a `ValidationError`
      naming `COURT_SUBSCRIPTION_TABLE` and `USER_NOTIFICATION_QUEUE_URL` at import. `snapshot.test.ts`:
      `R8.4 stack template snapshots › TennisDev-App` and `› TennisProd-App`, each one line, the `S3Key` of
      `NotificationEngineStreamHandlerFunctionBC2EBAD3`:
      `4046a0fa5a974831b1d8bbd50f40b3aba81d641dd77491ac0324d7e686bf4a17.zip` →
      `3181771a4a6aac81d7035cc8c9758986bb7c69c43d616887d1b9da10b0d1f454.zip`. Snapshots not regenerated
    - _Requirements: 4.1, 4.6, 4.7, 4.8, 4.9, 4.11, 13.1, 13.2_
  - [x] 7.3 Write the model-based property test for the stream handler
    - **Property 5: A stream batch queues exactly the subscribers of what opened, and reports exactly what failed**, in `backend/test/unit/entrypoints/engine/createStreamHandler.property.test.ts`, with records built from `streamFixtures.ts` and failures injected by subclassing the fakes, as S03 does
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.11**
  - [x] 7.4 Write failing infrastructure tests for the stream handler's half of the engine
    - `infrastructure/test/NotificationEngine.test.ts` (design table rows for this file, stream-handler parts): `QUEUE_IDS` gains `UserNotificationQueue` and `UserNotificationDlq`, `creates exactly five queues` → seven; `FUNCTIONS`' StreamHandler `envSchema` → `StreamHandlerEnv`; `StreamHandler's environment is the TennisFunction defaults only` → defaults plus the two variables; `R12.5 …` mapping gains `MaximumBatchingWindowInSeconds: 30`; the StreamHandler statements case gains the `Query` and `SendMessage` statements; the `S05 R10.5 / S07 R12 …` block's queue count → 7; the `no S05 resource … refers to …` case leaves out the StreamHandler function and policy. Each renamed case states its new number or scope
    - New `S06` blocks: the two queues (R11.2, R11.3); the stream handler keeps its construct ID and 10 s timeout and has exactly its two variables (R11.7); the stream mapping's filter, retries, age, bisect, window and destination (R11.8); the stream role's exact statements with `Match.objectEquals` after normalisation, no `index/` resource and no wildcard (R12.1, R12.3)
    - `infrastructure/test/app.test.ts`: the App list gains 2 queues and 2 queue policies
    - `infrastructure/test/bundles.test.ts` (design table, stream-handler parts): the StreamHandler's expected variables gain the two names; the block `R14.2 the StreamHandler bundle handles the INSERT fixture without calling AWS` is replaced by the S06 R13.4 block of the design's Testing Strategy (no-opening record: no failure, no line; INSERT: `slot opened`, `subscribers lookup failed` with the SDK's credentials error, `FullBatchFailureError`) (D28)
    - Run the three files and `npx tsc -p infrastructure`: only the new and changed cases fail
    - _Requirements: 4.10, 11.2, 11.3, 11.6, 11.7, 11.8, 11.9, 12.1, 12.3, 13.3, 13.4_
  - [x] 7.5 Add the user-notification queues and the stream handler's wiring to `NotificationEngine`
    - Per the design's "`NotificationEngine` additions": `maxBatchingWindow` on the existing mapping; the DLQ and queue after the subscription-sync block; the stream handler's two variables, its hand-written CourtSubscription `Query` and `queue.grant(…, "sqs:SendMessage")` (D25)
    - Check the synthesised stream-handler role against the design's IAM table; anything extra is a stop
    - Regenerate the snapshots: App entries gain only the two queues and their policies, and change only the stream handler's environment, policy, mapping window and `S3Key`; record the diff summary and the new logical IDs here
    - No test edited. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
    - Recorded, IAM: the synthesised `NotificationEngineStreamHandlerFunctionServiceRoleDefaultPolicyD8B3A621` holds
      exactly the design table's five statements: X-Ray write on `*`; `sqs:GetQueueAttributes`, `GetQueueUrl`,
      `SendMessage` on `StreamHandlerFailures`; the 4 stream-read actions on the CourtAvailability stream ARN;
      `dynamodb:Query` on the CourtSubscription table ARN (no `index/`); `sqs:SendMessage` on `UserNotificationQueue`.
      Nothing extra
    - Recorded, snapshots: `git diff --patience main -- infrastructure/test/__snapshots__/` is 266 insertions and 14
      deletions, all in `TennisDev-App` and `TennisProd-App`; the Stateful entries and `TennisAccount` are unchanged.
      Against 7.2's state, each App entry gains the four resources `NotificationEngineUserNotificationQueueDD86FFBD`,
      `NotificationEngineUserNotificationQueuePolicy74A71661`, `NotificationEngineUserNotificationDlqB120EB76` and
      `NotificationEngineUserNotificationDlqPolicyA61D6892` (TLS-only deny), and changes only
      `NotificationEngineStreamHandlerFunctionBC2EBAD3` (`COURT_SUBSCRIPTION_TABLE` from the Stateful output
      `PublishOutputRefDataTablesCourtSubscriptionC9E73F907332E229`, `USER_NOTIFICATION_QUEUE_URL` as `Ref` of the
      queue, and `S3Key` `4046a0fa…bf4a17` → `3181771a4a6aac81d7035cc8c9758986bb7c69c43d616887d1b9da10b0d1f454.zip`),
      its default policy (the two statements above) and its mapping (`MaximumBatchingWindowInSeconds: 30`). The other
      12 `S3Key` lines that differ from `main` are 3.2's, with the values recorded there. No cdk-nag metadata changed
    - Recorded, checks: `npm run build`, `npx tsc -p infrastructure` and `npm run lint` clean; `npm test -w
      infrastructure` before regenerating: 1,243 passed, 2 failed (the two App snapshots); after: 12 suites, 1,245
      passed, 5 snapshots passed; `npm run synth -- --quiet` with no AWS variables set synthesised all five stacks with
      no cdk-nag or RequireRetention finding; `npm run test:unit`: 136 suites, 2,196 passed
    - _Requirements: 4.10, 7.2, 11.2, 11.3, 11.6, 11.7, 11.8, 11.9, 12.1, 12.3, 13.3, 13.4, 13.5, 15.8_

- [x] 8. Build the notifier handler (AP-05 to AP-08)
  - [x] 8.1 Write failing tests for the notifier handler, its builder and its entry
    - New fixture `backend/test/fixtures/events/sqs-user-notification.json` (one SQS record, body `{"userId":"8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"}`)
    - New `backend/test/unit/entrypoints/engine/createNotifierHandler.test.ts`, per the design's unit tests (R6.1, R6.2, R6.5–R6.9, R6.11, R7.1)
    - New `backend/test/unit/composition/notifyUser.test.ts`, as `checkCourtAvailability.test.ts` does
    - `entrypoint-layout.test.ts` (design table row 3, second half): `ENTRIES` gains `engine/notifier.ts` with `createNotifierHandler` and `composition/notifyUser`; `entrypoints/engine holds exactly the four entries and their four factories` expects five and says five; new `S06` case: only `application/ports/UserNotificationQueue.ts` declares `UserNotificationMessage`, and `adapters/sqs/SqsUserNotificationQueue.ts` and `createNotifierHandler.ts` import it by value
    - Run the four files: only the new and changed cases fail
    - _Requirements: 6.1, 6.2, 6.5, 6.6, 6.7, 6.8, 6.9, 6.11, 7.1, 13.1, 13.2_
  - [x] 8.2 Implement the notifier handler, its builder and its entry
    - `entrypoints/engine/createNotifierHandler.ts` per the design (D16, D17); `composition/notifyUser.ts` (`SEND_INTERVAL_MS` 1,000, D7, D21); `entrypoints/engine/notifier.ts`; the doc comment of `NotifyUser.ts` per D34, and nothing else under `backend/src/application`
    - No function bundles `notifier.ts` yet, so the snapshots don't change
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 6.1, 6.8, 6.9, 6.11, 6.12, 8.4, 13.1, 13.2_
  - [x] 8.3 Write the model-based property test for a notifier batch
    - **Property 6: A notifier batch emails each user at most once, with exactly their matching slots**, in `backend/test/unit/entrypoints/engine/createNotifierHandler.property.test.ts`, with `preferencesArb` and the S03 slot and notification arbitraries
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.11, 7.1**
  - [x] 8.4 Write the property test for a repeated batch
    - **Property 7: Processing the same messages again sends nothing new**, in the same file as 8.3
    - **Validates: Requirements 6.10**

- [x] 9. Test the notification path against DynamoDB Local
  - [x] 9.1 Write `backend/test/integration/notificationPath.test.ts`
    - Per the design's integration test: rows and preferences through the S04 repositories, a stream batch through the real stream handler on `DynamoSubscriptionRepository` and a recording queue, each body through the real notifier on the three Dynamo repositories and `RecordingEmailSender`; check the email's slots and the stored NotificationHistory item (R6.7); the same body again sends nothing (R6.10)
    - This tests existing code; if a case fails, stop and report rather than changing `backend/src`
    - Run `npx jest --selectProjects integration -- backend/test/integration/notificationPath.test.ts`
    - _Requirements: 4.2, 6.3, 6.4, 6.7, 6.10_

- [x] 10. Checkpoint: the backend passes verify
  - Run `npm run verify` and record the summary, the suite counts and the coverage line here
  - Check `git diff --stat main -- backend/src/domain backend/src/application/ports backend/src/adapters/dynamodb backend/test/fakes` is empty; `git diff main -- backend/src/application` changes only `NotifyUser.ts`'s doc comment; `git diff --stat main -- backend/test/fixtures/better` is empty until task 2.1 adds the fixture (moved after task 14) (R15.2, R15.5, R15.9, R15.11)
  - Check `git diff --stat main -- legacy/ har/ docs/reference/ SPEC.md ARCHITECTURE.md` is empty (R15.1), and the `package.json` and lockfile changes are only 3.2's (R15.12)
  - Check the snapshot diff (`git diff --patience`) holds only `S3Key` lines and 7.5's additions, and the Stateful entries are unchanged
  - List every changed S01–S05 and S07 test file with its change, and confirm each is in the design table or mechanical
  - Ensure all tests pass, ask the user if questions arise.
  - Recorded, verify (Docker 24.0.2 running): `npm run verify` exit 0, `All 8 steps passed.`: typecheck 6.6 s,
    lint 13.1 s, layer-rules 1.0 s (116 modules, 416 dependencies, no violations), unit 9.3 s, integration 8.7 s,
    infrastructure-tests 31.1 s, synth 7.4 s, audit 3.0 s (`--audit-level=high`: 18 moderate, none high or critical).
    Unit: 139 suites, 2,234 tests passed. Integration: 9 suites, 126 tests passed (including `notificationPath.test.ts`).
    Infrastructure: 12 suites, 1,245 tests passed, 5 snapshots passed. Coverage: `All files | 100 | 99.55 | 100 | 100`
    (statements, branches, functions, lines); the only uncovered branch is `CheckCourtAvailability.ts` line 169, a file
    unchanged from `main`
  - Recorded, must-not-change paths (each checked with `git diff --stat main` and `git status --short`): `backend/src/domain`,
    `backend/src/application/ports`, `backend/src/adapters/dynamodb`, `backend/test/fakes`, `backend/test/fixtures/better`,
    `legacy/`, `har/`, `docs/reference/`, `SPEC.md` and `ARCHITECTURE.md` show no change and no untracked file.
    `backend/src/application` changes only `NotifyUser.ts`, 2 insertions and 1 deletion, all in the Q9 comment (D34).
    `backend/package.json` adds only `"@aws-sdk/client-sesv2": "3.1197.0"`; `package-lock.json` adds the 21 lines
    3.2 recorded, and nothing else. No file under `backend/src` or `infrastructure/lib` changed outside the design's
    "Existing files that change" table, and nothing is staged
  - Recorded, snapshots: `git diff --patience main -- infrastructure/test/__snapshots__/` is 266 insertions and 14
    deletions, all inside `TennisDev-App` and `TennisProd-App`; `TennisAccount`, `TennisDev-Stateful` and
    `TennisProd-Stateful` have no hunk. All 14 deleted lines are `S3Key` (7 per App entry: 3.2's six and the stream
    handler's). The additions are 7.5's only: the four `NotificationEngineUserNotification{Queue,Dlq}{,Policy}`
    resources, the stream handler's two variables, its `dynamodb:Query` and `sqs:SendMessage` statements and
    `MaximumBatchingWindowInSeconds: 30`. The Prod App changes are the same as Dev's, line for line, apart from the
    stack name
  - Recorded, changed S01–S05 and S07 test files (each matches a design-table row or is mechanical):
    - `BetterApiClient.test.ts`: row 1, the `a missing status` row removed from the R5.5 table; a new S06 block
    - `BetterProvider.test.ts`: a new S06 block only
    - `BetterProvider.property.test.ts`: mechanical (1.4). The Property 6 arbitraries and helpers moved verbatim into
      the new `betterArbitraries.ts` and are imported back; the property's case is unchanged
    - `createStreamHandler.test.ts`: row 2, the INSERT case's final check is now exactly `slot opened` then
      `subscribers queued`. Mechanical: `handlerWith` passes a real `FindSubscribersForOpenedSlots` on empty fakes,
      plus imports. A new S06 block
    - `entrypoint-layout.test.ts`: row 3, `ENTRIES` gains `engine/notifier.ts` and the stream handler's
      `composition/findSubscribers`; the engine case says five and checks 10 files. Mechanical: the
      `USER_NOTIFICATION_PORT` constant and the `builder` doc comment. A new S06 R13.1 block
    - `env.test.ts`, `clients.test.ts`: new S06 blocks only (plus one module import in `clients.test.ts`)
    - `scripts/test/workspace.test.ts`: the `BACKEND_RUNTIME_DEPENDENCIES` row, which gains `@aws-sdk/client-sesv2`
    - `NotificationEngine.test.ts`, stream-handler parts of the rows: `FUNCTIONS`' StreamHandler → `StreamHandlerEnv`;
      `QUEUE_IDS` +2 and `creates exactly seven queues`; the environment case (renamed); the R12.5 mapping with the
      window; the StreamHandler statements case (renamed); the S05/S07 block's queue count → 7 (renamed); the
      `no S05 resource …` case leaves out the StreamHandler function and policy (renamed). Mechanical: the
      `expectObjectEquals` helper and the header comment. New S06 blocks. The function, mapping and role counts are
      unchanged until 12.1
    - `app.test.ts`: the `RESOURCE_TYPES.app` row's queue part (+2 queues, +2 queue policies) and a comment
    - `bundles.test.ts`: the variables row (the StreamHandler gains the two names); the R14.2 block replaced by the S06
      R13.4 block (D28). Mechanical: a fixture-path constant and the header comment. `ENGINE_FUNCTION_IDS` is
      unchanged until 12.1
    - `snapshot.test.ts.snap`: regenerated, as recorded above
  - _Requirements: 15.1, 15.2, 15.5, 15.9, 15.10, 15.11, 15.12_

- [x] 11. Add the stage settings, the ops topic and email sending
  - [x] 11.1 Write failing tests for the stage config, `SendingDomain`, `Monitoring` and `EmailSending`
    - **USER-RUN** first: `aws-vault exec tennis -- aws route53 list-hosted-zones-by-name --dns-name courtping.net --max-items 1 --query 'HostedZones[0].[Id,Name,Config.PrivateZone]' --output text --region eu-west-2`. The agent checks the name is `courtping.net.` and `PrivateZone` is `False`, strips `/hostedzone/`, and uses the ID in the tests below (R10.11). If you haven't supplied it, stop and ask
    - Recorded, USER-RUN (run by you 2026-12-28): output `/hostedzone/Z06216701Z8B7HOAH2L28	courtping.net.	False`.
      The name is `courtping.net.` (the queried zone, not a later one in the list) and `PrivateZone` is `False`, so it
      is the public zone the registration created. With `/hostedzone/` stripped the ID is `Z06216701Z8B7HOAH2L28`,
      which matches `^Z[A-Z0-9]+$`; the tests pin it
    - Recorded, question (answered 2026-12-28, design D40): the design sketch value-imported `HOSTED_ZONE` into
      `SendingDomain.ts`, which fails the existing S01 case `R7.3 … no other file under bin/ or lib/ has a value
      import of config.ts` (not in the design table). Answer: option A, a fourth `StageConfig` field `hostedZone`,
      set to `HOSTED_ZONE` in both stages; `SendingDomain` reads `props.config.hostedZone`. The design, R10.11 and the
      glossary were updated. So the `StageConfig` literals below gain four fields, not three
    - Recorded, run (before 11.2): `npm test -w infrastructure`: 15 suites (5 failed), 1,272 passed, 29 failed, 5
      snapshots passed. Failing: `SendingDomain.test.ts`, `Monitoring.test.ts` and
      `EmailSending.test.ts` don't load (`Cannot find module '../lib/constructs/…'`); `config.test.ts` 15 cases
      (every S06 case that reads `HOSTED_ZONE` or a stage field); `app.test.ts` 16 cases, all new or in the design
      rows: `… contains exactly the expected resource types` for the four Stateful and four App stacks over both stage
      sets, `S06 R10.1 … SES identity is its own stage's sesIdentity` (4) and `S06 R10.11 … writes every record into
      its own stage's hosted zone` (4). The S06 cases that pass test the rule helpers on fixed examples
      (`isAddressInDomain`, `isSubdomainOf`, `identitiesDiffer`, `isAcceptableOpsEmail`) and the scan's file list.
      Every other suite passes, the mechanical files included. `npx tsc -p infrastructure`: every error is a missing
      `StageConfig` field, `HOSTED_ZONE` or one of the three construct modules (`npm run build` fails on the same
      errors). `npx eslint infrastructure/test` is clean
    - Recorded, logical IDs: `SendingDomain.test.ts` holds clearly marked placeholders (`CAPTURED_IN_11_2`) for 11.2
      to fill in. A throwaway synthesis outside the repository of the design's sketch with the same construct paths gave
      `SendingDomainIdentity93CB5B91`, `SendingDomainIdentityDkimDnsToken14BCC0232`, `…DkimDnsToken2CA317E9E`,
      `…DkimDnsToken3D2131C9F`, `SendingDomainIdentityMailFromMxRecord934E15A3`,
      `SendingDomainIdentityMailFromTxtRecord234B7E7B` and `SendingDomainDmarc44EBED00`; 11.2 checks its first
      synthesis against these. The same synthesis showed CloudFormation's spellings `DkimDNSTokenName1`–`3` and
      `SnsDestination.TopicARN`, which the tests use
    - `infrastructure/test/config.test.ts`, new `S06` block per the design: `HOSTED_ZONE` is `courtping.net` with your zone ID (R10.11); dev's `sesIdentity` `mail.dev.courtping.net` and `senderAddress` `alerts@mail.dev.courtping.net`, prod's `mail.courtping.net` and `alerts@mail.courtping.net`, and prod's `opsEmail` `null` (R10.5; dev's isn't pinned, because 15.2 sets it); `senderAddress` in the `sesIdentity` domain, each `sesIdentity` a subdomain of the zone, the two identities different, each with a failing example (R10.10); the `opsEmail` validator against the design's rejected values, and every non-null stage value passes it (R10.9); no file under `infrastructure/lib/` other than `config.ts`, and none under `backend/src/`, contains any stage's `sesIdentity`, the zone name or `winseyjro.uk` (R10.8, R15.3)
    - New `infrastructure/test/SendingDomain.test.ts`, `infrastructure/test/Monitoring.test.ts` and `infrastructure/test/EmailSending.test.ts`, per the design's infrastructure tests (R10.1–R10.4, R10.6, R10.7, R10.11–R10.13)
    - `infrastructure/test/app.test.ts` (design table row, Stateful): `RESOURCE_TYPES.stateful` gains one `AWS::SES::EmailIdentity` and six `AWS::Route53::RecordSet`; new `S06` case: each Stateful stack's identity is its own stage's `sesIdentity`
    - `infrastructure/test/app.test.ts` (design table row): the App list gains `AWS::SNS::Topic`, `AWS::SNS::TopicPolicy`, `AWS::SES::ConfigurationSet`, `AWS::SES::ConfigurationSetEventDestination`, and one `AWS::SNS::Subscription` exactly when the case's stage has `opsEmail` set; `VARIANT_STAGES` gains the four fields (D40; prod zone `prod-variant.test`, `mail.prod-variant.test`, `notify@mail.prod-variant.test`, an `opsEmail`; dev zone `dev-variant.test`, `mail.dev-variant.test`, `notify@mail.dev-variant.test`, `null`), so each variant identity is a subdomain of its own stage's zone and every record name is well defined
    - Mechanical (R15.10): the four fields (D40) in the `StageConfig` literals of `NotificationEngine.test.ts`, `bundles.test.ts`, `DataTables.test.ts`, `PreferencesApi.test.ts` and `UserAuth.test.ts`
    - Run the five files and `npx tsc -p infrastructure`: only the new and changed cases fail (type errors in the literals count as failing until 11.2)
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12, 10.13, 15.3, 15.7_
  - [x] 11.2 Implement the config fields, `SendingDomain`, `Monitoring`, `EmailSending` and their places in the stacks
    - `config.ts` (`HOSTED_ZONE` and the four fields, D5, D6, D38, D40), `constructs/SendingDomain.ts` per the design (D36, D37, D39) and `StatefulStack` creating it after `UserAuth` (construct ID `SendingDomain`); `constructs/Monitoring.ts`, `constructs/EmailSending.ts` per the design (D22); `AppStack` creates `Monitoring` and `EmailSending` (construct IDs fixed) before `NotificationEngine` (D23), without passing `email` on yet (12.2 does)
    - Fill the captured `SendingDomain` logical IDs into `SendingDomain.test.ts` if the test left placeholders for them, and record them here
    - If `prefer-grants-property` warns on `grantSend`, follow its suggestion only if the synthesised statement stays exactly R10.4's, and record what was done
    - If synthesis reports a cdk-nag finding the design doesn't list (D26), stop and ask
    - Regenerate the snapshots: App entries gain only the topic, its policy, the configuration set and its event destination (no subscription: `opsEmail` is `null`); Stateful entries gain only the identity and its six record sets, each with the stage's removal policy, and the tables, user pool and outputs are unchanged; `TennisAccount` unchanged; record the diff summary and logical IDs
    - No test edited, apart from the logical IDs above. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
    - Recorded, logical IDs: the first synthesis gave exactly 11.1's predicted IDs, the same in the bare test stack and
      both Stateful stacks: `SendingDomainIdentity93CB5B91`, `SendingDomainIdentityDkimDnsToken14BCC0232`,
      `SendingDomainIdentityDkimDnsToken2CA317E9E`, `SendingDomainIdentityDkimDnsToken3D2131C9F`,
      `SendingDomainIdentityMailFromMxRecord934E15A3`, `SendingDomainIdentityMailFromTxtRecord234B7E7B`,
      `SendingDomainDmarc44EBED00`. They replace the `CAPTURED_IN_11_2` placeholders in `SendingDomain.test.ts` (the
      placeholder constant and its comment are gone; the comment now says the IDs were captured here). App:
      `MonitoringOpsTopicA6651D61`, `MonitoringOpsTopicPolicyAC24F3E7`, `EmailSendingConfigurationSetE11EEBF4`,
      `EmailSendingConfigurationSetReputationA3D79BCE`
    - Recorded, removal policy: `RemovalPolicies.of(this).apply(...)` reaches all seven resources, including the six
      `CfnRecordSet`s that `EmailIdentity` creates as L1 children; `TennisProd-Stateful` has `DeletionPolicy` and
      `UpdateReplacePolicy` `Retain` on each, `TennisDev-Stateful` `Delete` on each. Nothing needed handling by hand
    - Recorded, `prefer-grants-property`: no warning on `grantSend` (`npx eslint --max-warnings 0` on
      `EmailSending.ts` passes; the rule is active at level 1), so `grantSend` is the design's `Grant.addToPrincipal`.
      `EmailSending.test.ts`' R10.4 case checks the synthesised statement on a test role: exactly `ses:SendEmail` on
      the identity ARN and the configuration-set ARN, `StringEquals` `ses:FromAddress`. No App role gains a grant yet
      (12.2 calls `grantSend`), so no App IAM statement changed
    - Recorded, snapshots: `git diff --patience main -- infrastructure/test/__snapshots__/` is now 700 insertions and
      14 deletions (7.5's 266 and 14, plus 434 insertions). `TennisAccount` has no hunk. Each Stateful entry gains one
      128-line hunk, the seven `SendingDomain*` resources above with the stage's policies (prod `Retain`, dev
      `Delete`), every record's `HostedZoneId` `Z06216701Z8B7HOAH2L28` and names ending in the stage's `sesIdentity`
      (`bounce.<id>.` twice, `_dmarc.<id>.`, three `Fn::GetAtt` DKIM names); the tables, the user pool, the client,
      the 12 outputs and the parameters are unchanged. Each App entry gains one 89-line hunk, the four App resources
      above (`AWS::SNS::Topic`, `AWS::SNS::TopicPolicy` with the TLS-only deny and CDK's `ses.amazonaws.com` publish
      statement limited by `AWS:SourceAccount` and `AWS:SourceArn`, `AWS::SES::ConfigurationSet` with no
      properties, `AWS::SES::ConfigurationSetEventDestination` with `bounce` and `complaint` to the topic); no
      `AWS::SNS::Subscription`. The Dev and Prod App hunks are identical line for line; the Dev and Prod Stateful
      hunks differ only in the identity name and the policies. Every other hunk and all 14 deleted lines are 3.2's
      and 7.5's, unchanged
    - Recorded, checks: `npm run build`, `npx tsc -p infrastructure` and `npm run lint` exit 0. `npm test -w
      infrastructure` before regenerating: 1,357 passed, 4 failed (the Stateful and App snapshots of both stages; 11.1's
      29 cases and the three new suites pass); after: 15 suites, 1,361 passed, 5 snapshots passed. `npm run synth --
      --quiet` with no AWS credential variables set: all five stacks synthesise, no cdk-nag or RequireRetention
      message, no lookup. `npm run test:unit`: 139 suites, 2,234 passed
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12, 10.13, 13.5, 15.3, 15.7, 15.8_

- [x] 12. Add the Notifier to the engine
  - [x] 12.1 Write failing tests for the Notifier, its mapping and its permissions
    - `NotificationEngine.test.ts` (design table rows, notifier parts): `FUNCTIONS` gains `Notifier` (`engine/notifier`, 30 s, `NotifierEnv`); `creates exactly four functions` → five; `creates exactly three mappings…` → four; the `S05 R10.5 / S07 R12 …` block's function, mapping and role counts → 5, 4 and 6, and its name says what S06 adds. Mechanical: every `new NotificationEngine(…)` gains `notificationHistory` and `email` (a `Monitoring` and an `EmailSending` built in the test stack)
    - New `S06` blocks: the Notifier with exactly its five variables (R11.1); its mapping (R11.4); visibility ≥ 6 × the Notifier timeout and retention > `maxReceiveCount` × visibility, read from the template (R11.5, R11.6); the Notifier role's exact statements, no CourtSubscription resource, no write on UserPreferences or CourtAvailability, no wildcard and no `index/` (R12.2–R12.4); the Notifier's IAM4 and IAM5 acknowledgements reach the R13.2 list through `FUNCTIONS`, with no other edit (D26); every S05 and S07 logical ID unchanged (R11.9)
    - `app.test.ts`: the App list gains 1 function, 1 log group, 1 role, 1 policy and 1 mapping
    - `bundles.test.ts` (design table): `ENGINE_FUNCTION_IDS` gains `Notifier`; new `S06` case: the notifier bundle, invoked with a copy of `sqs-user-notification.json` whose body is `{}`, logs `notification failed` and rejects with `FullBatchFailureError` (D28). Mechanical: the stack builds `Monitoring` and `EmailSending` and passes the two new engine props
    - Run the three files and `npx tsc -p infrastructure`: only the new and changed cases fail
    - _Requirements: 11.1, 11.4, 11.5, 11.6, 11.9, 12.2, 12.3, 12.4, 13.3_
  - [x] 12.2 Implement the Notifier in `NotificationEngine` and pass the new props from `AppStack`
    - Per the design's "`NotificationEngine` additions" (D24, D25); `AppStack` passes `notificationHistory` and `email`
    - Check the synthesised Notifier role against the design's IAM table, including the SES statement's two resources and its `ses:FromAddress` condition; anything extra is a stop
    - If a bundle needs the `createRequire` banner, stop and ask (INFRASTRUCTURE.md §12 item 2)
    - Regenerate the snapshots: App entries gain only the Notifier's function, role, policy, log group and mapping; record the diff summary, the new logical IDs (needed by 13.1) and the App resource counts
    - No test edited, apart from filling captured counts into 12.1's lists if they differ from the design and the difference is explained here. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
    - Recorded, code: `NotificationEngine.ts` gains the props `notificationHistory` and `email: SesSending` and, after
      the stream handler's S06 wiring, the `Notifier` block exactly as the design sketches it (30 s, the five
      variables, `GetItem` on UserPreferences, `Query` on CourtAvailability, `Query` and `PutItem` on
      NotificationHistory, `email.grantSend`, the `SqsEventSource` with batch 10, partial failures, `maxConcurrency`
      2, no window). `AppStack.ts` keeps the `EmailSending` instance and passes `notificationHistory` and `email`.
      Neither bundle needed the `createRequire` banner: the Notifier bundle loads and runs in `bundles.test.ts`
    - Recorded, test edit (orchestrator decision): `buildBundles` in `bundles.test.ts` is back to `main`'s guard: the
      `FUNCTION_IDS.map(…)` with `throw new Error(\`${parent.node.id} has no TennisFunction ${id}\`)` and the plain
      return, and the blank line before it, so a missing function throws again. 12.1's skip (`flatMap`, `return []`,
      its comment) is gone. The function differs from `main` only by 12.1's mechanical lines (the `Monitoring` and
      `EmailSending` setup and the engine's two new props), which the file needs to compile. Nothing else 12.1 wrote
      changed, and no count in 12.1's lists needed filling in
    - Recorded, IAM: the synthesised `NotificationEngineNotifierFunctionServiceRoleDefaultPolicyBB8BF9F6` holds
      exactly the design table's six statements: X-Ray write on `*`; `dynamodb:GetItem` on the UserPreferences ARN;
      `dynamodb:Query` on the CourtAvailability ARN; `dynamodb:PutItem` and `dynamodb:Query` on the NotificationHistory
      ARN (each ARN the Stateful output, no `index/`); `ses:SendEmail` on
      `arn:aws:ses:eu-west-2:711801599713:identity/<sesIdentity>` and `arn:aws:ses:eu-west-2:711801599713:configuration-set/`
      + `Ref` of `EmailSendingConfigurationSetE11EEBF4`, with `StringEquals` `ses:FromAddress` = the stage's sender;
      the 5 `SqsEventSource` consume actions on `UserNotificationQueue`. Nothing extra. 12.1's R12.2 expectation
      matched the synthesis as written (identity ARN form and statement layout), so it passed unchanged. The role has
      only `AWSLambdaBasicExecutionRole`, as every `TennisFunction`
    - Recorded, logical IDs (for 13.1), the same in both App stacks except the mapping's stack-name hash:
      `NotificationEngineNotifierFunction9221AF80`, `NotificationEngineNotifierFunctionServiceRoleCFD93D7A`,
      `NotificationEngineNotifierFunctionServiceRoleDefaultPolicyBB8BF9F6`, `NotificationEngineNotifierLogsFEC42BA7`,
      and the mapping `NotificationEngineNotifierFunctionSqsEventSourceTennisDevAppNotificationEngineUserNotificationQueue09C67272C6269F54`
      (dev) / `…SqsEventSourceTennisProdAppNotificationEngineUserNotificationQueueBED4F5707DE2E225` (prod).
      `UserNotificationDlq` is 7.5's `NotificationEngineUserNotificationDlqB120EB76`
    - Recorded, snapshots: `git diff --patience main -- infrastructure/test/__snapshots__/` is now 1,154 insertions
      and 14 deletions (11.2's 700 and 14, plus 454 insertions). `TennisAccount` has no hunk; each Stateful entry has
      only 11.2's 128-line `SendingDomain` hunk. Each App entry gains one 227-line hunk, the five resources above
      (function with the five variables, `Timeout` 30, `MemorySize` 256, `S3Key`
      `8df93a1d5279ec036973803276d26b0ecba3fb968e17ce75f61493f168d665a9.zip`; role; default policy; mapping; log group
      with 30-day retention and `Delete`, as the other function log groups). The Dev and Prod hunks differ only in
      `SENDER_ADDRESS`, the `ses:FromAddress` value, the identity ARN and the mapping's logical ID. Every other hunk and
      all 14 deleted lines are 3.2's, 7.5's and 11.2's, unchanged; no existing resource changed
    - Recorded, App resource counts (each App stack, 73 resources including `AWS::CDK::Metadata`): 9
      `AWS::IAM::Policy`, 9 `AWS::IAM::Role`, 8 `AWS::Lambda::Function`, 9 `AWS::Logs::LogGroup`, 4
      `AWS::Lambda::EventSourceMapping`, 7 `AWS::SQS::Queue`, 7 `AWS::SQS::QueuePolicy`, 3 `AWS::Lambda::Permission`,
      1 `AWS::Lambda::EventInvokeConfig`, 2 `AWS::Scheduler::Schedule`, 1 each of `AWS::ApiGatewayV2::Api`,
      `::Authorizer`, `::Stage`, 3 each of `::Integration` and `::Route`, 1 each of `AWS::SNS::Topic`,
      `AWS::SNS::TopicPolicy`, `AWS::SES::ConfigurationSet`, `AWS::SES::ConfigurationSetEventDestination`, and
      `AWS::CDK::Metadata`. These match 12.1's `RESOURCE_TYPES.app` list (the case passes)
    - Recorded, checks: `npm run build`, `npx tsc -p infrastructure` and `npm run lint` exit 0. `npm test -w
      infrastructure` before regenerating: 15 suites, 1,414 passed, 2 failed (the two App snapshots; all of 12.1's
      cases and the 2 tsc errors resolved); after: 15 suites, 1,416 passed, 5 snapshots passed. `npm run synth --
      --quiet` with no AWS credential variable set: all five stacks synthesise, no cdk-nag, RequireRetention or lookup
      message (the Notifier's IAM4 and IAM5 are acknowledged, D26). `npm run test:unit`: 139 suites, 2,234 passed
    - _Requirements: 6.12, 11.1, 11.4, 11.5, 11.6, 11.9, 12.2, 12.3, 12.4, 13.3, 13.5, 15.6, 15.8_

- [x] 13. Show the notifier in the dev trigger
  - [x] 13.1 Write failing tests for the dev trigger
    - `scripts/test/trigger-dev.test.ts` (design table row): `ROWS` gains the notifier log group and `UserNotificationDlq` with 12.2's logical IDs, and the drift test checks them against the `TennisDev-App` snapshot; `R19.8 resolves the seven Dev_Resources…` → nine; the pattern, queue-read and command-sequence cases as the row says. Mechanical: `QUEUE_NAMES`, `CLEAR_DEPTHS`, `STREAM_PATTERN`, the scripted AWS fake, and Property 12's observations with the new counts and depth at zero
    - New `S06` block per the design's dev-trigger tests (R16.1–R16.3)
    - Run the file: only the new and changed cases fail
    - _Requirements: 16.1, 16.2, 16.3_
  - [x] 13.2 Implement the dev-trigger changes
    - `scripts/trigger-dev.ts` per the design's "Dev trigger" (D29)
    - No test edited. Run `npm run build`, `npm run lint`, the file
    - _Requirements: 16.1, 16.2, 16.3_

- [x] 14. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and `npm run synth -- --quiet` with no AWS credentials; record that all five stacks synthesise with no cdk-nag or RequireRetention finding and that the acknowledgements are `main`'s plus the Notifier's IAM4 and IAM5 in each stage (D26)
  - Repeat task 10's scope checks; check `git diff --stat main -- infrastructure/lib/constructs/DataTables.ts infrastructure/lib/constructs/TennisFunction.ts infrastructure/lib/constructs/UserAuth.ts infrastructure/lib/constructs/PreferencesApi.ts infrastructure/lib/aspects infrastructure/cdk.json infrastructure/bin` is empty (R15.6, R15.7), and `git diff main -- infrastructure/lib/stacks/StatefulStack.ts` adds only the `SendingDomain` import and construction
  - Check `git diff --patience main -- infrastructure/test/__snapshots__/`: `TennisAccount` identical to `main`; Stateful entries differ only by the `SendingDomain` resources; App entries differ only by the R15.8 items
  - List every changed S01–S05 and S07 test file with its change, and confirm each is in the design table or mechanical
  - Ensure all tests pass, ask the user if questions arise.
  - Recorded, verify (Docker 24.0.2 running; `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
    `AWS_SESSION_TOKEN` and `AWS_VAULT` unset, `AWS_SHARED_CREDENTIALS_FILE` and `AWS_CONFIG_FILE` set to
    `/dev/null`): `npm run verify` exit 0, `All 8 steps passed.`: typecheck 7.1 s, lint 9.2 s, layer-rules 0.9 s (116
    modules, 416 dependencies, no violations), unit 8.7 s, integration 9.5 s, infrastructure-tests 45.1 s, synth
    8.0 s, audit 1.3 s (`--audit-level=high`: 18 moderate, none high or critical). Unit: 139 suites, 2,250 tests
    passed (12.2's 2,234 plus 13.1's trigger-dev cases). Integration: 9 suites, 126 passed (`notificationPath.test.ts`
    included). Infrastructure: 15 suites, 1,416 passed, 5 snapshots passed. Coverage:
    `All files | 100 | 99.55 | 100 | 100`; the only uncovered branch is still `CheckCourtAvailability.ts` line 169,
    unchanged from `main`
  - Recorded, synth: `npm run synth -- --quiet` with the same environment exit 0; all five stacks synthesise
    (`TennisProd-Stateful`, `TennisProd-App`, `TennisDev-Stateful`, `TennisDev-App`, `TennisAccount`), no cdk-nag,
    RequireRetention or lookup message, and `cdk.out/validation-report.json` has no plugin report. Acknowledgements
    (`aws:cdk:acknowledged-rules` in each `*.metadata.json`): `TennisAccount` 0; each Stateful stack 5 (DDB3 on
    CourtAvailability, CourtSubscription and NotificationHistory; COG2 and COG8 on the user pool); each App stack 20:
    IAM4 and IAM5 for the 8 `TennisFunction`s (16), SQS3 on `ScheduleDlq`, `StreamHandlerFailures` and `SyncFailures`,
    and IAM5 on `SchedulerRole/DefaultPolicy`. Against `main` the only new ones are
    `NotificationEngine/Notifier/Function/ServiceRole` IAM4 and `…/ServiceRole/DefaultPolicy` IAM5 in each App stack
    (D26): `git diff main -- infrastructure/lib` adds or removes no `acknowledge`/`Validations` line,
    `TennisFunction.ts`, `DataTables.ts`, `UserAuth.ts` and `app.ts` are unchanged, and `SendingDomain.ts`,
    `Monitoring.ts` and `EmailSending.ts` acknowledge nothing. So each App stack has `main`'s 18 plus the Notifier's 2
  - Recorded, must-not-change paths (each with `git diff --stat main` and `git status --short --untracked-files=all`):
    `backend/src/domain`, `backend/src/application/ports`, `backend/src/adapters/dynamodb`, `backend/test/fakes`,
    `backend/test/fixtures/better` (empty as expected: 2.1 runs after this task), `legacy/`, `har/`, `docs/reference/`,
    `SPEC.md`, `ARCHITECTURE.md`, and `infrastructure/lib/constructs/{DataTables,TennisFunction,UserAuth,PreferencesApi}.ts`,
    `infrastructure/lib/aspects`, `infrastructure/cdk.json`, `infrastructure/bin` show no change and no untracked file
    (R15.1, R15.2, R15.5, R15.6, R15.7, R15.9, R15.11). `backend/src/application` changes only `NotifyUser.ts`'s Q9
    comment (2 insertions, 1 deletion, D34). `StatefulStack.ts` adds only the `SendingDomain` import and
    `new SendingDomain(this, "SendingDomain", { config })` after `UserAuth`, with a blank line and a two-line comment
    on why the construct ID is fixed. `backend/package.json` adds only `"@aws-sdk/client-sesv2": "3.1197.0"`;
    `package-lock.json` adds 3.2's 21 lines and nothing else (R15.12). Every modified file under `backend/src`,
    `infrastructure/lib` and `scripts/` is in the design's "Existing files that change" table; every other source
    change is a new file the design names. No branch commit ahead of `main`; nothing staged
  - Recorded, snapshots (`git diff --patience main -- infrastructure/test/__snapshots__/`: 1,154 insertions, 14
    deletions; also compared resource by resource after parsing both versions): `TennisAccount` identical to `main`
    (no hunk, 1 resource). Each Stateful stack: 7 → 14 resources, 0 removed, 0 changed; the 7 added are the
    `SendingDomain*` resources (1 `AWS::SES::EmailIdentity`, 6 `AWS::Route53::RecordSet`), `Retain`/`Retain` in prod
    and `Delete`/`Delete` in dev; parameters, outputs and rules unchanged. Each App stack: 60 → 73 resources, 0
    removed; added are the Notifier's function, role, default policy, log group and mapping, `UserNotificationQueue`,
    `UserNotificationDlq` and their two policies, `MonitoringOpsTopic` and its policy, and `EmailSendingConfigurationSet`
    and its event destination (no `AWS::SNS::Subscription`: `opsEmail` is `null`); changed are only the 7 `S3Key`s
    (Orchestrator, Worker, StreamHandler, SubscriptionSync and the 3 API functions), the stream handler's two
    variables, its default policy's two new statements (`dynamodb:Query` on the CourtSubscription ARN output,
    `sqs:SendMessage` on `UserNotificationQueue`) and its mapping's `MaximumBatchingWindowInSeconds: 30`; parameters,
    outputs and rules unchanged. That is exactly R15.8's list (R15.7, R15.8)
  - Recorded, changed S01–S05 and S07 test files (each in the design table, mechanical, or a new S06 block only):
    - Backend files, unchanged since task 10's record: `BetterApiClient.test.ts` (row 1), `BetterProvider.test.ts`
      (S06 block only), `BetterProvider.property.test.ts` (mechanical, 1.4's move to `betterArbitraries.ts`),
      `createStreamHandler.test.ts` (row 2; mechanical `handlerWith` and imports), `entrypoint-layout.test.ts` (row 3;
      mechanical `USER_NOTIFICATION_PORT` and the `builder` comment; S06 R13.1 block), `env.test.ts` and
      `clients.test.ts` (S06 blocks only), `scripts/test/workspace.test.ts` (`BACKEND_RUNTIME_DEPENDENCIES` row)
    - `NotificationEngine.test.ts`: the rows for `FUNCTIONS` (Notifier added, StreamHandler → `StreamHandlerEnv`),
      `QUEUE_IDS`, the five/seven/four counts (renamed), the StreamHandler environment case (renamed), the R12.5
      mapping's window, the StreamHandler statements case (renamed), the S05/S07 block's counts 5, 7, 4, 6 (renamed to
      name S06's additions) and the `no S05 resource …` case leaving out the StreamHandler function and policy
      (renamed). Mechanical: `CONFIG`'s four fields, the test stack building `Monitoring` and `EmailSending`, the two
      engine props, imports, the header comment and helpers (`expectObjectEquals`, a resource formatter) used by the
      S06 blocks; the `S07_ENGINE_RESOURCES` and `S07_MAPPING_IDS` constants serve the new S06 R11.9 cases. The R13.2
      acknowledgement list gains the Notifier's two through `FUNCTIONS` only
    - `app.test.ts`: the `RESOURCE_TYPES.stateful` row (+1 identity, +6 record sets), the `RESOURCE_TYPES.app` row
      (+1 function, log group, role, policy and mapping, +2 queues and queue policies, the topic, its policy, the
      configuration set and its destination; the subscription per stage through `APP_OPS_SUBSCRIPTION` in
      `expectedStacks`), `VARIANT_STAGES`' four fields (D40), a comment, and the new S06 R10.1 and R10.11 cases (D40)
    - `bundles.test.ts`: the rows for `ENGINE_FUNCTION_IDS` (+`Notifier`), the StreamHandler's variables (+2) and the
      R14.2 block replaced by the S06 R13.4 block (D28); the new S06 R13.3 Notifier block. Mechanical: `CONFIG`'s
      fields, the fixture-path constants, the header comment, and `buildBundles` building `Monitoring` and
      `EmailSending` and passing the two props; its missing-function guard is `main`'s throw (12.2)
    - `DataTables.test.ts`, `PreferencesApi.test.ts`, `UserAuth.test.ts`: mechanical only, an `S06` constant with the
      four fields (D40) spread into each `StageConfig` literal; no case changed
    - `config.test.ts` (not in the table): one import line widened (`HOSTED_ZONE`, `node:fs`, `node:path`) and a
      header comment, then 11.1's new S06 block; no existing case changed, so mechanical
    - `scripts/test/trigger-dev.test.ts`: the rows for `R19.8 resolves the nine Dev_Resources…` (renamed), the R19.13
      pattern case (+ the notifier read, 3 → 4 reads) and the queue-read case (+ `UserNotificationDlq`, 3 → 4); the
      command-sequence case's code is unchanged and follows `LOG_AND_QUEUE_OPERATIONS`. Mechanical: `ROWS`,
      `EXPECTED_DEV_RESOURCES`, `QUEUE_NAMES`, `CLEAR_DEPTHS`, `STREAM_PATTERN`, `NOTIFIER_PATTERN`, log-line builders,
      the scripted fake (`asFiltered`, `handler(cmd)`, the notifier and DLQ entries), the baseline observations' S06
      fields, and Property 12's generated S06 counts with `notificationsFailed` and the DLQ depth at 0. The three
      cases 13.1 noted outside the table pass with no line of their own changed. New S06 R16 block
    - `snapshot.test.ts.snap`: regenerated, as recorded above
  - Recorded, observation: the Worker's bundle also changed through `config/env.ts` (3.2), besides the Better files;
    R15.6 names only the Better files, but the design's "Existing files that change" row for `env.ts` accepts the new
    `S3Key` for every bundle that imports it, and no Worker setting, mapping or statement changed
  - _Requirements: 13.5, 15.1, 15.2, 15.6, 15.7, 15.8, 15.9, 15.10, 15.12_

- [ ] 15. Dev deploy and evidence (USER-RUN)
  - [x] 15.1 Check SES in eu-west-2 before the first deploy
    - **USER-RUN** the design's evidence step 1 (`get-account`, `list-email-identities`, `get-email-identity` for the user's own address)
    - Agent records `ProductionAccessEnabled`, `SendQuota`, `SendingEnabled` and the user's address's verification status. **Stop and ask** if `mail.dev.courtping.net` or `alerts@mail.dev.courtping.net` already exists as an identity, or if the user's address isn't verified while the account is in the sandbox (R17.15)
    - Recorded, run by the user on 2026-12-28 at about 20:35 London, eu-west-2:
      - `get-account`: `ProductionAccessEnabled` `false` (sandbox); `SendQuota` `Max24HourSend` 200.0, `MaxSendRate` 1.0,
        `SentLast24Hours` 0.0; `SendingEnabled` `true`; `EnforcementStatus` `HEALTHY`; suppression reasons `BOUNCE` and
        `COMPLAINT`; `PricingAttributes.CurrentPlan` `ESSENTIALS`
      - `list-email-identities`: `winseyjro.uk` (`DOMAIN`, `SendingEnabled` `false`, `VerificationStatus` `FAILED`) and
        `winseyjro@googlemail.com` (`EMAIL_ADDRESS`, `SendingEnabled` `true`, `VerificationStatus` `SUCCESS`); no other
        identity
      - `get-email-identity` for the user's address wasn't run (the placeholder was pasted literally); the list output
        already shows the address verified and sending-enabled, which is what R17.1 and R17.15 need
      - Stop conditions: no `mail.dev.courtping.net` or `alerts@mail.dev.courtping.net` identity exists (pass); the
        user's address is verified while the account is in the sandbox (pass)
      - The user's sandbox recipient is `winseyjro@googlemail.com`; 15.8's test user uses it
      - `winseyjro.uk` is `FAILED` in eu-west-2, so the Q6 plan (sending from that domain) would have stopped here; Q11's
        `courtping.net` identity avoids it
    - _Requirements: 15.4, 17.1, 17.15_
  - [x] 15.2 Set the dev ops address (USER-INPUT)
    - First add the deploy guard to `infrastructure/test/config.test.ts`: `S06 R17.13 dev has an ops address before its deploy`, failing while dev's `opsEmail` is `null`; run it and see it fail (D30)
    - **Ask the user** for the dev ops address (and, for the record, whether prod will share it; prod's value stays `null` for S11). If the user gives none, stop: the dev deploy doesn't run (R17.14)
    - Set dev's `opsEmail` in `config.ts`; regenerate the snapshots (only `TennisDev-App` gains the `AWS::SNS::Subscription`); run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, `npm run verify`
    - Recorded, the guard (D30): new block `S06 R17.13 dev has an ops address before its deploy` at the end of the
      R10.9 section of `infrastructure/test/config.test.ts`, one case `dev's opsEmail is set and passes the R10.9
      validator` (a string, accepted by `isAcceptableOpsEmail`; not pinned to a value). Run with dev's `opsEmail`
      `null`: failed as expected (`Expected: "string"`, `Received: "object"`), 1 failed, 57 passed. After the change:
      58 passed. No existing case changed
    - Recorded, the address: the user gave `winseyjro@googlemail.com` for dev (the address 15.1 shows verified in SES).
      Whether prod will share it is undecided; S11 decides, and prod's `opsEmail` stays `null` (R10.5; the `prod's
      opsEmail is null until S11` case still passes). The address passes the R10.9 validator (the guard and `dev's
      opsEmail is null or passes the validator` both pass). The R10.8 scan is unaffected: the address is on
      `googlemail.com`, not `courtping.net`, and `config.ts` is outside the scan anyway. `config.ts` changes only dev's
      `opsEmail` and the comment above `stages` (`the user gave dev's in S06 task 15.2; prod's stays null for S11`)
    - Recorded, snapshots (`npm test -w infrastructure -- -u`: 1 snapshot updated, 4 passed). Against 14's snapshot
      (copied before regenerating) the only change is 10 added lines in `TennisDev-App`: resource
      `MonitoringOpsTopicwinseyjrogooglemailcomB7DE168F`, `AWS::SNS::Subscription`, `Protocol` `email`, `Endpoint`
      `winseyjro@googlemail.com`, `TopicArn` `{ Ref: MonitoringOpsTopicA6651D61 }` (the `AWS::SNS::Topic` in that
      stack). `TennisProd-App`, both Stateful entries and `TennisAccount` are byte-identical to 14's. Against `main`
      (`git diff --patience main -- infrastructure/test/__snapshots__/`): 1,164 insertions, 14 deletions (14 recorded
      1,154 and 14); `TennisAccount` identical to `main`; each Stateful entry still differs only by the 7 added
      `SendingDomain*` resources, none removed
    - Recorded, checks: `npm run build` exit 0; `npx tsc -p infrastructure` exit 0; `npm run lint` exit 0. `npm run
      verify` exit 0, `All 8 steps passed.`: typecheck 15.3 s, lint 15.0 s, layer-rules 1.1 s (116 modules, 416
      dependencies, no violations), unit 9.3 s, integration 12.9 s, infrastructure-tests 81.5 s, synth 12.1 s, audit
      2.4 s (`--audit-level=high`: 18 moderate, none high or critical). Unit: 139 suites, 2,250 passed. Integration: 9
      suites, 126 passed. Infrastructure: 15 suites, 1,417 passed (14's 1,416 plus the guard), 5 snapshots passed.
      Coverage `All files | 100 | 99.55 | 100 | 100`, as in 14
    - Recorded, cost: an SNS email subscription has no monthly charge at this volume, so no change toward the £5 limit
    - _Requirements: 10.5, 10.9, 17.13, 17.14_
  - [x] 15.3 Review the dev diff
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`
    - Agent checks it against the design's evidence step 3 (R17.2); stop and ask on anything else
    - Recorded, run by the user from `infrastructure/` on 2026-12-28 (local Node v26.13.1). It matches the design's
      evidence step 3:
      - `TennisDev-Stateful`: only `[+]`, exactly the 7 `SendingDomain` resources: `SendingDomainIdentity93CB5B91`
        (`AWS::SES::EmailIdentity`) and 6 `AWS::Route53::RecordSet` (`SendingDomainIdentityDkimDnsToken14BCC0232`,
        `…DkimDnsToken2CA317E9E`, `…DkimDnsToken3D2131C9F`, `…MailFromMxRecord934E15A3`, `…MailFromTxtRecord234B7E7B`,
        `SendingDomainDmarc44EBED00`). No modification, no removal, no replacement
      - `TennisDev-App` `[+]`, 14 resources: `MonitoringOpsTopicA6651D61`, `MonitoringOpsTopicPolicyAC24F3E7`,
        `MonitoringOpsTopicwinseyjrogooglemailcomB7DE168F` (the subscription), `EmailSendingConfigurationSetE11EEBF4`,
        `EmailSendingConfigurationSetReputationA3D79BCE`, `NotificationEngineUserNotificationDlqB120EB76` and its policy
        `…A61D6892`, `NotificationEngineUserNotificationQueueDD86FFBD` and its policy `…74A71661`,
        `NotificationEngineNotifierLogsFEC42BA7`, and the Notifier's role `…CFD93D7A`, policy `…BB8BF9F6`, function
        `…9221AF80` and its SQS event source mapping
      - `TennisDev-App` `[~]` only: `Code.S3Key` on 7 functions (Orchestrator, Worker, StreamHandler, SubscriptionSync,
        GetPreferences, PutPreferences, ListNotifications); StreamHandler's environment adds `COURT_SUBSCRIPTION_TABLE`
        and `USER_NOTIFICATION_QUEUE_URL`; StreamHandler's default policy adds `dynamodb:Query` on CourtSubscription's
        ARN output and `sqs:SendMessage` on UserNotificationQueue; the stream mapping adds
        `MaximumBatchingWindowInSeconds` 30. No `[-]` resource, nothing marked "requires replacement"
      - IAM statement changes, checked against R12 and R17.3, nothing extra: the ops topic's TLS deny and the SES
        publish allow (`ses.amazonaws.com`, `AWS:SourceAccount` 711801599713, `AWS:SourceArn` the configuration set);
        the Notifier's Lambda trust; the two queues' TLS-only denies; StreamHandler's `SendMessage` on
        UserNotificationQueue and `Query` on CourtSubscription; the Notifier's SQS consume (5 actions) on
        UserNotificationQueue, X-Ray on `*`, `ses:SendEmail` on the configuration set ARN and
        `identity/mail.dev.courtping.net` with `StringEquals` `ses:FromAddress` `alerts@mail.dev.courtping.net`, `Query`
        on CourtAvailability, `PutItem` and `Query` on NotificationHistory, `GetItem` on UserPreferences. Managed
        policy: `AWSLambdaBasicExecutionRole` on the Notifier's role
      - Verdict: no stop condition; proceed to 15.4
    - _Requirements: 17.2, 17.12_
  - [x] 15.4 Deploy both dev stacks
    - Agent runs `npm run build` and `npm run verify` immediately before (both must pass, including 15.2's guard) and records the summary
    - Recorded, pre-deploy checks, run from the repo root on 2026-12-28 at 21:04–21:05 GMT: `npm run build` exit 0.
      `npm run verify` exit 0, `All 8 steps passed.`: typecheck 6.0 s, lint 7.9 s, layer-rules 0.8 s (116 modules, 416
      dependencies, no violations), unit 8.3 s, integration 9.0 s, infrastructure-tests 30.2 s, synth 8.1 s, audit
      1.2 s (`--audit-level=high`: 18 moderate, none high or critical). Unit: 139 suites, 2,250 passed. Integration: 9
      suites, 126 passed. Infrastructure: 15 suites, 1,417 passed (including 15.2's guard), 5 snapshots passed.
      Coverage `All files | 100 | 99.55 | 100 | 100`, as in 15.2. Counts match 15.2's. Next: the user's deploy below
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`; the user pastes the IAM prompt before approving, and the agent checks it against R17.3 and the design's IAM table
    - **USER-RUN:** `describe-stacks` for both (`UPDATE_COMPLETE`) and `describe-stack-resources` for `TennisDev-App`; agent records the physical IDs the later steps need
    - Recorded, deploy: on 2026-12-28, just after 21:05 GMT, the user ran `aws-vault exec tennis -- npx cdk deploy
      TennisDev-Stateful TennisDev-App` from `infrastructure/` and approved the IAM prompt, which matched 15.3's
      reviewed diff. `describe-stacks`: `TennisDev-Stateful` `UPDATE_COMPLETE`, `TennisDev-App` `UPDATE_COMPLETE`.
      Physical IDs from `describe-stack-resources` (`TennisDev-App`):
      - Ops topic: `arn:aws:sns:eu-west-2:711801599713:TennisDev-App-MonitoringOpsTopicA6651D61-vxmMjUq3Oguu`
      - `CourtCheckDlq`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineCourtCheckDlqC4171974-qUwAMZDtfkP9`
      - `CourtCheckQueue`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineCourtCheckQueue2DD4A8C0-zVOI7KlXDZvs`
      - `ScheduleDlq`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineScheduleDlqA011E84D-13BFvZtftSbY`
      - `StreamHandlerFailures`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineStreamHandlerFailures9A0F4E99-tYqj6q9H31FA`
      - `SyncFailures`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineSyncFailuresF0DD6F3D-k4xIqjKzdi1h`
      - `UserNotificationDlq`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineUserNotificationDlqB120EB76-bjR1lSHUF87l`
      - `UserNotificationQueue`: `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineUserNotificationQueueDD86FFBD-7HmTyZgsrPkU`
      - Log groups: Notifier `TennisDev-App-NotificationEngineNotifierLogsFEC42BA7-IrgjrHeYU7e9`; StreamHandler
        `TennisDev-App-NotificationEngineStreamHandlerLogs406CD058-dw8YmjdbxYGw`; Worker
        `TennisDev-App-NotificationEngineWorkerLogs6E10BD93-2TXXxyHFBeo6`; Orchestrator
        `TennisDev-App-NotificationEngineOrchestratorLogs5A80596A-QbDf8kyiGXSa`; SubscriptionSync
        `TennisDev-App-NotificationEngineSubscriptionSyncLogsEFB4A0B1-dFGBmTPL6UbC`
    - _Requirements: 17.3, 17.12_
  - [x] 15.5 Confirm the ops subscription and the identity's verification
    - The user confirms the link in AWS's email; **USER-RUN** `list-subscriptions-by-topic`; agent checks the address is confirmed (R17.4)
    - **USER-RUN** the design's evidence step 4b (`get-email-identity` for `mail.dev.courtping.net`); agent checks `True SUCCESS SUCCESS` and records when it passed. `PENDING`: run it again later; 15.8 waits for it. **Stop and ask** on `FAILED` or if it hasn't passed 72 hours after 15.4 (R17.16)
    - Recorded, identity: right after 15.4's deploy on 2026-12-28, `get-email-identity` for `mail.dev.courtping.net`
      printed `True SUCCESS SUCCESS` (VerifiedForSendingStatus, DKIM, MAIL FROM), so R17.16 was met within minutes
      of the deploy. Still to come: the ops-subscription check (R17.4)
    - Recorded, subscription: on 2026-12-28 the user confirmed the link in AWS's email, then ran
      `list-subscriptions-by-topic` on `arn:aws:sns:eu-west-2:711801599713:TennisDev-App-MonitoringOpsTopicA6651D61-vxmMjUq3Oguu`,
      which printed `winseyjro@googlemail.com` with SubscriptionArn `…:aea4a6f4-fb43-4a29-b410-873e1a49cd36`
      (confirmed, not `PendingConfirmation`), so R17.4 is met. With the identity bullet above, 15.5 is complete
    - _Requirements: 17.4, 17.16_
  - [x] 15.6 Record and purge the court-check DLQ
    - **USER-RUN** the design's evidence step 6, after 15.4 only; agent records the count before the purge and the purge time (R17.5)
    - Recorded: after 15.4's deploy on 2026-12-28 (about 21:10 GMT), the user ran `get-queue-attributes
      ApproximateNumberOfMessages` on `CourtCheckDlq`
      (`https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineCourtCheckDlqC4171974-qUwAMZDtfkP9`),
      which printed **13**, the count design D11 predicted: 12 null-status messages from the 21:00–21:45 runs of
      27 Dec (3 courts × 4 runs) plus S05's `no-such-court` test message. The user then ran `purge-queue` on it,
      which returned no error. R17.5 is met; this is the record 16.1 (INFRASTRUCTURE.md §10) and 16.5 (S05 entry) need
    - _Requirements: 17.5_
  - [ ] 15.7 Check an evening of polling (separable)
    - **USER-RUN** the design's evidence step 7 after 22:45 London on a day after the deploy, plus the `CourtCheckDlq` count; agent checks every run has a `court checked` line per court and none failed (R17.6)
    - _Requirements: 17.6_
  - [x] 15.8 Receive one real email from a controlled reopening
    - **USER-RUN** the design's evidence step 8 (test user with the user's verified address, preferences on an open slot, the reopening, `npm run trigger:dev -- --wait 90`, the NotificationHistory query); agent checks the trigger output, the `user notified` line and the item (R17.7)
    - If the first send fails with `AccessDenied` naming the recipient's identity, stop and ask (design Risks)
    - Recorded, first attempt: the stop condition in the design's Risks was hit. On 2026-12-28 between 21:32 and 21:38
      GMT the Notifier logged 4 lines (messages `12264a16…` and `b799ed3f…`) of `EmailSendError
      AccessDeniedException: User 'arn:aws:sts::711801599713:assumed-role/TennisDev-App-NotificationEngineNotifierFunctionSer-…'
      is not authorized to perform 'ses:SendEmail' on resource 'arn:aws:ses:eu-west-2:711801599713:<address>'`; the
      redacted resource is `identity/winseyjro@googlemail.com`, the sandbox recipient's identity. Side note: the
      redaction also swallowed the `identity/` prefix, because its pattern allows `/` in the local part; harmless,
      the address stays hidden. The user approved a dev-only list of sandbox recipients (requirements Q12, R10.14;
      design D41).
      - Fix, test first: the failing tests were written and run first (`config.test.ts` S06 R10.14: 2 failed;
        `EmailSending.test.ts` dev-like R10.4: 1 failed; `NotificationEngine.test.ts` R12.2: 1 failed). Then
        `infrastructure/lib/config.ts` gained `sandboxRecipients: readonly string[]` (dev
        `["winseyjro@googlemail.com"]`, prod `[]`) and `EmailSending.grantSend` adds each recipient's
        `formatArn({ service: "ses", resource: "identity", resourceName })` to the one statement, same
        `ses:FromAddress` condition, no wildcard. The `EmailSending.test.ts` resource check stays sorted, because CDK
        reorders a statement's resources when it renders the policy (first run of the in-order check failed on order
        alone)
      - Tests changed: the design table's new `NotificationEngine.test.ts` R12.2 row; mechanical `sandboxRecipients`
        in every other `StageConfig` literal (`DataTables`, `PreferencesApi`, `UserAuth`, `bundles`, `Monitoring`,
        `EmailSending`, `app.test.ts` `VARIANT_STAGES` with prod variant `["sandbox@prod-variant.test"]` and dev
        variant `[]`). No other existing case changed
      - Snapshots (`npm test -w infrastructure -- -u`, read with `git diff --patience`): 1 updated, 4 passed; the
        only change is one added line in `TennisDev-App`'s Notifier default policy SES statement,
        `"arn:aws:ses:eu-west-2:711801599713:identity/winseyjro@googlemail.com"`, emitted as a literal string (the
        stack's account and region are known), not an `Fn::Join`. `TennisProd-App`, both Stateful entries and
        `TennisAccount` unchanged
      - Checks (2026-12-28, about 21:50 GMT): `npm run build`, `npx tsc -p infrastructure` and `npm run lint` exit 0.
        `npm run verify` exit 0, `All 8 steps passed.`: typecheck 5.5 s, lint 7.3 s, layer-rules 0.8 s (116 modules,
        416 dependencies, no violations), unit 5.8 s, integration 7.4 s, infrastructure-tests 33.5 s, synth 7.8 s
        (`cdk synth --strict --quiet`, no warning or new cdk-nag finding), audit 1.3 s (18 moderate, none high or
        critical). Unit: 139 suites, 2,250 passed. Integration: 9 suites, 126 passed. Infrastructure: 15 suites,
        1,419 passed (15.4's 1,417 plus the 2 R10.14 cases), 5 snapshots passed. Coverage
        `All files | 100 | 99.55 | 100 | 100`
      - Next: the user redeploys `TennisDev-App` (USER-RUN, after reviewing the IAM diff: one added resource on the
        Notifier's SES statement) and repeats evidence step 8
    - Recorded, success: the user redeployed `TennisDev-App` with the D41 grant (`UPDATE_COMPLETE`
      2026-12-28T21:53:53Z). Note: the user had disabled the dev schedules in the console for the test; re-enable
      them before 15.7, because a later deploy won't (CloudFormation only updates changed resources)
      - Test user: Cognito sub `b6e2d224-90e1-70c8-01c5-bcd580ef36b7`, email `winseyjro@googlemail.com`
        (SES-verified), confirmed with `admin-confirm-sign-up` and `email_verified` set by
        `admin-update-user-attributes`; preferences `tennis-court-outdoor`, day 6, 14–15
      - Controlled reopening of `tennis-court-outdoor#2027-01-02` 14:00, then `npm run trigger:dev -- --wait 90` at
        21:54:43Z: worker `slotsWritten 1` for `tennis-court-outdoor`, `slot opened 1`, `subscribers queued 1`, but
        `notification failed 1` at 21:55:15Z (`AccessDenied` again: the deploy had finished 50 s earlier and the IAM
        change hadn't propagated). SQS redelivered the message after the 180 s visibility timeout and it succeeded
      - Notifier `user notified` at 2026-12-28T21:58:15.806Z, slotCount 1, sesMessageId
        `010b01a2bea94b61-001cce34-1e70-43eb-ae71-4104c2b2d99e-000000`. NotificationHistory: exactly one item, sentAt
        `2026-12-28T21:58:15.793Z`, slotCount 1, deliveryStatus `sent`, the same sesMessageId. The user received one
        email listing the 14:00 slot
      - This also shows R11.5's retry path working for a real SES rejection. `UserNotificationDlq` holds 2 messages
        from before the fix (`12264a16…` and `b799ed3f…`), to be recorded and purged in 15.12
      - R17.7 met
    - _Requirements: 17.7_
  - [x] 15.9 See the repeat skipped
    - **USER-RUN** evidence step 9; agent checks `notification skipped` with `already-notified` and no second email (R17.8)
    - Recorded: the user repeated 15.8's controlled reopening of `tennis-court-outdoor#2027-01-02` 14:00 and ran
      `npm run trigger:dev -- --wait 90` at 2026-12-28T21:59:47Z
      - Worker: `tennis-court-outdoor` `slotsWritten 1`; `highbury-tennis` `slotsWritten 1` (a highbury slot the
        previous run had closed, reopened at Better; no subscriber)
      - Stream `slot opened 2`, `subscribers queued 2`; Notifier `user notified 0`, `notification skipped 1`,
        `notification failed 0`
      - Notifier log: `notification skipped` at 2026-12-28T22:00:15.806Z, reason `already-notified`, slotCount 1. No
        second email; NotificationHistory still holds the one item from 15.8
      - Trigger exit 1 only because `UserNotificationDlq` holds the 2 pre-fix messages (purged in 15.12)
      - R17.8 met
    - _Requirements: 17.8_
  - [x] 15.10 Send a bounce to the ops inbox
    - **USER-RUN** evidence step 10; agent checks the SNS email's `eventType` `Bounce` (R17.9)
    - Recorded: on 2026-12-28 at about 22:05 GMT the user ran `aws sesv2 send-email --from-email-address
      alerts@mail.dev.courtping.net --destination ToAddresses=bounce@simulator.amazonses.com …
      --configuration-set-name <EmailSendingConfigurationSetE11EEBF4's physical ID>`
      - SES returned MessageId `010b01a2bead52ed-d695fc6c-1e0e-4f9f-833b-bbb59468cda5-000000`
      - The SNS bounce notification arrived at the ops address `winseyjro@googlemail.com` (the user confirmed)
      - R17.9 met
    - _Requirements: 17.9_
  - [ ] 15.11 Send a bad message to the user-notification queue
    - **USER-RUN** evidence step 11; agent records the 5 `notification failed` lines and the DLQ count before the purge (R17.10)
    - _Requirements: 11.5, 17.10_
  - [ ] 15.12 Check the queues and the trigger, then clean up
    - **USER-RUN** evidence steps 12 and 13; agent checks the five failure queues are at 0 and the trigger exits 0 (R17.11)
    - _Requirements: 17.11_

- [x] 16. Update the docs and close out
  - [x] 16.1 Update INFRASTRUCTURE.md
    - Per D33, including the `courtping.net` name plan, `HOSTED_ZONE` and `SendingDomain` (§2, §4), the site names for S09 (§6.6), the hosted zone moved to running costs (§11), §12 item 14 settled with 15.1's and 15.5's results, the S06 costs and the open sign-up flag in §11, and the §10 S05 deferred-check bullet: no longer saying `CourtCheckDlq` holds one `no-such-court` message, and recording what 15.6 found and when it was purged (R18.2)
    - _Requirements: 18.1, 18.2_
  - [x] 16.2 Update SOFTWARE_ARCHITECTURE.md
    - §5.1 the two use cases as wired; §7 the notifier and stream-handler entrypoints and their log lines; §8 the SQS and SES adapters and the pacing decorator; the Better client's rule for `null` statuses
    - _Requirements: 18.3_
  - [x] 16.3 Update DATA_MODEL.md
    - AP-04 to AP-08 as built; §8 Q7 answered with set equality and the re-freed-slot gap (D2); the status line naming S06
    - _Requirements: 18.4_
  - [x] 16.4 Update README.md
    - The notification path in dev; how to see a dev email and its NotificationHistory item (with the `aws-vault exec tennis --` prefix, no real address or token); the trigger's new output and `--wait 90`
    - _Requirements: 18.5_
  - [x] 16.5 Mark S06 done in SPEC_IMPLEMENTATION_PLAN.md
    - Status and evidence (tasks 10, 14 and 15); scope changes, including the absorbed Better fix that S07 handed to an S05 bugfix spec, RI1 and RI2, and the "Existing tests that change" list; correct the S05 entry's note about one `no-such-court` message in `CourtCheckDlq` with 15.6's record; the Q11 project-domain change (Stateful `SendingDomain`); hand-offs to S08 (alarms on the ops topic and `UserNotificationDlq`), S09 (the websites on `courtping.net` and `dev.courtping.net`, ACM in us-east-1, `siteOrigins`) and S11 (prod's `opsEmail`, the dev-recipient guard before production access, empty `sandboxRecipients` after production access, the per-user email cap and permanent-rejection rule from the Cost flag, the prod identity's creation and verification at the first prod deploy, the optional apex hardening `v=spf1 -all` with DMARC `p=reject`) (R18.6)
    - _Requirements: 18.6_
  - [x] 16.6 Run the final verify
    - Run `npm run verify` and record the summary here, with the snapshot diff read with `--patience`
    - Recorded: on 2026-12-28, after the last close-out edit (design.md's `describeSesError` pattern now matches the
      built `/[^\s<>()",;:@]+@[^\s<>()"',;:@]+/g`), `npm run verify` from the repo root exited 0: "All 8 steps passed."
      - typecheck 7.2s, lint 9.5s, layer-rules 0.9s (no violations, 116 modules, 416 dependencies), unit 6.7s,
        integration 9.4s, infrastructure-tests 31.5s, synth 7.6s (`cdk synth --strict` of all five stacks), audit 1.9s
      - unit: 139 suites, 2,250 tests passed; coverage `All files | 100 | 99.55 | 100 | 100` (statements, branches,
        functions, lines)
      - integration: 9 suites, 126 tests passed
      - infrastructure-tests: 15 suites, 1,419 tests passed, 5 snapshots passed
      - audit: no high or critical; 18 moderate (the existing `minimatch` chain under jest's `test-exclude`, whose
        fix is a breaking jest upgrade)
      - Snapshot diff (`git diff --patience main -- infrastructure/test/__snapshots__/`, 1,165 insertions, 14
        deletions): TennisAccount identical to `main`. Both Stateful entries only add `SendingDomain`'s seven
        resources (identity, three DKIM tokens, MAIL FROM MX and TXT, DMARC). Both App entries differ only by the
        R15.8 items: the Notifier function, role, policy, log group and SQS mapping; `UserNotificationQueue` and
        `UserNotificationDlq` with their policies; `EmailSending`'s configuration set and its event destination;
        the ops topic and its policy; the stream handler's `COURT_SUBSCRIPTION_TABLE` and
        `USER_NOTIFICATION_QUEUE_URL`, its `dynamodb:Query` and `sqs:SendMessage` statements and
        `MaximumBatchingWindowInSeconds` 30; and the 14 `S3Key` lines. Dev's App alone adds the ops-topic email
        subscription and the sandbox-recipient identity in the Notifier's SES statement next to
        `identity/mail.dev.courtping.net`; prod's names only `identity/mail.courtping.net`
      - `git status --short`: 72 entries, nothing staged. Modified (37): backend/src 8, backend/test 7,
        backend/package.json, infrastructure/lib 4, infrastructure/test 8, docs/architecture 3,
        docs/development 1, scripts 3, README.md, package-lock.json. Untracked (35): backend/src 6,
        backend/test 15, infrastructure/lib 3, infrastructure/test 3, .kiro/specs 8 (this spec's folder,
        00-dev-workflow, and the other specs' `tasks.meta.json`)
      - R18.7 met
    - _Requirements: 18.7_

## Notes

- **Close-out decision (2026-12-28, user).** The user ended the dev evidence after 15.10 and asked to close out. Not
  run, by the user's decision: 15.7 (an evening of polling, R17.6), 15.11 (a bad message to the user-notification
  queue, R17.10), and 2.1's Better capture with 2.2 (R2.1–R2.5). The null-status fix stays covered by 1.2's
  hand-written-entry tests and Property 1, and the four trigger runs between 21:38 and 22:01 London on 28 Dec checked
  all three courts' 7 dates with no `court check failed`. 15.12's clean-up commands were given to the user; its result
  is recorded there when the user reports it. These items stay unchecked and are handed on in 16.5.
- No sub-task is optional. The property tests 1.4, 4.3, 5.3, 5.4, 7.3, 8.3 and 8.4 (design Properties 1–7) are
  required, as in S04, S05 and S07; every other test sub-task is the test-first step for the sub-task after it or
  keeps an existing test passing.
- Task 2 needs an evening between 21:05 and 21:55 London and your approval of the GETs. On 2026-12-28 it was moved
  after checkpoint 14, so the infrastructure tasks don't wait for the window; on 2026-12-28 the user also moved it
  after the dev evidence (task 15), dropping the evening-window requirement, so the deploy doesn't wait for it.
  Checkpoints 10 and 14 therefore expect no new file under `backend/test/fixtures/better`, and 2.2's run re-checks
  the Better folder once the fixture exists.
- Task 15 runs in sittings: 15.1–15.6 together, 15.7 on an evening, 15.8–15.12 in about 45 minutes. Each evidence
  sub-task records its own result.
- No test calls AWS or Better. DynamoDB Local runs only in the integration project (task 9).
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting
  snapshots, fixtures, golden files and `package-lock.json`.
- Cost (design Cost section): about $0.10–$0.75 a month at normal use. **Flag:** under open sign-up the worst case is
  about $45–$65 a month in the sandbox and about $150 after production access, over £5; the design asks you to accept
  it for S06 with S11 controls, or change it, at gate 2.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "3.1"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["1.4", "3.2"] },
    { "id": 3, "tasks": ["4.1", "5.1", "6.1"] },
    { "id": 4, "tasks": ["4.2", "5.2"] },
    { "id": 5, "tasks": ["4.3", "5.3", "5.4", "7.1"] },
    { "id": 6, "tasks": ["7.2"] },
    { "id": 7, "tasks": ["7.3", "7.4"] },
    { "id": 8, "tasks": ["7.5"] },
    { "id": 9, "tasks": ["8.1"] },
    { "id": 10, "tasks": ["8.2"] },
    { "id": 11, "tasks": ["8.3"] },
    { "id": 12, "tasks": ["8.4", "9.1"] },
    { "id": 13, "tasks": ["10"] },
    { "id": 14, "tasks": ["11.1"] },
    { "id": 15, "tasks": ["11.2"] },
    { "id": 16, "tasks": ["12.1"] },
    { "id": 17, "tasks": ["12.2"] },
    { "id": 18, "tasks": ["13.1"] },
    { "id": 19, "tasks": ["13.2"] },
    { "id": 20, "tasks": ["14"] },
    { "id": 21, "tasks": ["15.1"] },
    { "id": 22, "tasks": ["15.2"] },
    { "id": 23, "tasks": ["15.3"] },
    { "id": 24, "tasks": ["15.4"] },
    { "id": 25, "tasks": ["15.5", "15.6"] },
    { "id": 26, "tasks": ["15.8"] },
    { "id": 27, "tasks": ["15.9"] },
    { "id": 28, "tasks": ["15.10"] },
    { "id": 29, "tasks": ["16.1", "16.2", "16.3", "16.4", "16.5"] },
    { "id": 30, "tasks": ["16.6"] },
    { "id": 31, "tasks": ["15.7", "15.11", "15.12", "2.1", "2.2"] }
  ]
}
```
