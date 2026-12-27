# Implementation Plan: 03-domain-model

## Overview

S03 is built in TypeScript (strict), inside out, on S02's conventions. The domain comes first: the additions to S02's
bundled classes (task 1), then the new values and entities (tasks 2 to 5), then the domain import scan and the coverage
threshold in `verify` (task 6) and a checkpoint. The application layer follows: the new ports with their fakes and
contract suites (task 8), the use cases that need only those ports (task 9) and `EmailComposer` (task 10). Task 11 is
the last implementation task and the one non-additive change: it widens S02's `SlotRepository` port to its full
AP-01/AP-02/AP-03/AP-06 shape (D13), with the transitional `Pick` types that keep `DynamoSlotRepository` and
`CheckCourtAvailability` unchanged in behaviour, and then builds `NotifyUser`, the only use case that needs AP-06.
A checkpoint checks verify and scope, an optional user-run redeploy proves dev still works, and task 14 folds the
decisions into the docs.

Each implementation sub-task is preceded by a sub-task that writes the failing tests for it. Both are done by the
normal task agent, because S00's `test-author` agent is still deferred (D26). Tests are named by criterion and access
pattern, for example `describe("R3.3 hourEnd is exclusive", ...)` or `describe("R15.3 / AP-11 pages newest first",
...)`. Property tests use fast-check 5.0.1 with `import * as fc from "fast-check"`, 100 runs unless stated, and the tag
`Feature: 03-domain-model, Property N: <title>`; build expected values as plain literals, not `fc.record` output (S02
task 5.6). Steps marked **USER-RUN** need the `tennis` aws-vault profile: the user runs the command and pastes the
output, and the agent only prepares the command and checks the evidence. The agent never runs `aws-vault exec`,
never calls the live Better API and never deploys `TennisProd-*` or `TennisAccount`.

Three sub-tasks change files that the Lambda bundles import (1.2, 3.2 and 11.2). Each regenerates the App stack
snapshots with `npm test -w infrastructure -- -u` and checks that only `S3Key` lines in `TennisDev-App` and
`TennisProd-App` changed (R24.6, D24). They are in different dependency waves, so the snapshot file is never written
by two tasks at once.

## Tasks

- [ ] 1. Extend S02's bundled domain values
  - [ ] 1.1 Write failing tests for `NotFoundError`, `LondonDate.dayOfWeek`, `CourtCatalogue.find`, `SlotId.parse`/`startHour` and `CourtSlot.close`
    - Add cases to the existing S02 test files under `backend/test/unit/domain/` (`shared/errors.test.ts`, `shared/LondonDate.test.ts`, `courts/CourtCatalogue.test.ts`, `slots/SlotId.test.ts`, `slots/CourtSlot.test.ts`); change no existing case
    - `dayOfWeek()`: 2026-12-27 → 0, 2026-11-13 → 5, 2026-11-14 → 6, 2026-11-16 → 1; each Clock_Change_Sunday → 0; `today` at 00:30 London on each Clock_Change_Sunday (2026-03-29T00:30Z, 2026-10-24T23:30Z, 2027-03-28T00:30Z, 2027-10-30T23:30Z) is that Sunday; `isDayOfWeek` for -1, 0, 6, 7, 1.5, NaN
    - `SlotId.parse`: the `toString()` of several IDs round trips; rejects a missing part, an extra `#`, a bad court ID, `2026-02-30`, `24:00`, `9:00`; `startHour()` for `00:00`, `10:30`, `23:59`
    - `find` returns the court or `undefined` and doesn't throw; `NotFoundError` is an `Error` named `NotFoundError` that keeps its message
    - `close()` keeps the `SlotId`, `spaces`, `costPence` and `bookingUrl`, sets `isOpen` false and doesn't mutate the original
    - Run: only the new cases fail, on missing members; every S02 case still passes
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 2.2, 2.3, 2.4, 2.5, 10.6_
  - [ ] 1.2 Implement the additions to `errors.ts`, `LondonDate.ts`, `CourtCatalogue.ts`, `SlotId.ts` and `CourtSlot.ts`
    - Per the design's interfaces; `dayOfWeek()` is calendar arithmetic in UTC on the stored year, month and day, with no `Intl` call (D5); `SlotId.parse` reuses `CourtId.of`, `LondonDate.parse` and the existing start-time rule
    - Regenerate the App_Snapshots and confirm only `S3Key` lines changed (D24); record the diff line count here
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 2.2, 2.3, 2.4, 2.5, 10.6, 24.1, 24.6_
  - [ ]* 1.3 Write the shared generators and the property test for London weekdays
    - Create `backend/test/unit/domain/arbitraries.ts` with the design's base generators: court IDs from a small pool, `LondonDate`s 2000–2100 weighted towards the Clock_Change_Sundays, `HH:mm` start times weighted towards `:00` and `:30`, lowercase UUIDs, instants 2000–2100. Later property tasks import it read-only and keep area-specific generators in their own files
    - New file `backend/test/unit/domain/shared/LondonDate.weekday.property.test.ts`; the S02 property file stays unchanged
    - **Property 1: London weekdays are consecutive and agree with the time zone**
    - **Validates: Requirements 1.2, 1.3, 1.4**

