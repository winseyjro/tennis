# Requirements Document

## Introduction

S02 (`02-walking-skeleton`) builds the thinnest end-to-end slice of the target system in the dev stage. An EventBridge
Scheduler schedule in Europe/London time invokes the orchestrator Lambda, which queues one court-check message per
catalogue court. For each message, the worker Lambda fetches the next 7 London dates of Better availability for that
catalogue court (`highbury-tennis` or `tennis-court-outdoor`, D33), reads what CourtAvailability already holds (AP-01)
and writes only the slots that are new or changed (AP-02). The table's stream feeds the stream-handler Lambda, which logs every slot that opened. Nothing is
matched to users and no email is sent.

These requirements are derived from [design.md](./design.md); decision IDs (`Dn`) refer to its Decisions table.
Criterion IDs are written `R<n>.<m>` elsewhere (for example R7.3 is Requirement 7, criterion 3). S02 implements the
access patterns AP-01 and AP-02 only; AP-03 (closing a slot) is S05 scope (D3, D30).

Requirement 19 was added at the user's request after the close-out (D34): a root script, `npm run trigger:dev`, that
runs the dev pipeline once on demand and reports the result, in place of the manual `aws lambda invoke` used in task
13.3.

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/02-walking-skeleton`.
- **Backend**: the `backend` npm workspace, with source under `backend/src/`.
- **Court_Catalogue**: the `CourtCatalogue` built from `COURTS` in `backend/src/domain/courts/courts.ts`.
- **Court_Slot**: a `CourtSlot` domain entity: one court, one London date, one start time, with `isOpen`, `spaces`,
  `costPence` and `bookingUrl`.
- **Slot_Id**: a `SlotId` value: court ID, London date and `HH:mm` start time.
- **London_Date**: the `LondonDate` value object: a calendar date in Europe/London.
- **Slot_Change**: a `SlotChange` value: an optional `before` Court_Slot and an `after` Court_Slot.
- **Slot_Change_Detector**: the `SlotChangeDetector` domain service that compares stored and fetched slots for one
  court-day.
- **Court_Check_Message**: the Zod schema and type in `backend/src/application/ports/CourtCheckQueue.ts` for one
  court-check queue message body, `{ "courtId": "<id>" }`.
- **Queue_Court_Checks**: the `QueueCourtChecks` use case.
- **Check_Court_Availability**: the `CheckCourtAvailability` use case.
- **Slot_Repository**: any implementation of the `SlotRepository` port: `DynamoSlotRepository` (adapter) or
  `InMemorySlotRepository` (test fake).
- **Court_Availability_Mapper**: the functions `toItem`, `toDomain` and `ttlFor` in
  `backend/src/adapters/dynamodb/court-availability/courtAvailabilityMapper.ts`.
- **Court_Availability_Item**: the Zod schema for a stored CourtAvailability item (DATA_MODEL.md §3.3).
- **Stream_Decoder**: the function `decodeSlotChange` in `backend/src/adapters/dynamodb/streams/decodeSlotChange.ts`.
- **Better_Api_Client**: the `BetterApiClient` adapter class that calls the Better times endpoint.
- **Better_Provider**: the `BetterProvider` adapter class that turns Better responses into Court_Slots.
- **Sqs_Court_Check_Queue**: the `SqsCourtCheckQueue` adapter class.
- **Env_Config**: the module `backend/src/config/env.ts`.
- **Orchestrator**, **Worker**, **Stream_Handler**: the three Lambda functions `Orchestrator`, `Worker` and
  `StreamHandler`, and their handler code under `backend/src/entrypoints/engine/`.
- **Schedule**: the EventBridge Scheduler schedule `Every15Minutes`.
- **Court_Check_Queue**: the SQS queue `CourtCheckQueue`; **Court_Check_DLQ**: its dead-letter queue `CourtCheckDlq`.
- **Schedule_DLQ**: the SQS queue `ScheduleDlq`; **Stream_Failure_Queue**: the SQS queue `StreamHandlerFailures`.
- **Failure_Queues**: Court_Check_DLQ, Schedule_DLQ and Stream_Failure_Queue.
- **CourtAvailability_Table**: the DynamoDB table with construct ID `CourtAvailability`.
- **Data_Tables**: the `DataTables` construct in `StatefulStack`.
- **Notification_Engine**: the `NotificationEngine` construct in `AppStack`.
- **Infrastructure_App**: the CDK app in the `infrastructure/` workspace.
- **TennisFunction**: the shared Lambda construct in `infrastructure/lib/constructs/TennisFunction.ts`.
- **Bundle_Test**: `infrastructure/test/bundles.test.ts`.
- **Nag_Checks**: the cdk-nag v3 `AwsSolutionsChecks` plugin registered by `buildApp`.
- **RequireRetention_Aspect**: the S01 aspect in `infrastructure/lib/aspects/RequireRetention.ts`.
- **Verify_Command**: `npm run verify` (S01), with its eight steps.
- **Credential-free environment**: as defined in 01-foundation requirements: no AWS credential variables, config and
  credentials files pointing at a non-existent path, `AWS_EC2_METADATA_DISABLED=true`.
- **DynamoDB_Local**: the `amazon/dynamodb-local` container that the integration Jest project starts.
- **Legacy_App**: the code under `legacy/`.
- **Dev_Trigger**: the script `scripts/trigger-dev.ts`, run by the root script `npm run trigger:dev` (D34).
- **Command_Runner**: the injectable function through which the Dev_Trigger runs the AWS CLI executable `aws`; unit
  tests replace it with a recording fake.
- **Dev_Resources**: the seven `TennisDev-App` resources the Dev_Trigger looks up: the Orchestrator function, the
  Orchestrator, Worker and Stream_Handler log groups, and the three Failure_Queues.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile or the live Better API.
- **Agent**: the Kiro task agent that implements this spec.

## Requirements

### Requirement 1: Polling schedule

**User Story:** As the project owner, I want availability checks to start on a London-time schedule, so that polling
follows the hours people book courts, including across clock changes.

#### Acceptance Criteria

1. THE Notification_Engine SHALL define the Schedule with the expression `cron(0/15 7-21,23 * * ? *)`, the time zone `Europe/London` and the flexible time window mode `OFF`.
2. WHEN the Schedule fires, THE Schedule SHALL invoke the Orchestrator with the input `{"scheduledTime": "<aws.scheduler.scheduled-time>"}`.
3. IF the Schedule cannot invoke the Orchestrator, THEN THE Schedule SHALL retry at most 2 times with a maximum event age of 600 seconds and then send the event to the Schedule_DLQ.
4. THE Notification_Engine SHALL set the Orchestrator's asynchronous-invocation maximum retry attempts to 0.
5. THE Notification_Engine SHALL give the Schedule an IAM role whose trust policy allows only `scheduler.amazonaws.com` with `aws:SourceAccount` and `aws:SourceArn` conditions, and whose policy allows only invoking the Orchestrator and sending messages to the Schedule_DLQ.

### Requirement 2: Queue one check per court

**User Story:** As the project owner, I want each scheduled run to queue one check per court, so that each court is
checked independently and retried on its own.

#### Acceptance Criteria

1. WHEN the Orchestrator receives an event whose `scheduledTime` is an ISO 8601 timestamp, THE Queue_Court_Checks use case SHALL send exactly one Court_Check_Message to the Court_Check_Queue for each court in the Court_Catalogue.
2. THE Sqs_Court_Check_Queue SHALL send messages in `SendMessageBatch` calls of at most 10 entries, each with a body that parses with Court_Check_Message to the queued court's ID and no message attributes.
3. WHEN Queue_Court_Checks completes, THE Orchestrator SHALL log `court checks queued` at info level with `scheduledTime` and `courtsQueued`, and SHALL return `{ courtsQueued }` equal to the number of courts in the Court_Catalogue.
4. IF the Orchestrator event has no `scheduledTime` or its `scheduledTime` is not an ISO 8601 timestamp, THEN THE Orchestrator SHALL throw a validation error and send no message.
5. IF a `SendMessageBatch` response lists any failed entry, THEN THE Sqs_Court_Check_Queue SHALL throw a `CourtCheckQueueError` that lists every failed entry.
6. IF a message body has an empty `courtId` or any field other than `courtId`, THEN THE Court_Check_Message schema SHALL reject the body.

### Requirement 3: Court catalogue and slot values

**User Story:** As a developer, I want courts and slots to be validated value types, so that bad identifiers and
prices fail where they enter the system.

#### Acceptance Criteria

1. THE Court_Catalogue SHALL contain exactly two courts, in this order: `highbury-tennis`, with Better venue slug `islington-tennis-centre` and activity slug `highbury-tennis`, and `tennis-court-outdoor`, with Better venue slug `islington-tennis-centre` and activity slug `tennis-court-outdoor` (D1, amended by D33).
2. IF `CourtCatalogue.get` is called with a court ID that is not in the Court_Catalogue, THEN THE Court_Catalogue SHALL throw a `ValidationError` whose message names that court ID.
3. IF a `CourtCatalogue` is constructed with two courts that share a court ID, THEN THE `CourtCatalogue` constructor SHALL throw a `ValidationError`.
4. IF `CourtId.of` receives a value that is not 1 to 64 characters of lowercase letters, digits and hyphens, THEN `CourtId.of` SHALL throw a `ValidationError`.
5. IF `CourtSlot.create` receives a start time outside `00:00`–`23:59` in `HH:mm` form, a `spaces` or `costPence` value that is negative or not an integer, or a `bookingUrl` that is not an `https://` URL, THEN `CourtSlot.create` SHALL throw a `ValidationError`.
6. THE Slot_Id SHALL format as `<courtId>#<YYYY-MM-DD>#<HH:mm>`, for example `highbury-tennis#2026-12-27#10:00`.

