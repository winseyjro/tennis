# Requirements Document

## Introduction

S05 (`05-court-polling`) finishes the polling half of the notification engine that S02 built as a skeleton. The
orchestrator gains the `ReleaseWindow` schedule, so polling covers 22:00 to 22:59 London time. The catalogue gains
the third Better court. The worker fetches a court's 7 dates in parallel, closes stored slots that have vanished
(AP-03), keeps the other dates going when one date fails, and skips court-check messages more than 15 minutes old.
The court-check queue timing is changed so that a message that keeps failing reaches its DLQ (S02 D29).

The scope comes from `docs/development/SPEC_IMPLEMENTATION_PLAN.md` (S05) and the hand-offs recorded in its S02, S03
and S04 rows: S02 D29 (DLQ timing), D30 (no AP-03 yet), D32 (unreleased 7th date); S03 D13 and D14 (`Pick` without
`close`, `toClose` ignored); S04's hand-off to wire `close`. The designs it builds on are DATA_MODEL.md §4 (AP-01,
AP-02, AP-03), SOFTWARE_ARCHITECTURE.md §5.1, §6.4 and §7, and INFRASTRUCTURE.md §6.4, §7 and §11.

Criterion IDs are written `R<n>.<m>` elsewhere (R5.2 is Requirement 5, criterion 2). Every value the criteria state
is a settled decision. Access patterns `AP-xx` are those of DATA_MODEL.md §2. S05 implements AP-01, AP-02 and AP-03
and no other access pattern.

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/05-court-polling`.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.
- **Orchestrator**: the `engine/orchestrator` Lambda and its handler, which runs `QueueCourtChecks`.
- **Worker**: the `engine/worker` Lambda and its handler `createWorkerHandler`.
- **Check_Court_Availability**: the use case `backend/src/application/use-cases/CheckCourtAvailability.ts`.
- **Slot_Change_Detector**: `SlotChangeDetector` in `backend/src/domain/slots/`, whose `diff` returns `toWrite` and
  `toClose` for one court-day.
- **Slot_Repository**: the `SlotRepository` port; `DynamoSlotRepository` in production and `InMemorySlotRepository`
  in tests.
- **Booking_Provider**: the `BookingProvider` port; `BetterProvider` in production.
- **Better_Client**: `BetterApiClient` in `backend/src/adapters/booking-providers/better/`.
- **Court_Catalogue**: the `COURTS` list in `backend/src/domain/courts/courts.ts`, read through `CourtCatalogue`.
- **Court_Limit**: the largest number of courts the Court_Catalogue may hold before a cost review (INFRASTRUCTURE.md
  §6.4 worker cost flag).
- **Check_Dates**: the 7 London dates `LondonDate.today(clock.now()).next(7)` of one check, in date order.
- **Date_Failure**: an error raised for one Check_Date by the Booking_Provider fetch, the AP-01 read, the
  Slot_Change_Detector, or an AP-02 or AP-03 call.
- **Court_Check_Error**: the error Check_Court_Availability throws when one or more Check_Dates had a Date_Failure.
- **Court_Check_Message**: the court-check SQS message body `{ "courtId": "<id>" }` (S02 D7).
- **Message_Age**: the Worker's clock time when the Worker starts processing an SQS record, minus the record's SQS
  `SentTimestamp` attribute (epoch milliseconds).
- **Stale_Age**: 15 minutes (900,000 milliseconds).
- **Every15Minutes_Schedule**: the S02 EventBridge Scheduler schedule with construct ID `Every15Minutes`.
- **Release_Window_Schedule**: the schedule with construct ID `ReleaseWindow` that S05 adds.
- **Court_Check_Queue**: the `CourtCheckQueue` SQS queue; **Court_Check_DLQ** is its dead-letter queue
  `CourtCheckDlq`.
- **Schedule_DLQ**: the `ScheduleDlq` SQS queue.
- **Failure_Queues**: `CourtCheckDlq`, `ScheduleDlq` and `StreamHandlerFailures`.
- **Notification_Engine**: the `NotificationEngine` construct in `infrastructure/lib/constructs/NotificationEngine.ts`.
- **App_Snapshots**: the `TennisDev-App` and `TennisProd-App` entries in
  `infrastructure/test/__snapshots__/snapshot.test.ts.snap`.
- **Stateful_Snapshots**: the `TennisDev-Stateful` and `TennisProd-Stateful` entries in the same file.
- **Verify_Command**: `npm run verify`, with its eight steps.
- **Dev_Trigger**: the script run by `npm run trigger:dev` (`scripts/trigger-dev.ts`, S02 D34).
- **Legacy_Stack**: `TennisNotifierStack`, deployed from `legacy/infrastructure/`.

## Requirements

### Requirement 1: Polling schedules

**User Story:** As a tennis player, I want the courts polled at 22:00 and 22:05 when Better releases the next day's
slots, so that I hear about release-night slots within minutes.

#### Acceptance Criteria

1. THE Notification_Engine SHALL keep the Every15Minutes_Schedule with its construct ID, the expression `cron(0/15 7-21,23 * * ? *)`, the time zone `Europe/London`, and its target role, retry policy, dead-letter queue and input unchanged.
2. THE Notification_Engine SHALL create the Release_Window_Schedule with the expression `cron(0,5,15,30,45 22 * * ? *)`, the time zone `Europe/London`, flexible time window mode `OFF`, state `ENABLED`, and no `Name` or `GroupName`.
3. THE Release_Window_Schedule SHALL invoke the Orchestrator with the same scheduler role, a retry policy of 2 attempts and a 600-second maximum event age, the Schedule_DLQ as dead-letter queue, and the input `{ "scheduledTime": "<aws.scheduler.scheduled-time>" }`.
4. THE two schedule expressions SHALL together match exactly these London times each day, with no minute matched by both: every quarter hour from 07:00 to 21:45, 22:00, 22:05, 22:15, 22:30, 22:45, and every quarter hour from 23:00 to 23:45 (69 runs).
5. WHEN either schedule invokes the Orchestrator, THE Orchestrator SHALL queue one Court_Check_Message per Court_Catalogue court, in catalogue order, and log `court checks queued` with `scheduledTime` and `courtsQueued`.
6. THE `AwsSolutions-SQS3` acknowledgement on the Schedule_DLQ SHALL give a reason that names both schedules.

### Requirement 2: Court catalogue and court limit

**User Story:** As the owner, I want every configured Better court polled, with a hard limit on how many courts the
catalogue can hold, so that adding courts can't silently push worker cost past the free tier.

#### Acceptance Criteria

1. THE Court_Catalogue SHALL hold exactly the courts `highbury-tennis`, `tennis-court-outdoor` and `tufnell-park-tennis`, in that order.
2. THE Court_Catalogue entry for `tufnell-park-tennis` SHALL have the display name `Tufnell Park Tennis`, the booking system `better`, the venue slug `islington-tennis-centre` and the activity slug `tufnell-park-tennis`, as in `docs/reference/COURT_CONFIGURATION.md`.
3. THE Court_Limit SHALL be 8 and SHALL be defined once, under `backend/src/config/`.
4. IF the Court_Catalogue holds more courts than the Court_Limit, THEN THE unit tests run by the Verify_Command SHALL fail with a message naming the catalogue size and the Court_Limit.

### Requirement 3: Fetch the 7 dates in parallel

**User Story:** As the owner, I want a court's dates fetched at the same time, so that a check takes about as long as
its slowest date instead of the sum of all 7.

#### Acceptance Criteria

1. WHEN Check_Court_Availability runs for a Court_Catalogue court, THE Check_Court_Availability use case SHALL compute the Check_Dates once and start the Booking_Provider fetch for all 7 Check_Dates before any of those fetches completes.
2. WHEN the fetch for a Check_Date completes, THE Check_Court_Availability use case SHALL read the stored slots of that court-day with AP-01 after that fetch has completed and before any AP-02 or AP-03 call for that date.
3. THE Check_Court_Availability use case SHALL pass the Court_Catalogue court to the Booking_Provider for every Check_Date.
4. THE Check_Court_Availability use case SHALL return the Check_Dates in date order, whatever order the fetches complete in.
5. WHEN the Better_Client answers a Check_Date with the 422 date error for an unreleased date (S02 D32), THE Check_Court_Availability use case SHALL treat that date as a date with zero fetched slots, not as a Date_Failure.

### Requirement 4: Write only new or changed slots (AP-01, AP-02)

**User Story:** As the owner, I want the worker to write only slots that are new or changed, so that the stream
carries only real changes and every reopened slot reaches the stream handler.

#### Acceptance Criteria

1. WHEN the Slot_Change_Detector returns a non-empty `toWrite` for a Check_Date, THE Check_Court_Availability use case SHALL save each `toWrite` slot once with AP-02, using `clock.now()` as the write time.
2. WHEN a fetched slot has the same Slot_Id, `isOpen`, `spaces` and `costPence` as its stored slot, THE Check_Court_Availability use case SHALL NOT save that slot.
3. WHEN a fetched open slot has a stored slot with the same Slot_Id that is closed, THE Check_Court_Availability use case SHALL save the fetched slot with AP-02, so that the stored item changes from `available: false` to `available: true` (S02 D30).

### Requirement 5: Close vanished slots (AP-03)

**User Story:** As a tennis player, I want booked slots marked closed, so that a slot that frees up again is seen as
newly open and the notifier never lists a slot that has gone.

#### Acceptance Criteria

1. WHEN a stored open slot of a Check_Date has no fetched slot with the same Slot_Id for that date, THE Check_Court_Availability use case SHALL call `close(slotId, at)` once for that slot with AP-03, with `at` equal to `clock.now()`.
2. THE Check_Court_Availability use case SHALL call `close` only for slots the Slot_Change_Detector returns in `toClose`, so that no fetched slot and no stored closed slot is closed.
3. WHEN `close` resolves false for a slot, THE Check_Court_Availability use case SHALL continue the check without an error and SHALL NOT count that slot as closed.
4. THE Check_Court_Availability use case SHALL depend on `Pick<SlotRepository, "listForCourtDay" | "save" | "close">`, and composition SHALL pass the `DynamoSlotRepository` for that dependency.
5. FOR ALL stored court-days and provider responses without a repeated Slot_Id, WHEN a check completes with no Date_Failure, THE Slot_Repository SHALL hold, for each Check_Date, every fetched slot as open with its fetched `spaces` and `costPence`, every other stored slot of that court-day as closed, and no slot that was neither stored nor fetched.
6. FOR ALL stored court-days and provider responses without a repeated Slot_Id, WHEN a check completes with no Date_Failure and a second check runs with the same provider responses and the same clock date, THE second check SHALL make no AP-02 call and no AP-03 call.
7. THE backend unit tests SHALL both include test cases for R5.1, R5.2 and R5.3 and no longer include the test case `S03 R24.2 CheckCourtAvailability ignores toClose until S05` (the `describe` block in `backend/test/unit/application/use-cases/CheckCourtAvailability.test.ts`); R5.7 is met only when both conditions hold.
8. THE `SlotRepository` port's doc comment SHALL no longer say that the adapter and the worker's use case depend only on `listForCourtDay` and `save` until S04.

### Requirement 6: One failing date doesn't stop the others

**User Story:** As the owner, I want a failure on one date to leave the other dates checked, so that one bad Better
response doesn't hide a week of changes.

#### Acceptance Criteria

1. IF a Date_Failure occurs for one Check_Date, THEN THE Check_Court_Availability use case SHALL still fetch, read, compare, write and close for every other Check_Date.
2. IF the Booking_Provider fetch, the AP-01 read or the Slot_Change_Detector fails for a Check_Date, THEN THE Check_Court_Availability use case SHALL make no AP-02 or AP-03 call for that date.
3. IF an AP-02 or AP-03 call fails for a Check_Date, THEN THE Check_Court_Availability use case SHALL still make every other AP-02 and AP-03 call that the diff lists for that date, and SHALL count that date as failed.
4. IF one or more Check_Dates had a Date_Failure, THEN THE Check_Court_Availability use case SHALL, after every Check_Date has finished, throw a Court_Check_Error with the name `CourtCheckError` that holds the court ID, each failed date in date order with the first error raised for that date, and the `slotsFetched`, `slotsWritten` and `slotsClosed` counts of the work that succeeded.
5. IF the court ID isn't in the Court_Catalogue, THEN THE Check_Court_Availability use case SHALL throw a `ValidationError` before any Booking_Provider or Slot_Repository call.
6. FOR ALL sets of failing Check_Dates, THE AP-02 and AP-03 calls made for the dates without a Date_Failure SHALL be the same as in a check where no date fails.

### Requirement 7: Check result and worker logs

**User Story:** As the owner, I want each court check's outcome in one log line, so that I can see from the logs what
each run wrote, closed and failed.

#### Acceptance Criteria

1. WHEN Check_Court_Availability completes with no Date_Failure, THE Check_Court_Availability use case SHALL return the court ID, the Check_Dates, `slotsFetched` (open slots the Booking_Provider returned), `slotsWritten` (AP-02 calls that succeeded) and `slotsClosed` (`close` calls that resolved true).
2. WHEN Check_Court_Availability completes for a record, THE Worker SHALL log `court checked` at info level with `courtId`, `dates`, `slotsFetched`, `slotsWritten` and `slotsClosed`.
3. IF Check_Court_Availability throws a Court_Check_Error, THEN THE Worker SHALL log `court check failed` at error level with the SQS message ID, the error name and message, and `failedDates`, and SHALL report that record in `batchItemFailures`.
4. IF a record body isn't JSON or fails the Court_Check_Message schema, or Check_Court_Availability throws any other error, THEN THE Worker SHALL log `court check failed` at error level with the SQS message ID and the error name and message, and SHALL report that record in `batchItemFailures`.
5. THE Worker SHALL process the records of one batch one after another.

### Requirement 8: Skip stale court-check messages

**User Story:** As the owner, I want the worker to drop court checks that are older than one polling cycle, so that a
backlog never makes the worker call Better for checks the next run has already queued.

#### Acceptance Criteria

1. WHEN the Worker starts processing a record whose Message_Age is greater than the Stale_Age, THE Worker SHALL log `court check skipped` at warn level with the SQS message ID, the `SentTimestamp` and the Message_Age in seconds, SHALL NOT run Check_Court_Availability for that record, and SHALL NOT report that record in `batchItemFailures`.
2. WHEN the Worker starts processing a record whose Message_Age is less than or equal to the Stale_Age, including a Message_Age of exactly 900,000 milliseconds or a negative Message_Age, THE Worker SHALL process the record as R7 describes.
3. IF a record's `SentTimestamp` attribute is missing or isn't a string of decimal digits, THEN THE Worker SHALL log `court check failed` at error level with the SQS message ID and an error naming `SentTimestamp`, and SHALL report that record in `batchItemFailures`.
4. THE Worker SHALL read the time for the Message_Age from the Clock port, so that tests set it with `FixedClock`.

### Requirement 9: Failed court checks reach the DLQ

**User Story:** As the owner, I want a court check that keeps failing to land in its DLQ, so that S08's DLQ alarm can
see it (S02 D29).

#### Acceptance Criteria

1. THE Court_Check_Queue SHALL have a visibility timeout of at least 6 times the Worker's timeout.
2. THE Court_Check_Queue SHALL have a redrive policy to the Court_Check_DLQ with `maxReceiveCount` 5.
3. THE Court_Check_Queue SHALL have a visibility timeout such that (`maxReceiveCount` − 1) × visibility timeout is less than the Stale_Age, so that every receive before the move to the Court_Check_DLQ happens while the message is fresh.
4. THE Court_Check_Queue SHALL have a retention period longer than `maxReceiveCount` × visibility timeout, so that a message that fails on every receive moves to the Court_Check_DLQ before it expires.
5. THE Court_Check_DLQ SHALL keep its 14-day retention.

### Requirement 10: Worker infrastructure

**User Story:** As the owner, I want the worker's function, event source and permissions to match what the code
needs and nothing more, so that the polling path stays least-privilege and cheap.

#### Acceptance Criteria

1. THE Worker SHALL have a timeout of 30 seconds.
2. THE Worker event source mapping SHALL keep `batchSize` 1, `reportBatchItemFailures` and `maxConcurrency` 2.
3. THE Worker role's default policy SHALL hold exactly the X-Ray write statement on `*`, one statement allowing `dynamodb:PutItem`, `dynamodb:Query` and `dynamodb:UpdateItem` on the CourtAvailability table ARN with no `index/*` resource, and the SQS consume statement on the Court_Check_Queue from `SqsEventSource`.
4. THE Worker environment SHALL hold only `COURT_AVAILABILITY_TABLE` next to the `TennisFunction` defaults.
5. THE Notification_Engine SHALL add no Lambda function, queue, table, event source mapping or IAM role, so that the App stack's resource types change only by one more `AWS::Scheduler::Schedule`.
6. THE app SHALL synthesise with cdk-nag and RequireRetention reporting no error, and `npm run synth` SHALL succeed for all five stacks.

### Requirement 11: Recorded Better response for the third court

**User Story:** As a developer, I want a recorded Better response for the new court, so that tests show the adapter
reads that court's data without calling Better.

#### Acceptance Criteria

1. THE Repository SHALL hold, under `backend/test/fixtures/better/`, one recorded `/v2/times` response for `tufnell-park-tennis` that holds at least one bookable entry, with the requested date in its file name and the capture date in the doc comment of `backend/test/unit/adapters/booking-providers/better/betterFixtures.ts`.
2. WHEN `BetterProvider` is given the recorded `tufnell-park-tennis` response, THE `BetterProvider` SHALL return exactly one open CourtSlot for every bookable entry in that response and no other CourtSlot, each with the `tufnell-park-tennis` booking URL for that date.
3. THE unit and integration tests SHALL make no request to the live Better API.
4. IF the CourtSlots that `BetterProvider` returns for the recorded `tufnell-park-tennis` response differ from a one-to-one mapping of that response's bookable entries, THEN THE unit tests run by the Verify_Command SHALL fail, because any mismatch is a defect.

### Requirement 12: Dev trigger shows closes and skips

**User Story:** As the owner, I want the on-demand dev run to show closed and skipped checks, so that I can check
S05's behaviour in dev without reading the logs by hand.

#### Acceptance Criteria

1. WHEN the Dev_Trigger prints a `court checked` line, THE Dev_Trigger SHALL include `slotsClosed` next to `slotsFetched` and `slotsWritten`.
2. WHEN the Worker log holds a `court check skipped` line for the run's window, THE Dev_Trigger SHALL print that line with its message ID and Message_Age, and SHALL count that line as a worker line when comparing with `courtsQueued`.
3. THE Dev_Trigger SHALL keep its exit codes, its account and region checks, and its other output unchanged.

### Requirement 13: What must not change

**User Story:** As the owner, I want S05 to change only the polling path, so that the stored data, the live system and
the work of S02 to S04 stay as they are.

#### Acceptance Criteria

1. THE files under `legacy/`, `har/` and `docs/reference/`, root `SPEC.md` and root `ARCHITECTURE.md` SHALL be unchanged.
2. THE Stateful_Snapshots SHALL be unchanged.
3. THE port interfaces under `backend/src/application/ports/` SHALL be unchanged, apart from the `SlotRepository` doc comment of R5.8.
4. THE files under `backend/src/domain/` SHALL be unchanged, apart from `courts/courts.ts`, and the `BookingSystem` type SHALL stay `"better"`.
5. THE Better_Client SHALL keep its request, timeout, 422 date-error and error behaviour unchanged.
6. THE stream-handler code and its event source mapping SHALL be unchanged.
7. THE Repository SHALL add no dependency to any `package.json`.
8. THE existing behaviour of the test fakes SHALL be unchanged, with any new fake option added alongside the existing ones.
9. THE S02, S03 and S04 tests SHALL pass with unchanged case names and expectations, apart from: S02 R6.2 (dates one after another), R6.7 (stop on the first error), R12.1 (worker timeout), R12.2 and R12.3 (queue values), R12.6 (worker statements), the catalogue and court-count cases (the `courts.test.ts` block `R3.1 COURTS holds exactly the highbury-tennis and tennis-court-outdoor Better courts`, the `createOrchestratorHandler.test.ts` case `queues each catalogue court once and returns { courtsQueued: 2 } for the schedule fixture`, and the `QueueCourtChecks.test.ts` case `enqueues both S02 catalogue courts once each, in order, and reports two courts queued (D33)`), the per-stack resource-type lists, the `AwsSolutions-SQS3` acknowledgement reason, the S03 R24.2 case (R5.7), the regenerated snapshots, and these: in `infrastructure/test/NotificationEngine.test.ts`, the `beforeAll` of the block `R1.1–R1.3 Every15Minutes schedule` (exactly one schedule) and its case `is the Every15Minutes schedule`; in `backend/test/unit/application/use-cases/CheckCourtAvailability.test.ts`, the S02 R6.3 case `for every date: fetches, then reads that court-day, then writes its changes, before the next date` (order across dates) and the S02 R6.9 case `returns the court ID, the 7 dates in order, all open slots fetched and the number of saves` (the result gains `slotsClosed`); S02 Property 5 in `CheckCourtAvailability.property.test.ts` (`Property 5 / R6.2, R6.3, R6.5, R6.9 a check covers the London week and matches the provider`: journal order and result fields); in `scripts/test/trigger-dev.test.ts`, the R19.13 case `filters each log group from 5 s before the invoke with its exact pattern` (the worker pattern) and the `courtChecked` log-line helper (gains `slotsClosed`); and in `backend/test/unit/entrypoints/engine/createWorkerHandler.test.ts`, the setup of every case (a `clock` dependency on each handler, and `slotsClosed` in `resultFor`).
10. THE App_Snapshots SHALL differ from `main` only in the Release_Window_Schedule, the Worker timeout, the Court_Check_Queue settings, the Worker policy, the Schedule_DLQ acknowledgement reason and `S3Key` lines.
11. THE Legacy_Stack SHALL keep polling unchanged, because S05 deploys no legacy stack.

### Requirement 14: Dev deploy and evidence (user-run)

**User Story:** As the owner, I want S05 deployed to dev with evidence of release-window runs and closed slots, so that
S06 builds on a polling path proven in AWS.

#### Acceptance Criteria

1. WHEN the User runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`, THE diff SHALL show no change to `TennisDev-Stateful` and, in `TennisDev-App`, only the Release_Window_Schedule, the Worker timeout, the Court_Check_Queue settings, the Worker's `dynamodb:UpdateItem` grant, and `Code.S3Key` on each function whose bundle imports a changed file, with no resource replaced.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/`, immediately after the Agent's `npm run build` and Verify_Command have passed, both stacks SHALL reach `UPDATE_COMPLETE` in eu-west-2, and the IAM approval prompt SHALL list only the Worker's `dynamodb:UpdateItem` as a broadened permission.
3. WHEN the first release window after the deploy has passed, THE Orchestrator log group SHALL hold `court checks queued` lines with `courtsQueued` 3 for the 22:00 and 22:05 London runs, and no line for 22:10, 22:20, 22:25, 22:35, 22:40, 22:50 or 22:55.
4. WHEN the release window of R14.3 has passed, THE Worker log group SHALL hold one `court checked` line per Court_Catalogue court for the 22:00 London run, each listing all 7 Check_Dates and a `slotsClosed` field, and THE Worker function's `AWS/Lambda` `Duration` metric SHALL report a Maximum of at most 20,000 milliseconds (10 seconds below the Worker's 30-second timeout) in every 60-second period from 22:00 to 22:50 London that evening, with each period's Maximum recorded in the deploy evidence.
5. WHEN a scheduled run after the deploy logs a `court checked` line with `slotsClosed` of 1 or more, THE deploy evidence SHALL record that line and one CourtAvailability item from that court's Check_Dates with `available` false and an `updatedAt` inside that run.
6. WHEN the User sends one Court_Check_Message for a court ID that isn't in the Court_Catalogue to the dev Court_Check_Queue, THE Court_Check_DLQ SHALL hold that message within 20 minutes, and the deploy evidence SHALL record the Worker's 5 `court check failed` lines for its message ID before the User purges the Court_Check_DLQ (R9.2 to R9.4).
7. WHEN the scheduled runs of the evidence window have finished, THE Failure_Queues SHALL each report `ApproximateNumberOfMessages` 0, apart from the message of R14.6 before its purge.
8. WHEN the User runs `aws-vault exec tennis -- npm run trigger:dev` after the deploy and after the purge of R14.6, THE Dev_Trigger SHALL exit with code 0.
9. THE deploy commands in this spec SHALL name only `TennisDev-Stateful` and `TennisDev-App`.

### Requirement 15: Documentation close-out

**User Story:** As a developer, I want the architecture docs to match what S05 built, so that S06 to S08 start from
accurate polling behaviour, timing and costs.

#### Acceptance Criteria

1. THE INFRASTRUCTURE.md SHALL describe as built: the Worker timeout in §5, the Release_Window_Schedule and the court-check queue values in §6.4 with the D29 problem marked resolved, the worker cost flag recomputed for parallel dates and 3 courts, the Worker's `dynamodb:UpdateItem` in §7, the Better load per run in §6.4 and §11, and the S05 deploy notes in §10, including the correction that at system log level `WARN` Lambda writes a `platform.report` record only for an invocation whose report status isn't success.
2. THE SOFTWARE_ARCHITECTURE.md SHALL describe `CheckCourtAvailability` as built in §5.1 and §6.4 (parallel dates, AP-03, Court_Check_Error, `slotsClosed`), the stale-message rule in §7, and SHALL no longer describe the `Pick` without `close` or the ignored `toClose`.
3. THE DATA_MODEL.md SHALL describe AP-03 as built, and its status line SHALL name S05.
4. THE README.md SHALL list the three polled courts, the Better requests per run and the Dev_Trigger's `slotsClosed` and `court check skipped` output.
5. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S05 as done and record its scope changes and hand-offs to S06 and S08.
6. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary SHALL be recorded in the final task.