- [ ] 2. Build `UserId`, day-and-time windows and subscription keys
  - [ ] 2.1 Write failing tests for `UserId`, `DayTimeWindow` and `CourtDayHour`
    - `backend/test/unit/domain/shared/UserId.test.ts`: valid lowercase UUIDs; rejects uppercase, missing hyphens, wrong group lengths, non-hex, surrounding spaces, empty; `equals`, `toString`
    - `backend/test/unit/domain/preferences/DayTimeWindow.test.ts`: R3.1 boundaries (`hourStart` 0, `hourEnd` 24, `hourStart = hourEnd`, 25, -1, fractions, `day` 7); R3.3 `{0, 11, 14}` with 10:00, 11:00, 13:30, 14:00; R3.4 10:30 in `{d, 10, 11}` and not `{d, 11, 12}`; R3.5 `{d, 0, 24}` with 00:00 and 23:59; R3.6 `hours()`; R3.7 overlap on the same day, adjacent windows, other days; R3.8 00:00, 01:00, 01:30, 02:00 on each Clock_Change_Sunday equal the previous Sunday
    - Port the 6 non-empty `slotMatchesDayAndTime` Legacy_Tests cases as `contains` tests, each with the `// ported from legacy userStore.test.ts: "<case name>"` comment; in "matches boundary hours correctly" and "supports multiple day/time windows" the Sunday 14:00 assertion becomes `false`, with a comment citing the README.md `hourEnd` fix (D3); keep every other assertion as written
    - `backend/test/unit/domain/preferences/CourtDayHour.test.ts`: R4.1 rejections; R4.2 `highbury-tennis#0#10` and `highbury-tennis#6#9`; R4.3 `parse` rejections (`#0#09`, `#7#10`, `#0#24`, missing parts); R4.4 `fromSlot(highbury-tennis#2026-12-27#10:30)` is `highbury-tennis#0#10`; R4.5 `equals`
    - Run: the three suites fail only with "Cannot find module"
    - _Requirements: 2.1, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4, 4.5, 8.1, 8.2_
  - [ ] 2.2 Implement `domain/shared/UserId.ts`, `domain/preferences/DayTimeWindow.ts` and `domain/preferences/CourtDayHour.ts`
    - Hand-written validation with one `ValidationError` detail per problem; imports only domain files (D2); `contains` and `fromSlot` both use `SlotId.startHour()` and `LondonDate.dayOfWeek()` (D4, D5)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 2.1, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4, 4.5_
  - [ ]* 2.3 Write the property test for window matching
    - `backend/test/unit/domain/preferences/DayTimeWindow.property.test.ts`; the oracle reads the hour from the raw `HH:mm` string and the weekday from `Date.UTC`, not from `startHour()` or `dayOfWeek()`
    - **Property 2: A window contains exactly the slots that start inside it**
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.8**
  - [ ]* 2.4 Write the property test for key formats
    - `backend/test/unit/domain/preferences/keyFormats.property.test.ts`, covering `CourtDayHour` and `SlotId`; injectivity uses short court IDs so near-collisions come up
    - **Property 7: Key formats round trip**
    - **Validates: Requirements 2.2, 4.2, 4.3, 4.5**