### Requirement 4: London dates

**User Story:** As the project owner, I want "the next 7 days" to mean London calendar days, so that the checked dates
are right late in the evening and on clock-change days.

#### Acceptance Criteria

1. IF `LondonDate.parse` receives a string that is not strict `YYYY-MM-DD` or names a date that does not exist in the calendar, THEN `LondonDate.parse` SHALL throw a `ValidationError`.
2. WHEN `LondonDate.today` is given an instant, THE London_Date SHALL equal the Europe/London calendar date of that instant, including on the March and October clock-change days.
3. WHEN `next(n)` is called on a London_Date with `n` of at least 1, THE London_Date SHALL return `n` dates, starting with itself, each exactly one calendar day after the previous.

### Requirement 5: Better availability

**User Story:** As the project owner, I want the Better times endpoint read the same way the live system reads it, so
that the new path sees the same bookable slots.

#### Acceptance Criteria

1. WHEN the Better_Provider fetches availability for a court and a London_Date, THE Better_Api_Client SHALL send one GET request to `https://better-admin.org.uk/api/activities/venue/{venueSlug}/activity/{activitySlug}/v2/times?date=YYYY-MM-DD` with the `Accept`, `Origin`, `Referer` and `User-Agent` header values of the legacy Better client.
2. WHEN Better returns a valid times response, THE Better_Provider SHALL return one open Court_Slot for each entry with status `BOOK` and `spaces` greater than 0, with the start time from `starts_at.format_24_hour`, the same `spaces`, `costPence` from the formatted price and `bookingUrl` `https://bookings.better.org.uk/location/{venueSlug}/{activitySlug}/{YYYY-MM-DD}/by-time`, and SHALL return no other slot.
3. WHEN Better returns a 2xx response with an empty `data` list, THE Better_Provider SHALL return zero slots.
4. IF Better returns a non-2xx status other than the date-error 422 of criterion 8 (including a 422 without that date error), the request fails at the network level, or no response arrives within 10 seconds, THEN THE Better_Api_Client SHALL throw a `BetterApiError` whose message names the requested date and, for a non-2xx response, the HTTP status.
5. IF the Better response body fails the Better times schema, or an entry's `date` differs from the requested date, THEN THE Better_Api_Client SHALL throw a `BetterApiError` whose message names the requested date and the failing field.
6. IF an entry with status `BOOK` and `spaces` greater than 0 has a price that is not `£` followed by pounds and exactly two pence digits, THEN THE Better_Provider SHALL throw a `ValidationError`.
7. WHEN the Better_Provider parses the recorded fixture `times-highbury-tennis-2026-11-12.json`, THE Better_Provider SHALL return 6 open slots priced 1285 pence, including 13:00 and 18:00 and excluding the `FULL` 16:00 slot.
8. WHEN Better responds with HTTP 422 and a JSON body whose `errors.date` is a non-empty list of strings (an unreleased date, D32), THE Better_Provider SHALL return zero slots for that date, without a `BetterApiError` and without a log line.