- [ ] 3. Detect vanished open slots
  - [ ] 3.1 Write failing tests for `toClose` and repeated stored IDs
    - Add cases to `backend/test/unit/domain/slots/SlotChangeDetector.test.ts`; change no S02 case
    - R10.2 a stored open slot missing from `fetched` is in `toClose`; several, in stored order; R10.3 a stored closed slot missing from `fetched` is not; R10.4 stored closed and fetched open is in `toWrite` only; R10.1 `toWrite` unchanged for the S02 cases (assert `toClose` is `[]` there); R10.5 repeated stored `SlotId` throws `ValidationError` naming it
    - Run: only the new cases fail
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_
  - [ ] 3.2 Implement `toClose` in `domain/slots/SlotChangeDetector.ts`
    - `SlotDiff` gains `toClose`; `diff` rejects repeated stored IDs; `CheckCourtAvailability` is not edited and keeps ignoring `toClose` (D14)
    - Regenerate the App_Snapshots and confirm only `S3Key` lines changed (D24)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 24.2, 24.6_
  - [ ]* 3.3 Write the property test for closing vanished slots
    - New file `backend/test/unit/domain/slots/SlotChangeDetector.toClose.property.test.ts`; the S02 property file stays unchanged and keeps checking `toWrite`
    - **Property 8: Change detection writes the changes and closes exactly the vanished open slots**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.7**

- [ ] 4. Build `Preferences` and `SubscriptionPlan`
  - [ ] 4.1 Write failing tests for `Preferences`
    - `backend/test/unit/domain/preferences/Preferences.test.ts` with a test Court_Catalogue and a small Preference_Policy (for example `maxCourts` 3, `maxSubscriptionRows` 20)
    - R5.1 accepted input, courts in input order, windows sorted; R5.2–R5.10 one rejection case per rule, each naming the field, ID, index or count; R5.7 07–09 with 18–21, and 10–12 with 12–14, accepted on one day; R5.11 an input breaking four rules gets four details; R5.12 a cap of 1 and of 1,000 both apply (no built-in value)
    - R6.2 `restore` accepts a court outside the catalogue and counts over the caps, and rejects empty courts, empty windows, overlaps, a bad email, a bad name and repeated courts; R6.3 `pause()`
    - R7.1 keys for 2 courts × `{0, 10, 12}` and `{6, 9, 10}` (6 keys, sorted); R7.2 inactive gives `[]` and wants nothing; R7.3/R7.4 `wants` for a wanted slot, another court, another day, `hourEnd`; R7.6 a 10:30 slot
    - Port the 5 `slotMatchesCourt` Legacy_Tests cases and the "no day/time windows (empty array)" case, each with its comment: the two empty-list cases assert `create` throws `ValidationError` (D8, D25); the ClubSpark and mixed cases use a test catalogue holding `battersea-park-tennis`, `wimbledon-park-tennis`, `tufnell-park-tennis`, `tennis-court-outdoor` and `highbury-tennis`
    - Run: the suite fails only with "Cannot find module"
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 6.2, 6.3, 7.1, 7.2, 7.3, 7.4, 7.6, 8.1, 8.3, 8.4_
  - [ ] 4.2 Implement `domain/preferences/Preferences.ts`
    - `create`, `restore`, `subscriptionKeys`, `wants`, `pause` and the `PreferencesInput`/`PreferencePolicy`/`PreferencesProps` types per the design; `create` collects every problem before throwing; the row cap is checked only when the structural rules pass
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 6.1, 6.2, 6.3, 7.1, 7.2, 7.3, 7.4, 7.6_
  - [ ] 4.3 Write failing tests for `SubscriptionPlan`
    - `backend/test/unit/domain/preferences/SubscriptionPlan.test.ts`: R9.1 add-only, remove-only, mixed, sorted output; R9.2 repeats in either input; R9.3 equal sets give empty lists; both empty
    - Run: fails only with "Cannot find module"
    - _Requirements: 9.1, 9.2, 9.3_
  - [ ] 4.4 Implement `domain/preferences/SubscriptionPlan.ts`
    - Set difference by `toString()`, sorted output; instance method, as `SlotChangeDetector`
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 9.1, 9.2, 9.3, 9.4_
  - [ ]* 4.5 Write the preferences generators and the property test for matching
    - Create `backend/test/unit/domain/preferences/arbitraries.ts` (valid `Preferences` active and inactive, built through `restore`, with several non-overlapping windows per day); 4.6 and 4.7 import it read-only
    - `backend/test/unit/domain/preferences/Preferences.matching.property.test.ts`
    - **Property 3: Matching and subscription keys agree**
    - **Validates: Requirements 4.4, 7.2, 7.3, 7.4, 7.5, 7.6**
  - [ ]* 4.6 Write the property test for subscription key expansion
    - `backend/test/unit/domain/preferences/Preferences.keys.property.test.ts`; the oracle expands courts × window hours with plain loops and string keys
    - **Property 4: Subscription keys are the court × hour expansion, each once**
    - **Validates: Requirements 7.1, 7.2**
  - [ ]* 4.7 Write the property test for preference validation
    - `backend/test/unit/domain/preferences/Preferences.validation.property.test.ts`; generates valid inputs and injects 0–4 defects from the R5 table (generators local to this file), and checks one detail per defect and the `restore` round trip
    - **Property 5: Preference validation accepts exactly the valid inputs**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 6.1**
  - [ ]* 4.8 Write the property test for reconciliation
    - `backend/test/unit/domain/preferences/SubscriptionPlan.property.test.ts`; key generator local to this file, from a small pool so repeats and overlaps come up
    - **Property 6: Reconciling makes actual equal desired**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4**

- [ ] 5. Build `Notification`
  - [ ] 5.1 Write failing tests for `Notification`
    - `backend/test/unit/domain/notifications/Notification.test.ts`: R11.1 invalid `sentAt`, no slot IDs, a repeated slot ID (named), an unknown status; R11.2 slot IDs sorted and `slotCount`; R11.3 same set in another order and with repeats; R11.4 one added or one removed
    - Run: fails only with "Cannot find module"
    - _Requirements: 11.1, 11.2, 11.3, 11.4_
  - [ ] 5.2 Implement `domain/notifications/Notification.ts`
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 11.1, 11.2, 11.3, 11.4_
  - [ ]* 5.3 Write the property test for notification dedupe
    - `backend/test/unit/domain/notifications/Notification.property.test.ts`
    - **Property 9: Notification dedupe ignores order and repeats**
    - **Validates: Requirements 11.2, 11.3, 11.4**

- [ ] 6. Enforce domain purity and coverage
  - [ ] 6.1 Write failing tests for the domain import scan and the coverage settings
    - `backend/test/unit/architecture/domain-imports.test.ts`, reusing `sourceScan.ts`: every file under `backend/src/domain/` imports only files under `backend/src/domain/` (value and type imports, `export … from`, `require`, `import()`); plus helper checks that a `zod`, a `node:fs` and an `../application/` import are each reported (R22.1, D2)
    - New `scripts/test/coverage.test.ts`: `jest.config.mjs` collects from `backend/src/domain/**` and `backend/src/application/**`, and sets the R23.2 threshold for `./backend/src/domain/`
    - In `scripts/test/verify.test.ts`, change only the expected `unit` step command to include `--coverage`; the eight step names and their order stay as they are
    - Run: the import scan passes already (no domain file breaks the rule); `coverage.test.ts` and the changed `verify.test.ts` case fail on assertions
    - _Requirements: 22.1, 23.1, 23.2, 23.3_
  - [ ] 6.2 Add the coverage settings to `jest.config.mjs` and `--coverage` to the `verify` `unit` step
    - `collectCoverageFrom` and `coverageThreshold` per D23; `coverage/` must stay git-ignored (check `.gitignore`, and record if it needs an entry; adding one line there is in scope)
    - If the threshold fails, add the missing example cases to the domain test files (never lower the threshold) and list them here
    - No other `scripts/verify.ts` change. Run `npm run test:unit -- --coverage`, then `npm run verify`, and paste the coverage summary for `backend/src/domain/`
    - _Requirements: 22.2, 22.3, 23.1, 23.2, 23.3_

- [ ] 7. Checkpoint: the domain passes verify
  - Run `npm run verify` and paste the summary and the `backend/src/domain/` coverage lines here; `layer-rules` must pass with no new exception (R22.2)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 22.2, 23.3, 24.1, 24.7_