### Requirement 6: Check a court's next 7 days

**User Story:** As the project owner, I want each court check to store the next week of open slots and write only what
changed, so that the table is current and the stream carries only real changes.

#### Acceptance Criteria

1. WHEN the Schedule fires, THE Notification_Engine SHALL write the open slots of every Court_Catalogue court for the 7 London dates starting with the current London date to the CourtAvailability_Table.
2. WHEN Check_Court_Availability runs for a court, THE Check_Court_Availability use case SHALL fetch availability for the dates `LondonDate.today(clock.now()).next(7)`, one date after another in date order, passing the Court_Catalogue court to the booking provider.
3. WHEN the slots for one date have been fetched, THE Check_Court_Availability use case SHALL read the stored slots for that court-day with AP-01 before writing any slot for that date.
4. THE Slot_Change_Detector SHALL return as `toWrite` exactly the fetched slots that have no stored slot with the same Slot_Id or whose `isOpen`, `spaces` or `costPence` differs from the stored slot, each once, in fetched order.
5. WHEN `toWrite` for a date is non-empty, THE Check_Court_Availability use case SHALL save each `toWrite` slot with AP-02, using `clock.now()` as the write time, and SHALL save no other slot.
6. IF the fetched slots for one court-day repeat a Slot_Id, THEN THE Slot_Change_Detector SHALL throw a `ValidationError`.
7. IF the booking provider or the Slot_Repository throws for any date, THEN THE Check_Court_Availability use case SHALL stop and rethrow the error, leaving slots already saved for earlier dates in place.
8. IF the court ID is not in the Court_Catalogue, THEN THE Check_Court_Availability use case SHALL throw a `ValidationError` before calling the booking provider.
9. WHEN Check_Court_Availability completes, THE Check_Court_Availability use case SHALL return the court ID, the 7 dates checked in order, `slotsFetched` equal to the number of open slots the provider returned and `slotsWritten` equal to the number of AP-02 saves.