- [ ] 8. Build the new ports, their fakes and contract suites
  - [ ] 8.1 Write failing tests for the message schema, the recording fakes and the preferences contract
    - `backend/test/unit/application/ports/UserNotificationQueue.test.ts`: R16.2 accepts `{ userId }` unchanged; rejects empty, missing, a number, an extra field, `null`, a string
    - `backend/test/unit/fakes/recordingFakes.test.ts`: R16.3 the queue records a copy per call; R16.4 the sender resolves `msg-1`, `msg-2`, and `failNext` rejects the next send only and records nothing for it; R16.5 journal entries at call time
    - `backend/test/contract/preferencesRepository.contract.ts` exporting `preferencesRepositoryContract(name, factory, options?)` with example cases: R13.1 `null` before save; R13.2 equal in every field and window order; R13.3 replace; and `inMemoryPreferencesRepository.test.ts` that runs it and checks R13.4 `saves`
    - Run: fails only with "Cannot find module"
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 16.2, 16.3, 16.4, 16.5_
  - [ ] 8.2 Implement the queue, email and preferences ports and their fakes
    - `application/ports/{UserNotificationQueue,EmailSender,PreferencesRepository}.ts` (`UserNotificationMessage` defined only in its port file, D22); `test/fakes/{RecordingUserNotificationQueue,RecordingEmailSender,InMemoryPreferencesRepository}.ts`, with the optional shared `journal`
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npx depcruise backend/src --config .dependency-cruiser.cjs`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 16.1, 16.2, 16.3, 16.4, 16.5_
  - [ ] 8.3 Write failing tests for the subscription contract
    - `backend/test/contract/subscriptionRepository.contract.ts` (example cases: R14.1/AP-04 `userIdsFor`, R14.2/AP-12 `keysFor`, R14.3/AP-13 apply and re-apply, R14.4 other users untouched, R14.5 key in both lists rejected with nothing changed) and `inMemorySubscriptionRepository.test.ts`
    - Run: fails only with "Cannot find module"
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_
  - [ ] 8.4 Implement the subscription port and its fake
    - `application/ports/SubscriptionRepository.ts`; `test/fakes/InMemorySubscriptionRepository.ts` (set of pairs, `applies` record, journal)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_
  - [ ] 8.5 Write failing tests for the notification contract
    - `backend/test/contract/notificationRepository.contract.ts` (example cases: R15.1/AP-07 latest and `null`; R15.2/AP-08 `record` true, then false for the same `sentAt` with nothing changed; R15.3/AP-11 paging newest first across pages; R15.4 malformed cursor and another user's cursor rejected; R15.5 limits 0, 101 and 1.5 rejected) and `inMemoryNotificationRepository.test.ts`
    - Run: fails only with "Cannot find module"
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6_
  - [ ] 8.6 Implement `Page`, the notification port and its fake
    - `application/ports/{Page,NotificationRepository}.ts`; `test/fakes/InMemoryNotificationRepository.ts` (cursor = base64url JSON of `{ userId, sentAt }`, checked against the caller)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6_
  - [ ]* 8.7 Write the property test for the preferences repository
    - Add the model-based property to `preferencesRepository.contract.ts` with a run-count option (100 for the fake), fresh user IDs per run
    - **Property 13: The preferences repository returns the last save**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.5**
  - [ ]* 8.8 Write the property test for the subscription repository
    - Add the model-based property to `subscriptionRepository.contract.ts` with a run-count option
    - **Property 11: The subscription repository is a set of (key, user) pairs**
    - **Validates: Requirements 14.1, 14.2, 14.3, 14.4, 14.6**
  - [ ]* 8.9 Write the property test for the notification repository
    - Add the model-based property to `notificationRepository.contract.ts` with a run-count option
    - **Property 12: Notification pages cover the history newest first**
    - **Validates: Requirements 15.1, 15.3, 15.4, 15.6**

- [ ] 9. Build the matching, sync and API use cases
  - [ ] 9.1 Write failing tests for `FindSubscribersForOpenedSlots` and `SyncSubscriptions`
    - `backend/test/unit/application/use-cases/FindSubscribersForOpenedSlots.test.ts` with `InMemorySubscriptionRepository` and `RecordingUserNotificationQueue`: R17.1 non-openings ignored; R17.2 / AP-04 a 10:00 and a 10:30 opening on one court-day give one query; R17.3 one `enqueue` with distinct users; R17.4 no `enqueue` for no subscribers or no openings; R17.5 result counts; R17.6 repository and queue errors rejected as the same object
    - `backend/test/unit/application/use-cases/SyncSubscriptions.test.ts`: R19.1 / AP-12, AP-13 create, change; R19.2 no `apply` when unchanged; R19.3 pause and `null`; R19.4 mismatched user ID throws before any port call (empty journal); R19.5 counts; R19.6 errors propagate
    - Run: fails only with "Cannot find module"
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6_
  - [ ] 9.2 Implement `FindSubscribersForOpenedSlots` and `SyncSubscriptions`
    - `application/use-cases/{FindSubscribersForOpenedSlots,SyncSubscriptions}.ts`; key queries in parallel (D16); `SubscriptionPlan` as an optional constructor argument (D18); no logging (S02 D9)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6_
  - [ ] 9.3 Write failing tests for `GetPreferences`, `SavePreferences` and `ListNotifications`
    - One test file each under `backend/test/unit/application/use-cases/`: R20.1 / AP-09 found and `NotFoundError`; R20.2 / AP-10 one `save` with `at` from `FixedClock` and the returned Preferences; R20.3 invalid input rejected with no `save`; R20.4 / AP-11 `listFor` gets `limit` 20 and the cursor (and none when absent), page returned unchanged; R20.5 errors propagate
    - Run: fails only with "Cannot find module"
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5_
  - [ ] 9.4 Implement `GetPreferences`, `SavePreferences` and `ListNotifications`
    - `application/use-cases/{GetPreferences,SavePreferences,ListNotifications}.ts`, with `NOTIFICATIONS_PAGE_SIZE` 20 (D19)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5_
  - [ ]* 9.5 Write the property test for finding subscribers
    - `backend/test/unit/application/use-cases/FindSubscribersForOpenedSlots.property.test.ts`
    - **Property 14: Openings reach exactly their subscribers, each once**
    - **Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.7**
  - [ ]* 9.6 Write the property test for subscription sync
    - `backend/test/unit/application/use-cases/SyncSubscriptions.property.test.ts`
    - **Property 16: Sync leaves exactly the desired rows**
    - **Validates: Requirements 19.1, 19.2, 19.3**

- [ ] 10. Build `EmailComposer`
  - [ ] 10.1 Write failing tests for `EmailComposer`
    - `backend/test/unit/application/services/EmailComposer.test.ts`: R21.1 `to` and the singular and plural subjects; R21.2 grouping by display name, the court-ID fallback, date then start-time order; R21.3 each slot's weekday, date, start time, `£0.00`/`£0.05`/`£12.85`, spaces and URL in text and HTML; R21.4 `Hi Alex,` and `Hi,`; R21.5 `<script>&"'` in the name and a display name escaped in HTML; R21.6 no slots throws `ValidationError`; R21.7 the same output with `process.env.TZ` and the default locale changed inside the test (restored afterwards)
    - Run: fails only with "Cannot find module"
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7_
  - [ ] 10.2 Implement `application/services/EmailComposer.ts`
    - Layout ported from `legacy/lambda/src/notifier.ts` `sendNotificationEmail` by reading it (`legacy/` not edited), plus a text part and escaping (D20); fixed English weekday names from `dayOfWeek()`; no `Intl`, `toLocale*` or clock call
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7_
  - [ ]* 10.3 Write the property test for composed emails
    - `backend/test/unit/application/services/EmailComposer.property.test.ts`; names and display names weighted towards `<`, `>`, `&`, `"`, `'`
    - **Property 17: Composed emails list every slot and escape user text**
    - **Validates: Requirements 21.3, 21.5**

- [ ] 11. Widen the slot repository port and build `NotifyUser`
  - [ ] 11.1 Write failing tests for AP-03 and AP-06 in the slot contract
    - Extend `backend/test/contract/slotRepository.contract.ts`: a `patterns?: readonly ("AP-01" | "AP-02" | "AP-03" | "AP-06")[]` option defaulting to all four (R12.7); cases for R12.2 / AP-06 open slots only and only that court-day, R12.3 / AP-03 `close` true then stored closed with other fields unchanged, R12.4 `close` false for a missing and an already-closed slot with nothing changed; S02's cases keep their names and run under AP-01/AP-02
    - In `backend/test/integration/dynamoSlotRepository.test.ts`, pass only `patterns: ["AP-01", "AP-02"]` (R12.6, R24.1)
    - Run: `inMemorySlotRepository.test.ts` fails on the missing `close`/`listOpenForCourtDay`; the integration run still passes its AP-01/AP-02 cases
    - _Requirements: 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 24.1_
  - [ ] 11.2 Widen `SlotRepository` and type the S02 users with `Pick`
    - `application/ports/SlotRepository.ts` gains `listOpenForCourtDay` (AP-06) and `close` (AP-03); `InMemorySlotRepository` gains both, a `closes` record and journal entries
    - `DynamoSlotRepository` changes only to `implements Pick<SlotRepository, "listForCourtDay" | "save">`; `CheckCourtAvailability`'s `slots` parameter becomes `Pick<SlotRepository, "listForCourtDay" | "save">`, with a comment that S05 adds `"close"` and applies `toClose` (D13); no other adapter, entrypoint or composition file changes
    - Regenerate the App_Snapshots and confirm only `S3Key` lines changed (D24)
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm run test:integration`, `npm test -w infrastructure`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 24.2, 24.3, 24.6_
  - [ ]* 11.3 Write the property test for the slot repository with close and open-only reads
    - Extend S02's model-based property in `slotRepository.contract.ts` with `close` and `listOpenForCourtDay` operations, drawn only when the `patterns` option includes them: 100 runs on `InMemorySlotRepository`, 25 on `DynamoSlotRepository` with AP-01/AP-02 operations only
    - **Property 10: The slot repository is a map with close and open-only reads**
    - **Validates: Requirements 12.2, 12.3, 12.4, 12.5, 12.6**
  - [ ] 11.4 Write failing tests for `NotifyUser`
    - `backend/test/unit/application/use-cases/NotifyUser.test.ts` with every fake sharing one journal and a real `EmailComposer`: R18.1 / AP-05 no preferences and R18.2 inactive, each with no slot read; R18.3 / AP-06 every court × the 7 London dates, with `FixedClock` at 00:30 London on 2026-10-25 and at 23:30 UTC the day before a change; R18.4 closed slots and unwanted open slots excluded; R18.5 no matching slots; R18.6 / AP-07 same set as the latest (in another order) is skipped, a different set is sent; R18.7 / AP-08 journal shows send before record, recorded Notification has the sorted IDs, `sentAt` from the clock, `sent` and the message ID; R18.8 `record` false gives `recorded: false`; R18.9 `send` failure records nothing, `record` failure after send rejects; R18.10 result fields
    - Run: fails only with "Cannot find module"
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10_
  - [ ] 11.5 Implement `application/use-cases/NotifyUser.ts`
    - Per the design's algorithm (D17): AP-06 reads in parallel; no logging
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npx depcruise backend/src --config .dependency-cruiser.cjs`
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10_
  - [ ]* 11.6 Write the property test for notifying a user
    - `backend/test/unit/application/use-cases/NotifyUser.property.test.ts`; clock instants weighted towards clock changes; the oracle computes the London week and the matching set without `wants` or `LondonDate.next`
    - **Property 15: An email goes out exactly when the matching set is new**
    - **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7**