### Requirement 7: CourtAvailability persistence (AP-01, AP-02)

**User Story:** As a developer, I want one stored shape for court slots behind a repository port, so that later specs
read and write slots without knowing DynamoDB attribute names.

#### Acceptance Criteria

1. WHEN `save(slot, at)` is called, THE Slot_Repository SHALL write the slot with AP-02 as one `PutItem` without a condition expression, with exactly the attributes `courtDate`, `startTime`, `courtId`, `date`, `available`, `spaces`, `cost`, `bookingUrl`, `ttl` and `updatedAt`.
2. THE Court_Availability_Mapper SHALL set `courtDate` to `<courtId>#<YYYY-MM-DD>`, `startTime` to the `HH:mm` start time, `available` to `isOpen`, `cost` to `costPence / 100` in pounds, `ttl` to the epoch seconds of UTC midnight at the start of the slot date plus 7 days, and `updatedAt` to the write time in ISO 8601 UTC.
3. WHEN `listForCourtDay(courtId, date)` is called, THE Slot_Repository SHALL read with AP-01 as one `Query` on `courtDate = <courtId>#<YYYY-MM-DD>`, following every result page, and SHALL return every stored slot of that court-day and no slot of any other court-day.
4. WHEN `save` is called for a Slot_Id that is already stored, THE Slot_Repository SHALL replace the stored slot, so that `listForCourtDay` returns the last saved state.
5. THE Court_Availability_Mapper SHALL map every item produced by `toItem` back with `toDomain` to a Court_Slot equal to the original slot.
6. IF an item read with AP-01 fails the Court_Availability_Item schema, including an item with an attribute the schema does not list, THEN THE Slot_Repository SHALL throw a `ValidationError` that names the item key and the failing fields.
7. THE `InMemorySlotRepository` and the `DynamoSlotRepository` SHALL both pass the shared slot-repository contract suite, the `DynamoSlotRepository` against DynamoDB_Local.

### Requirement 8: Worker message handling

**User Story:** As the project owner, I want the worker to report each failed court check on its own, so that SQS
retries exactly the checks that failed.

#### Acceptance Criteria

1. WHEN the Worker receives an SQS record whose body parses as a Court_Check_Message, THE Worker SHALL run Check_Court_Availability for that court ID.
2. WHEN Check_Court_Availability completes for a record, THE Worker SHALL log `court checked` at info level with `courtId`, `dates`, `slotsFetched` and `slotsWritten`.
3. IF a record body is not JSON or fails Court_Check_Message, or Check_Court_Availability throws, THEN THE Worker SHALL log `court check failed` at error level with the SQS message ID and the error name and message, and SHALL report that record in `batchItemFailures`.
4. WHEN every record in a batch succeeds, THE Worker SHALL return an empty `batchItemFailures` list.

### Requirement 9: Log opened slots from the stream

**User Story:** As the project owner, I want every newly opened slot to appear in the stream-handler's log, so that I
can see the stream path works before matching and email exist.

#### Acceptance Criteria

1. WHEN a new open slot is written to the CourtAvailability_Table, THE Stream_Handler SHALL log `slot opened` with `eventName` `INSERT` for that slot.
2. WHEN the Stream_Handler receives an `INSERT` or `MODIFY` record whose decoded Slot_Change opens a slot, THE Stream_Handler SHALL log `slot opened` at info level with `courtId`, `date`, `startTime`, `spaces`, `costPence` and `eventName`.
3. WHEN the Stream_Handler receives a `MODIFY` record whose decoded Slot_Change does not open a slot, THE Stream_Handler SHALL complete the record without a `slot opened` log line and without a failure.
4. WHEN the Stream_Handler receives a `REMOVE` record, THE Stream_Decoder SHALL return no Slot_Change, and THE Stream_Handler SHALL complete the record without a log line and without a failure.
5. IF a stream record has no `NewImage`, or its `NewImage` or `OldImage` fails the Court_Availability_Item schema, THEN THE Stream_Handler SHALL report that record in `batchItemFailures` and SHALL still process the other records in the batch.
6. THE Stream_Decoder SHALL decode `NewImage` and `OldImage` with the same Court_Availability_Item schema and Court_Availability_Mapper as the Slot_Repository, so that a record built from `toItem(before)` and `toItem(after)` decodes to Court_Slots equal to `before` and `after`.
7. THE Slot_Change SHALL report that it opens a slot exactly when `after` is open and `before` is absent or not open.

### Requirement 10: Configuration, composition and code layout

**User Story:** As a developer, I want the first real code to fix the patterns later specs copy, so that every Lambda
is built and tested the same way.

#### Acceptance Criteria

1. THE Env_Config SHALL be the only module under `backend/src/` that reads `process.env`, and THE ESLint configuration SHALL report an error for a `process.env` reference in any other file under `backend/src/`.
2. IF a function's required environment variable is missing or empty when its composition builder runs, THEN THE Env_Config SHALL throw a validation error that names the variable.
3. THE Backend SHALL provide, for each of the Orchestrator, Worker and Stream_Handler, an entry file under `backend/src/entrypoints/engine/` that only wires a `create<Name>Handler` factory to its composition builder and the shared logger, and a factory module that receives its use case or decoder and a log sink as arguments.
4. THE Backend SHALL define the Court_Check_Message schema once, in `backend/src/application/ports/CourtCheckQueue.ts`, and both the Sqs_Court_Check_Queue and the Worker SHALL use that definition.
5. THE Backend SHALL import `@aws-lambda-powertools/logger` only from `backend/src/entrypoints/shared/observability.ts`.
6. THE Backend SHALL pass the layer rules in `.dependency-cruiser.cjs` with the Stream_Handler's import of `adapters/dynamodb/streams/` as the only import from `entrypoints/` into `adapters/`.
7. THE Backend `package.json` SHALL declare exactly the runtime dependencies `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/util-dynamodb`, `@aws-sdk/client-sqs`, `@aws-lambda-powertools/logger`, `@aws-lambda-powertools/batch` and `zod`, each with an exact version, and THE root `package.json` SHALL add only `@types/aws-lambda` and `fast-check` as exact-version devDependencies.

### Requirement 11: CourtAvailability table infrastructure

**User Story:** As the project owner, I want the CourtAvailability table created once with its final settings, so that
later specs add to it without replacing it.

#### Acceptance Criteria

1. THE Data_Tables construct SHALL create the CourtAvailability_Table as a `TableV2` with partition key `courtDate` (string), sort key `startTime` (string), stream view type `NEW_AND_OLD_IMAGES`, TTL attribute `ttl`, on-demand billing, an AWS-owned encryption key, point-in-time recovery off and no table name.
2. WHERE the stage's `retainData` is `true`, THE Data_Tables construct SHALL set the CourtAvailability_Table's deletion policy and update-replace policy to `Retain` and turn deletion protection on.
3. WHERE the stage's `retainData` is `false`, THE Data_Tables construct SHALL set the CourtAvailability_Table's deletion policy and update-replace policy to `Delete` and leave deletion protection off.
4. THE Infrastructure_App SHALL keep the CourtAvailability_Table's logical ID equal to the value captured on first synthesis, checked by a test.
5. THE Infrastructure_App SHALL pass the CourtAvailability_Table from `StatefulStack` to `AppStack` through typed stack props, with no `Fn::ImportValue` in `AppStack` and a stack dependency from `AppStack` on `StatefulStack` only.
6. THE CourtAvailability_Table's key schema, attribute definitions and stream view type SHALL equal those in `backend/test/fixtures/tables/court-availability.json`, the fixture from which the integration tests create their tables.

### Requirement 12: Notification engine infrastructure

**User Story:** As the project owner, I want the functions, queues and event sources built with the agreed settings and
least-privilege grants, so that the dev deploy matches what INFRASTRUCTURE.md describes.

#### Acceptance Criteria