- [ ] 12. Checkpoint: verify passes and the S02 skeleton is unchanged
  - Run `npm run verify` and paste the summary and coverage lines here; run `npm run synth -- --quiet` credential-free and record that all five stacks synthesise
  - Check `git diff --stat main -- legacy/ infrastructure/lib/ infrastructure/cdk.json backend/src/entrypoints/ backend/src/composition/ backend/src/config/ backend/src/domain/courts/courts.ts docs/reference/ har/ SPEC.md ARCHITECTURE.md .dependency-cruiser.cjs eslint.config.mjs` is empty, and that no `package.json` or `package-lock.json` changed
  - Check `git diff main -- infrastructure/test/__snapshots__/` changes only `S3Key` lines in `TennisDev-App` and `TennisProd-App`, and that `NotificationEngine.test.ts`, `nag.test.ts`, `bundles.test.ts` and `TennisFunction.test.ts` are unchanged
  - List every changed S02 test file and confirm each change only adds cases, except the `patterns` option in `dynamoSlotRepository.test.ts` and the `unit` step command in `verify.test.ts`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 8.5, 22.2, 22.3, 22.4, 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7_

- [ ] 13. Optional dev redeploy (USER-RUN)
  - [ ]* 13.1 Redeploy `TennisDev-App`
    - Agent runs `npm run build` and `npm run verify` immediately before (both must pass) and pastes the summary
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk deploy TennisDev-App`. Only the Lambda code changes, so expect no IAM prompt; the CLI includes the `TennisDev-Stateful` dependency, which should report no changes
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-App --region eu-west-2`; paste the status
    - Agent checks `UPDATE_COMPLETE` and records the result here
    - _Requirements: 25.1, 25.3_
  - [ ]* 13.2 Run the dev trigger once
    - **USER-RUN** from the repository root, away from a scheduled quarter-hour: `aws-vault exec tennis -- npm run trigger:dev`, then `echo $?`; paste the output (one run makes 14 Better requests)
    - Agent checks: account `711801599713`, stack `TennisDev-App`, `courtsQueued: 2`, a `court checked` line for each of `highbury-tennis` and `tennis-court-outdoor`, no `court check failed` line, no warning, all three queues at 0, exit code 0; record the result here
    - _Requirements: 25.2_