1. THE Notification_Engine SHALL create the Orchestrator, Worker and Stream_Handler as TennisFunctions with entries `engine/orchestrator`, `engine/worker` and `engine/stream-handler`, timeouts of 10, 180 and 10 seconds, and the environment variables `COURT_CHECK_QUEUE_URL` (Orchestrator only) and `COURT_AVAILABILITY_TABLE` (Worker only) in addition to the TennisFunction defaults.
2. THE Notification_Engine SHALL create the Court_Check_Queue with a visibility timeout of 1,080 seconds (at least 6 times the Worker timeout), a retention period of 1 hour and a redrive policy to the Court_Check_DLQ with `maxReceiveCount` 5.
3. THE Notification_Engine SHALL create the Court_Check_DLQ, Schedule_DLQ and Stream_Failure_Queue with a retention period of 14 days, and SHALL give all four queues SQS-managed server-side encryption and a queue policy that denies requests without TLS.
4. THE Notification_Engine SHALL connect the Court_Check_Queue to the Worker with batch size 1, `ReportBatchItemFailures` and a maximum concurrency of 2.
5. THE Notification_Engine SHALL connect the CourtAvailability_Table stream to the Stream_Handler with a filter that passes only `INSERT` and `MODIFY` records whose `NewImage.available` is `true` (DATA_MODEL.md §5), starting position `LATEST`, batch size 100, bisect on error, `ReportBatchItemFailures`, 2 retry attempts, a maximum record age of 3,600 seconds, parallelisation factor 1 and the Stream_Failure_Queue as the on-failure destination.
6. THE Notification_Engine SHALL grant the Orchestrator only `SendMessage` on the Court_Check_Queue, the Worker only `dynamodb:Query` and `dynamodb:PutItem` on the CourtAvailability_Table ARN (no index ARN) plus the queue-consume actions of its event source, and the Stream_Handler only stream-read actions and `SendMessage` on the Stream_Failure_Queue, with no table read.
7. THE Notification_Engine and the Data_Tables construct SHALL set no physical name: no `TableName`, `QueueName`, `FunctionName` or schedule `Name`.
8. THE Notification_Engine SHALL use the construct IDs `Orchestrator`, `Worker`, `StreamHandler`, `CourtCheckQueue`, `CourtCheckDlq`, `ScheduleDlq`, `StreamHandlerFailures` and `Every15Minutes`.

### Requirement 13: Compliance checks and verify

**User Story:** As the project owner, I want the new resources to pass the same synthesis checks as the empty stacks,
so that nothing non-compliant reaches the dev account.

#### Acceptance Criteria

1. WHEN `npx cdk synth --strict` runs in the `infrastructure/` workspace in a credential-free environment, THE Infrastructure_App SHALL synthesise all five stacks and exit with code 0.
2. THE Infrastructure_App SHALL produce no unacknowledged Nag_Checks finding, and its acknowledgements SHALL be exactly the S01 TennisFunction acknowledgements plus those listed in D23 (`AwsSolutions-DDB3` on the CourtAvailability_Table, `AwsSolutions-SQS3` on the Schedule_DLQ and the Stream_Failure_Queue, `AwsSolutions-IAM5` for the Stream_Handler's `Resource::*` and the Schedule role's Orchestrator `:*` resource), each on the construct that produces it with a non-empty reason.
3. THE Infrastructure_App SHALL produce no RequireRetention_Aspect error annotation in any stack.
4. WHEN the Verify_Command runs on the finished spec, THE Verify_Command SHALL report all eight steps as passed.

### Requirement 14: Bundles load in Node

**User Story:** As a developer, I want proof that each built Lambda bundle loads in Node before it is deployed, so that
the ESM bundling question deferred from S01 is settled by evidence.

#### Acceptance Criteria

1. WHEN the Bundle_Test imports each function's synthesised `index.mjs` in a child Node process with its environment variables set to dummy values, THE Bundle_Test SHALL confirm that the module loads and exports a `handler` function.
2. WHEN the Bundle_Test invokes the Stream_Handler bundle with the `INSERT` stream fixture, THE Stream_Handler bundle SHALL return `{ "batchItemFailures": [] }` without calling AWS.
3. WHERE a bundle fails to load with "Dynamic require of … is not supported", THE TennisFunction SHALL add the `createRequire` banner from INFRASTRUCTURE.md §12 item 2 to its bundling options, and `TennisFunction.test.ts` SHALL assert the banner.
4. THE Bundle_Test SHALL build every bundle with the local esbuild, with no Docker bundling.

### Requirement 15: Test isolation and fixtures

**User Story:** As a developer, I want the test suites to run without the live Better API or AWS, so that they are
repeatable and can't touch real resources.

#### Acceptance Criteria

1. THE unit and integration test suites SHALL send no request to the live Better API or to any AWS endpoint.
2. WHEN the integration Jest project starts, THE integration global setup SHALL start DynamoDB_Local from an exact image tag with its port bound to `127.0.0.1`, and THE integration global teardown SHALL stop that container.
3. THE integration tests SHALL create DynamoDB clients with the DynamoDB_Local endpoint and fixed fake credentials, and each test file SHALL create its own uniquely named table.
4. THE recorded Better fixture SHALL contain only the response body of the 2026-11-12 `highbury-tennis` times request from the HAR, with no request headers, cookies or other entries.
5. THE recorded 422 fixture `times-not-viewable-422.json` SHALL contain only the response body of the task 13.1 live check for an unreleased date, with no headers.

### Requirement 16: Must not change

**User Story:** As the project owner, I want S02 to leave the live system and S01's foundations alone, so that the
skeleton adds a path without breaking what already works.