- [ ] 14. Update docs and close out
  - [ ] 14.1 Update SOFTWARE_ARCHITECTURE.md
    - §4 as built: `costPence`, format-only `CourtId`, `Preferences.create`/`restore`, `CourtSlot.close`, `DayTimeWindow`, `CourtDayHour`, `Notification`; §5.1 the result types and no `CourtCatalogue` port; §5.2 the D12 signatures (`save(preferences, at)`, `record` returning `boolean`, `Page`/`PageRequest`, `null` for none) and the transitional D13 `Pick`; §9 the domain import scan and the coverage threshold (D27)
    - Facts checked against the code; record the sections changed here
    - _Requirements: 26.1_
  - [ ] 14.2 Update DATA_MODEL.md
    - Conventions: start-hour matching, exclusive `hourEnd`, London calendar weekday (D3–D5); §8 Q2 answered (D8) and Q5 answered (D4), Q1 handed to S07 (D10); §3.2/§4 example key `highbury-tennis#0#10`; §3.1 court IDs checked against `domain/courts/courts.ts`; §3.1 several non-overlapping windows per day (D9)
    - _Requirements: 26.2_
  - [ ] 14.3 Mark S03 done in SPEC_IMPLEMENTATION_PLAN.md
    - Status row with the verify and coverage evidence pointer and, if 13 ran, the redeploy evidence; scope changes: D1 extend-in-place reading of "replace its minimal types", D13 transitional `Pick` and the contract `patterns` option, D15 use cases built unwired, D20 `EmailComposer` built here with S06 owning the golden file, D23 coverage in `verify`; hand-offs: S04 restores `implements SlotRepository` and drops `patterns`, S05 applies `toClose` with `dynamodb:UpdateItem`, S06 owns the Q9 dedupe gap and the golden file, S07 settles the cap values (Q5) and whether `name` is required (Q13); the stale inclusive-`hourEnd` text in root SPEC.md for whichever spec rewrites it; whether the property sub-tasks ran
    - _Requirements: 26.3_
  - [ ] 14.4 Run the final verify
    - Run `npm run verify` and paste the summary and the coverage summary for `backend/src/domain/` and `backend/src/application/` here
    - Check `git status` shows only S03 deliverables, and repeat task 12's `git diff --stat` checks (all empty)
    - _Requirements: 8.5, 23.4, 24.4, 24.7, 26.4_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Most are the property tests (D21 and the
  design's Testing Strategy); the user plans to run them anyway. The other two, 13.1 and 13.2, are the optional
  user-run redeploy (Q12). Every other test sub-task is required, because it is the test-first step for the sub-task
  after it. `fast-check` stays in the root devDependencies either way, because S02's property tests use it.
- If the property sub-tasks are skipped, the coverage threshold (6.2) must still pass from the example tests alone.
- There are no agent safety hooks, custom agents or permission rules while S00 is deferred. The user approves every
  shell command manually and runs every **USER-RUN** step personally.
- `spec-reviewer` doesn't exist yet (S00 deferred), so the plan's "spec-reviewer returns PASS" exit criterion is
  replaced by the user's branch review at gate 4, with attention to the port signatures S04–S07 build on (D12, D13)
  and the matching rules (D3–D9).
- No test calls the live Better API or AWS. The only live calls are the optional USER-RUN steps in task 13.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting
  snapshots and fixtures.
- Changes are left uncommitted for the user to review and commit, as in S01 and S02.
- Cost: none (design Cost section). The optional redeploy is one CloudFormation update and one trigger run.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1", "3.1"] },
    { "id": 3, "tasks": ["2.2", "3.2"] },
    { "id": 4, "tasks": ["2.3", "2.4", "3.3", "4.1", "4.3", "5.1"] },
    { "id": 5, "tasks": ["4.2", "4.4", "5.2"] },
    { "id": 6, "tasks": ["4.5", "4.8", "5.3"] },
    { "id": 7, "tasks": ["4.6", "4.7"] },
    { "id": 8, "tasks": ["6.1"] },
    { "id": 9, "tasks": ["6.2"] },
    { "id": 10, "tasks": ["7"] },
    { "id": 11, "tasks": ["8.1", "8.3", "8.5", "10.1"] },
    { "id": 12, "tasks": ["8.2", "8.4", "8.6", "10.2"] },
    { "id": 13, "tasks": ["8.7", "8.8", "8.9", "9.1", "9.3", "10.3"] },
    { "id": 14, "tasks": ["9.2", "9.4"] },
    { "id": 15, "tasks": ["9.5", "9.6", "11.1"] },
    { "id": 16, "tasks": ["11.2"] },
    { "id": 17, "tasks": ["11.3", "11.4"] },
    { "id": 18, "tasks": ["11.5"] },
    { "id": 19, "tasks": ["11.6"] },
    { "id": 20, "tasks": ["12"] },
    { "id": 21, "tasks": ["13.1"] },
    { "id": 22, "tasks": ["13.2"] },
    { "id": 23, "tasks": ["14.1", "14.2", "14.3"] },
    { "id": 24, "tasks": ["14.4"] }
  ]
}
```