#### Acceptance Criteria

1. THE Repository SHALL show no change under `legacy/` (`git diff --stat -- legacy/` is empty).
2. THE TennisFunction defaults SHALL stay as in S01, so that `TennisFunction.test.ts` passes unchanged or with only the banner assertion from criterion 14.3 added.
3. THE files `infrastructure/lib/aspects/RequireRetention.ts`, `infrastructure/cdk.json`, `.dependency-cruiser.cjs` and the step list in `scripts/verify.ts`, and the cdk-nag registration in `buildApp`, SHALL stay unchanged, and their S01 tests SHALL pass unchanged.
4. THE existing S01 test cases SHALL stay unchanged and passing, except the three listed in D26: the `app.test.ts` metadata-only check becomes an exact per-stack resource-type list, the five stack snapshots are regenerated, and the `workspace.test.ts` check for no production source under `backend/src` is removed.
5. THE Repository SHALL show no change to `docs/reference/`, `har/`, root `SPEC.md` or root `ARCHITECTURE.md`.

### Requirement 17: Dev deploy and evidence (user-run)

**User Story:** As the project owner, I want the skeleton deployed to dev with evidence that one scheduled run worked,
so that every later spec builds on a path proven in AWS.

#### Acceptance Criteria

1. WHEN the User runs the unreleased 7th date `curl` check against the Better times endpoint before 22:00 London time, THE deploy task SHALL record the HTTP status, whether the body holds a `data` list and whether that list is empty.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/` after the Agent's `npm run build` and Verify_Command have passed, THE stacks `TennisDev-Stateful` and `TennisDev-App` SHALL reach a `*_COMPLETE` state in eu-west-2.
3. WHEN the first scheduled run after the deploy has finished, THE Orchestrator log group SHALL hold a `court checks queued` line with `courtsQueued` 2, and THE Worker log group SHALL hold a `court checked` line for each of `highbury-tennis` and `tennis-court-outdoor` (D33).
4. WHEN the first scheduled run after the deploy has finished, THE CourtAvailability_Table SHALL hold items for at least one Court_Catalogue court on the current London date, each with exactly the DATA_MODEL.md §3.3 attributes (D33: `tennis-court-outdoor` was added because `highbury-tennis` listed no sessions).
5. WHEN the first scheduled run after the deploy has finished, THE Stream_Handler log group SHALL hold at least one `slot opened` line with `eventName` `INSERT` that matches an item from criterion 17.4.
6. WHEN the first scheduled run after the deploy starts before 22:00 London time, THE Worker log group SHALL hold no `court check failed` line for that run, and each of its `court checked` lines SHALL list all 7 dates, because the unreleased 7th date's 422 date error (criterion 17.1, R5.8) counts as zero slots.
7. WHEN the first scheduled run after the deploy has finished, THE Failure_Queues SHALL each report `ApproximateNumberOfMessages` 0.
8. THE deploy commands in this spec SHALL name only the stacks `TennisDev-Stateful` and `TennisDev-App`.

### Requirement 18: Documentation close-out

**User Story:** As a developer, I want the architecture docs to match what S02 built, so that the next spec starts
from accurate patterns.

#### Acceptance Criteria

1. THE SOFTWARE_ARCHITECTURE.md SHALL describe the port signatures `fetchAvailability(court, date)` and `save(slot, at)` (D6), the entry file and factory split (D8), the location of message contracts next to their ports (D7), and `config/` as the only reader of `process.env` (D10).
2. THE INFRASTRUCTURE.md SHALL record the §12 items 2, 4, 5, 10 and 12 findings, the §5 banner result (D24), the new §8 acknowledgements and their reasons (D23), the §6.4 note that a failing court-check message expires before reaching the DLQ (D29), and the §11 SQS polling cost note.
3. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S02 as done and SHALL record the scope changes, including the D29 queue fix and the D30 stale-slot limitation handed to S05/S08 and the D31 7th date result.
4. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary SHALL be recorded in the final task.

### Requirement 19: On-demand dev trigger

**User Story:** As the project owner, I want one command that runs the dev pipeline outside the schedule and tells me
whether it worked, so that I can test a change in dev without waiting for the next quarter-hour or assembling
`aws lambda invoke` and log queries by hand.

#### Acceptance Criteria

1. THE root `package.json` SHALL define the script `trigger:dev` with the command `tsx scripts/trigger-dev.ts`.
2. THE Dev_Trigger SHALL run every AWS command as the `aws` executable through the Command_Runner, with an argument list, no shell, the inherited environment plus `AWS_PAGER` set to an empty string, and no `aws-vault` call, `--profile` option or credential variable of its own.
3. THE Dev_Trigger SHALL pass `--region eu-west-2` to every AWS command it runs and `--stack-name TennisDev-App` to its `describe-stack-resources` command.
4. IF the Dev_Trigger is started with any argument other than one `--wait <seconds>` pair, THEN THE Dev_Trigger SHALL print its usage, exit with code 2 and run no AWS command.
5. IF the `--wait` value is not an integer from 0 to 600, THEN THE Dev_Trigger SHALL print an error that names the value, exit with code 2 and run no AWS command.
6. WHEN the Dev_Trigger starts with valid arguments, THE Dev_Trigger SHALL run `aws sts get-caller-identity` before any other AWS command.
7. IF `aws sts get-caller-identity` fails, or returns an account other than `711801599713`, THEN THE Dev_Trigger SHALL print the returned account or the error, exit with code 2 and run no other AWS command.
8. WHEN the caller account is `711801599713`, THE Dev_Trigger SHALL resolve the Dev_Resources from the `describe-stack-resources` output by the exact logical IDs and resource types listed in the design's dev trigger resource table.
9. IF the `describe-stack-resources` command fails, or any Dev_Resource is missing from its output or listed more than once, THEN THE Dev_Trigger SHALL print the error or the resource's name, exit with code 2 and invoke no function.
10. WHEN the Dev_Resources are resolved, THE Dev_Trigger SHALL invoke the Orchestrator once with invocation type `RequestResponse` and the payload `{"scheduledTime":"<YYYY-MM-DDTHH:mm:ssZ>"}`, whose time is the current UTC time truncated to whole seconds, and SHALL print the returned `courtsQueued`.
11. IF the invoke command exits with a non-zero code, the invoke result has a `FunctionError`, or the response payload is not an object with a non-negative integer `courtsQueued`, THEN THE Dev_Trigger SHALL print the error and the response payload, exit with code 1 and read no log group or queue.
12. WHEN the invoke succeeds, THE Dev_Trigger SHALL wait the `--wait` number of seconds, or 30 seconds when `--wait` is not given, before reading any log group or queue.
13. WHEN the wait ends, THE Dev_Trigger SHALL print a summary that contains the Orchestrator `court checks queued` line whose `scheduledTime` equals the invoke payload's; every Worker `court checked` line with its `courtId`, `slotsFetched` and `slotsWritten`; every Worker `court check failed` line with its `messageId` and the error name and message; the number of Stream_Handler `slot opened` lines; and the `ApproximateNumberOfMessages` of each Failure_Queue, where the Worker and Stream_Handler lines are those timestamped no earlier than 5 seconds before the invoke started.
14. IF the number of Worker lines in the summary differs from `courtsQueued`, THEN THE Dev_Trigger SHALL print a warning that gives both numbers, and SHALL keep the exit code that criteria 15 and 16 give.
15. IF the summary holds any `court check failed` line, or any Failure_Queue with `ApproximateNumberOfMessages` above 0, THEN THE Dev_Trigger SHALL exit with code 1.
16. WHEN the summary holds no `court check failed` line and every Failure_Queue reports `ApproximateNumberOfMessages` 0, THE Dev_Trigger SHALL exit with code 0.
17. IF a `filter-log-events` or `get-queue-attributes` command fails, or returns output the Dev_Trigger cannot parse, THEN THE Dev_Trigger SHALL print the command and its error and exit with code 2.
18. THE Dev_Trigger SHALL invoke the Orchestrator at most once per run, so that one run causes at most 14 Better requests (2 courts × 7 dates).
19. WHEN `scripts/trigger-dev.ts` is imported by another module, THE Dev_Trigger SHALL start no run; only running the file as the entry script starts a run.
20. THE Dev_Trigger unit tests SHALL run in the root `unit` Jest project with a fake Command_Runner and send no request to AWS, and THE Verify_Command step list and the R10.7 dependency lists SHALL stay unchanged.
21. THE Dev_Trigger's account ID and region SHALL equal `ACCOUNT_ID` and `REGION` in `infrastructure/lib/config.ts`, and each Dev_Resource logical ID SHALL appear with its resource type in the `TennisDev-App` template snapshot, both checked by unit tests.
22. WHEN the User runs `aws-vault exec tennis -- npm run trigger:dev` from the repository root against the deployed dev stacks, THE Dev_Trigger SHALL print `courtsQueued` 2 and a `court checked` line for each of `highbury-tennis` and `tennis-court-outdoor`, and SHALL exit with code 0.
23. THE README root-scripts table and INFRASTRUCTURE.md §10 SHALL describe `npm run trigger:dev`, its fixed dev target and its exit codes, and THE SPEC_IMPLEMENTATION_PLAN.md S02 scope-changes row SHALL name `npm run trigger:dev` in place of the manual `aws lambda invoke` command.
