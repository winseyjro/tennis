# Implementation Plan: 02-walking-skeleton

## Overview

S02 is built in TypeScript (strict), inside out: dependencies and lint rule first, then the domain, the application
ports and use cases with fakes, the adapters (DynamoDB with DynamoDB Local, stream decoding, Better, SQS), then config,
composition and the three entrypoints. The infrastructure follows: `DataTables` in `StatefulStack`, `NotificationEngine`
in `AppStack`, and the bundle test that settles the `createRequire` question. A checkpoint runs `npm run verify`, the
user deploys to dev and records the evidence, and the last task folds the decisions back into the docs.

Each implementation sub-task is preceded by a sub-task that writes the failing tests for it. Both are done by the
normal task agent, because S00's `test-author` agent is deferred (D27). Tests are named by criterion and access
pattern, for example `describe("R6.4 / AP-02 writes only new or changed slots", ...)`. Steps marked **USER-RUN** need
the `tennis` aws-vault profile or the live Better API: the user runs the command and pastes the output, and the agent
only prepares the command and checks the evidence. The agent never runs `aws-vault exec`, never calls the live Better
API and never deploys `TennisProd-*` or `TennisAccount`.

## Tasks

- [ ] 1. Add the runtime dependencies and the `process.env` lint rule
  - [ ] 1.1 Write failing tests for the dependency list and the lint rule
    - Extend `scripts/test/workspace.test.ts`: `backend/package.json` declares exactly the seven D16 runtime dependencies with exact versions; the root adds only `@types/aws-lambda` and `fast-check` as exact devDependencies (R10.7)
    - Remove the S01 check "has no production source files under backend/src" (D26); change no other S01 test case
    - Extend `scripts/test/lint.test.ts`: `calculateConfigForFile` shows `no-restricted-properties` for `process.env` as an error for `backend/src/domain/x.ts` and `backend/src/entrypoints/x.ts`, and not for `backend/src/config/env.ts` (R10.1)
    - _Requirements: 10.1, 10.7, 16.4_
  - [ ] 1.2 Install the dependencies and add the lint rule
    - `npm install --save-exact` the D16 versions in `backend` (`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/util-dynamodb`, `@aws-sdk/client-sqs`, `@aws-lambda-powertools/logger`, `@aws-lambda-powertools/batch`, `zod`) and at the root (`@types/aws-lambda`, `fast-check`); pick SDK versions that `lib-dynamodb`'s peer range accepts and record them here
    - Add the `no-restricted-properties` rule to `eslint.config.mjs` for `backend/src/**` except `backend/src/config/**`
    - Add `aws-lambda` to the `types` of `backend/tsconfig.json` only if the type imports need it
    - Run `npm audit` and record the result (no high or critical allowed, R13.4)
    - _Requirements: 10.1, 10.7_

- [ ] 2. Build the court and date domain values
  - [ ] 2.1 Write failing tests for errors, `CourtId`, `Court`, `CourtCatalogue` and `LondonDate`
    - `backend/test/unit/domain/` mirrors `src`: `CourtId.of` valid and invalid values; `CourtCatalogue` duplicate IDs, `get` of an unknown ID names it, `all()`; `COURTS` is exactly `highbury-tennis` with venue `islington-tennis-centre` / `highbury-tennis`
    - `LondonDate.parse` rejects `2026-02-30`, `2026-2-1`, `2026-13-01` and non-dates; `today` at instants either side of midnight UTC in BST and GMT and on both 2026 clock-change days; `next(7)`; `plusDays` across month and year ends
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 4.1, 4.2, 4.3_
  - [ ] 2.2 Implement `domain/shared/{errors,LondonDate}.ts` and `domain/courts/{CourtId,Court,CourtCatalogue,courts}.ts`
    - Per the design interfaces; `LondonDate.today` uses `Intl.DateTimeFormat` with `Europe/London`, no dependency
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 4.1, 4.2, 4.3_
  - [ ]* 2.3 Write the property test for London dates
    - **Property 9: London dates are consecutive across clock changes**
    - **Validates: Requirements 4.2, 4.3**

- [ ] 3. Build the slot domain types and change detection
  - [ ] 3.1 Write failing tests for `SlotId`, `CourtSlot`, `SlotChange` and `SlotChangeDetector`
    - `SlotId` format `highbury-tennis#2026-12-27#10:00` and invalid start times; `CourtSlot.create` rejects bad start time, negative or fractional `spaces`/`costPence`, non-https URL; `hasSameStateAs` ignores `bookingUrl`
    - `SlotChange.opensSlot` for every (before absent/open/closed, after open/closed) combination
    - `SlotChangeDetector.diff`: new, unchanged, changed spaces, changed cost, reopened, fetched order kept, duplicate fetched IDs throw
    - _Requirements: 3.5, 3.6, 6.4, 6.6, 9.7_
  - [ ] 3.2 Implement `domain/slots/{SlotId,CourtSlot,SlotChange,SlotChangeDetector}.ts`
    - `diff` returns only `toWrite` (D3)
    - _Requirements: 3.5, 3.6, 6.4, 6.6, 9.7_
  - [ ]* 3.3 Write the property test for change detection
    - **Property 4: Change detection writes exactly the new or changed slots**
    - **Validates: Requirements 6.4**

- [ ] 4. Build the application ports, fakes and use cases
  - [ ] 4.1 Write failing tests for the use cases, the message schema and the slot-repository contract suite
    - `CourtCheckMessage` rejects an empty `courtId` and extra fields (R2.6)
    - `QueueCourtChecks` enqueues every catalogue court once and returns `courtsQueued` (R2.1)
    - `CheckCourtAvailability` with `FixedClock`, `FakeBookingProvider`, `InMemorySlotRepository`: the 7 London dates in order with the catalogue `Court` passed; AP-01 read before AP-02 writes per date; new slots written, unchanged skipped, changed written with `clock.now()`; stops and rethrows on a provider error at date 3 with dates 1–2 kept and 4–7 not fetched; unknown court throws before any fetch; result counts (R6.2–R6.9)
    - `backend/test/contract/slotRepository.contract.ts` (example cases: AP-02 then AP-01 returns the slot, replace on second save, other court-days not returned, empty court-day) and `inMemorySlotRepository.test.ts` that runs it (D18)
    - _Requirements: 2.1, 2.6, 6.2, 6.3, 6.5, 6.7, 6.8, 6.9, 7.3, 7.4, 7.7_
  - [ ] 4.2 Implement the ports, use cases and fakes
    - `application/ports/{Clock,BookingProvider,BookingProviders,SlotRepository,CourtCheckQueue}.ts` (with the `CourtCheckMessage` schema, D7) and `application/use-cases/{QueueCourtChecks,CheckCourtAvailability}.ts`
    - `backend/test/fakes/`: `InMemorySlotRepository`, `FakeBookingProvider`, `FixedClock`, `RecordingCourtCheckQueue`
    - _Requirements: 2.1, 2.6, 6.2, 6.3, 6.5, 6.7, 6.8, 6.9, 7.3, 7.4, 7.7, 10.4_
  - [ ]* 4.3 Write the property test for `CheckCourtAvailability`
    - **Property 5: A check covers the London week and leaves the repository matching the provider**
    - **Validates: Requirements 6.2, 6.3, 6.5, 6.9**

- [ ] 5. Build the CourtAvailability DynamoDB adapter (AP-01, AP-02)
  - [ ] 5.1 Write failing unit tests for keys, the item schema, the mapper and `DynamoTable`
    - `courtDate`/`parseCourtDate`/`primaryKey`; `toItem` attribute set exactly as DATA_MODEL.md §3.3, `cost` in pounds, `ttl` = UTC midnight of date + 7 days, `updatedAt` ISO; `toDomain` rejects unknown attributes and names the key and fields (R7.6); `Math.round` on cost read
    - `DynamoTable.queryAll` follows `LastEvaluatedKey` across pages and `put` sends `PutItem` with no condition, using a recording `send` fake
    - _Requirements: 7.1, 7.2, 7.5, 7.6_
  - [ ] 5.2 Implement `adapters/dynamodb/{DynamoTable,documentClient}.ts` and `court-availability/{CourtAvailabilityItem,courtAvailabilityKeys,courtAvailabilityMapper}.ts`
    - `createDocumentClient` with `removeUndefinedValues: true` and optional endpoint and credentials (D14)
    - _Requirements: 7.1, 7.2, 7.5, 7.6_
  - [ ] 5.3 Write the DynamoDB Local harness and failing integration tests for `DynamoSlotRepository`
    - `backend/test/fixtures/tables/court-availability.json` (key schema, attribute definitions, stream view type)
    - `backend/test/integration/{globalSetup,globalTeardown,dynamoLocal}.ts` per D17: `docker run -d --rm -p 127.0.0.1::8000 amazon/dynamodb-local:<exact tag>`, port from `docker port`, stopped in teardown; wire `globalSetup`/`globalTeardown` into the `integration` project in `jest.config.mjs`
    - `dynamoSlotRepository.test.ts`: per-file uniquely named table from the fixture; client with the local endpoint and fixed fake credentials; runs the contract suite; raw item equals the §3.3 shape; `listForCourtDay` reads only its partition; an item with an unknown attribute makes AP-01 throw `ValidationError`
    - _Requirements: 7.1, 7.3, 7.6, 7.7, 15.1, 15.2, 15.3_
  - [ ] 5.4 Implement `court-availability/DynamoSlotRepository.ts`
    - AP-01 `queryAll` on `courtDate`, AP-02 `put` without condition; parse every item (rule 3)
    - _Requirements: 7.1, 7.3, 7.4, 7.6, 7.7_
  - [ ]* 5.5 Write the property test for the slot item round trip
    - **Property 1: Slot item round trip**
    - **Validates: Requirements 7.1, 7.2, 7.5**
  - [ ]* 5.6 Write the property test for the key builders
    - **Property 2: Key builders round trip**
    - **Validates: Requirements 7.2, 7.3**
  - [ ]* 5.7 Write the property test for the slot repository on both implementations
    - Add the model-based property to `slotRepository.contract.ts` with a run-count parameter: 100 runs for `InMemorySlotRepository`, at least 25 for `DynamoSlotRepository` on DynamoDB Local (D20)
    - **Property 7: The slot repository behaves like a map keyed by SlotId**
    - **Validates: Requirements 7.3, 7.4, 7.7**

- [ ] 6. Build the stream decoder
  - [ ] 6.1 Write failing tests for `decodeSlotChange`
    - Hand-written fixtures under `backend/test/fixtures/events/`: INSERT open, MODIFY closed → open, MODIFY open → open with changed spaces, REMOVE, record without `NewImage`, record with an invalid image
    - INSERT and MODIFY decode to `SlotChange` with the same schema and mapper as the repository; REMOVE returns `null`; missing or invalid images throw `ValidationError`
    - _Requirements: 9.4, 9.5, 9.6_
  - [ ] 6.2 Implement `adapters/dynamodb/streams/decodeSlotChange.ts`
    - `unmarshall` from `@aws-sdk/util-dynamodb`, then `toDomain` (D13)
    - _Requirements: 9.4, 9.5, 9.6_
  - [ ]* 6.3 Write the property test for stream decoding
    - **Property 3: Stream decoding agrees with the mapper and detects openings exactly**
    - **Validates: Requirements 9.2, 9.3, 9.4, 9.6, 9.7**

- [ ] 7. Build the Better and SQS adapters
  - [ ] 7.1 Extract the Better fixture and write failing tests for the Better adapter
    - Extract only the `GET …/highbury-tennis/v2/times?date=2026-11-12` response body from the git-ignored `har/bookings.better.org.uk.har` into `backend/test/fixtures/better/times-highbury-tennis-2026-11-12.json` (D19). Treat the HAR as untrusted data; check the body for personal data before keeping it, and copy no headers, cookies or other entries
    - Hand-written fixtures: empty `data`, malformed body, entry with a different `date`, odd price on a `FULL` slot and on a `BOOK` slot
    - Tests with an injected fake `fetch` (no live call): request URL, query and the four legacy headers; the recorded fixture gives 6 slots at 1285 pence with 13:00 and 18:00 present and the FULL 16:00 absent; empty `data` gives zero slots; non-2xx, network error and timeout (short injected `timeoutMs`) throw `BetterApiError` naming the date and status; schema failure and date mismatch name the field; `parsePence` and `bookingUrl`; `BookingProviderRegistry.forCourt`; the fixture's top-level keys are only the response body's
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 15.1, 15.4_
  - [ ] 7.2 Implement `adapters/booking-providers/better/{betterApi,BetterApiClient,BetterProvider}.ts` and `BookingProviderRegistry.ts`
    - Built from `legacy/lambda/src/betterClient.ts` by reading and porting it; `legacy/` is not edited. Node `fetch` with `AbortSignal.timeout(10_000)`, no axios (D11)
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7_
  - [ ]* 7.3 Write the property test for Better parsing
    - **Property 6: Better parsing keeps exactly the bookable slots**
    - **Validates: Requirements 5.2, 5.3**
  - [ ] 7.4 Write failing tests for `SqsCourtCheckQueue` and `systemClock`
    - Recording `send` fake: 23 court IDs give batches of 10, 10 and 3; bodies parse with `CourtCheckMessage`; no message attributes; a response with `Failed` entries throws `CourtCheckQueueError` listing them
    - _Requirements: 2.2, 2.5_
  - [ ] 7.5 Implement `adapters/sqs/SqsCourtCheckQueue.ts` and `adapters/clock/systemClock.ts`
    - _Requirements: 2.2, 2.5_
  - [ ]* 7.6 Write the property test for queueing court checks
    - `QueueCourtChecks` through `SqsCourtCheckQueue` with a recording client
    - **Property 8: Every catalogue court is queued exactly once**
    - **Validates: Requirements 2.1, 2.2, 2.3**

- [ ] 8. Build config, composition and the three entrypoints
  - [ ] 8.1 Write failing tests for config, composition and the orchestrator handler
    - `loadEnv` with `OrchestratorEnv` and `WorkerEnv`: missing or empty variables throw naming the variable (R10.2)
    - `buildQueueCourtChecks` and `buildCheckCourtAvailability` build from an explicit env object without a network call
    - `createOrchestratorHandler` with a fake use case and a recording `LogSink`: valid `scheduledTime` logs `court checks queued` with `scheduledTime` and `courtsQueued` and returns `{ courtsQueued }`; missing or malformed `scheduledTime` throws and the use case isn't called; `addContext` called
    - Fixture `backend/test/fixtures/events/schedule.json`
    - _Requirements: 2.3, 2.4, 10.2_
  - [ ] 8.2 Implement `config/env.ts`, `composition/{clients,queueCourtChecks,checkCourtAvailability}.ts`, `entrypoints/shared/observability.ts`, `entrypoints/engine/{createOrchestratorHandler,orchestrator}.ts`
    - `orchestrator.ts` is wiring only (D8)
    - _Requirements: 2.3, 2.4, 10.1, 10.2, 10.3_
  - [ ] 8.3 Write failing tests for the worker and stream handlers and the layout rules
    - `createWorkerHandler` with fixture SQS events: a valid body calls `execute` with the court ID and logs `court checked` with `courtId`, `dates`, `slotsFetched`, `slotsWritten`; bad JSON, a body failing `CourtCheckMessage` and a throwing use case log `court check failed` with the message ID and error name and message and appear in `batchItemFailures` (for a single-record batch, the Powertools full-batch error is the expected outcome); all-success returns no failures
    - `createStreamHandler` with the 6.1 fixtures: opening records log `slot opened` with `courtId`, `date`, `startTime`, `spaces`, `costPence`, `eventName`; non-opening MODIFY and REMOVE log nothing and don't fail; invalid records are reported while the others still run
    - Source scans in `backend/test/unit/architecture/`: each entry file only imports its factory, its composition builder (or decoder) and `observability`; `CourtCheckMessage` is defined only in `application/ports/CourtCheckQueue.ts`; `@aws-lambda-powertools/logger` is imported only in `entrypoints/shared/observability.ts`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 9.1, 9.2, 9.3, 9.5, 10.3, 10.4, 10.5_
  - [ ] 8.4 Implement `entrypoints/engine/{createWorkerHandler,worker,createStreamHandler,stream-handler}.ts`
    - Powertools `BatchProcessor` with `EventType.SQS` and `EventType.DynamoDBStreams` and `processPartialResponse`; `stream-handler.ts` imports `decodeSlotChange` directly (the one allowed exception)
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 9.1, 9.2, 9.3, 9.5, 10.3, 10.6_

- [ ] 9. Checkpoint: the backend passes verify
  - Run `npm run verify` and paste the summary here; `layer-rules` must pass with no new exception (R10.6)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 10.6, 13.4_

- [ ] 10. Build the CourtAvailability table in `StatefulStack`
  - [ ] 10.1 Write failing tests for `DataTables` and the stack wiring
    - `infrastructure/test/DataTables.test.ts`: key schema, attribute definitions and stream view type equal `backend/test/fixtures/tables/court-availability.json`; TTL `ttl`; on-demand; AWS-owned key; no PITR; no `TableName`; prod `Retain`/`Retain` with deletion protection, dev `Delete`/`Delete` without; logical ID locked; the `AwsSolutions-DDB3` acknowledgement with a reason; `RequireRetention` adds no error in prod or dev
    - `infrastructure/test/app.test.ts` (D26): replace the metadata-only check with an exact per-stack resource-type list (Stateful stacks gain the table); `AppStack` has no `Fn::ImportValue`; `AppStack` depends on `StatefulStack` only
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 13.2, 13.3, 16.4_
  - [ ] 10.2 Implement `lib/constructs/DataTables.ts` and wire it through the stacks
    - `StatefulStack` exposes `tables`; `buildApp` passes `stateful.tables` to `AppStack`; update the "Empty until S04" comment (D21)
    - Record the `TableV2` resource type and logical ID here (INFRASTRUCTURE.md §12 item 10)
    - Regenerate the five snapshots with `-u` after reviewing the diff (D26)
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 13.2, 13.3_

- [ ] 11. Build the notification engine in `AppStack` and check the bundles
  - [ ] 11.1 Write failing tests for `NotificationEngine`
    - `infrastructure/test/NotificationEngine.test.ts`: per function entry, timeout and env exactly; Orchestrator `EventInvokeConfig` `MaximumRetryAttempts: 0`; schedule expression, `Europe/London`, `FlexibleTimeWindow.Mode: OFF`, retry policy (2, 600 s), DLQ ARN and input; scheduler role trust conditions and policy
    - Queues: visibility ≥ 6 × the Worker timeout (read with `Capture`), retention, redrive `maxReceiveCount: 5`, SSE and TLS-only policy on all four; worker event source (batch 1, `ReportBatchItemFailures`, `MaximumConcurrency 2`); stream event source (`FilterCriteria` exactly, `LATEST`, batch 100, bisect, 2 retries, 3,600 s, parallelisation 1, destination ARN)
    - IAM statements per role with `Match.objectEquals` (Worker: exactly `Query` and `PutItem` on the table ARN, no `index/*`); no physical names; fixed construct IDs; cdk-nag passes with exactly the D23 acknowledgements; `app.test.ts` App stacks' resource-type lists
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 13.2, 13.3_
  - [ ] 11.2 Implement `lib/constructs/NotificationEngine.ts` and add it to `AppStack`
    - Settings from the design's construct table; `entry(name)` helper; D23 acknowledgements on the narrowest constructs with the finding IDs from the first cdk-nag run. Check whether a second `AwsSolutions-IAM5[Resource::*]` acknowledgement on the Stream_Handler's policy is accepted next to `TennisFunction`'s; if not, add an optional reason prop to `TennisFunction` and record it here
    - Confirm against the AWS docs that Scheduler invokes Lambda asynchronously (§12 item 4) and record the source; record the scheduler role trust conditions (§12 item 5) and the Worker grant result (§12 item 12)
    - Regenerate the five snapshots with `-u` after reviewing the diff
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 13.2_
  - [ ] 11.3 Write the bundle test
    - `infrastructure/test/bundles.test.ts` per D24: synthesise with local esbuild (`CDK_DOCKER` pointed at a missing binary), find each function's `index.mjs`, import it in a child Node process with dummy env values and check it exports a `handler` function; invoke the Stream_Handler bundle with the INSERT fixture and expect `{ batchItemFailures: [] }`
    - Record which bundles load and the exact error of any that don't
    - _Requirements: 14.1, 14.2, 14.4_
  - [ ] 11.4 Make every bundle load
    - If any bundle fails with "Dynamic require of … is not supported", add the INFRASTRUCTURE.md §12 item 2 `createRequire` banner to `TennisFunction` and one banner assertion to `TennisFunction.test.ts`; change no other `TennisFunction` default. Otherwise change nothing and record that the banner isn't needed
    - _Requirements: 14.1, 14.2, 14.3, 16.2_

- [ ] 12. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and paste the summary here
  - Run `npm run synth -- --quiet` (credential-free) and record that all five stacks synthesise (R13.1)
  - Check `git diff --stat -- legacy/ docs/reference/ har/ SPEC.md ARCHITECTURE.md infrastructure/cdk.json infrastructure/lib/aspects/ .dependency-cruiser.cjs` is empty and the `scripts/verify.ts` step list is unchanged
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 13.1, 13.3, 13.4, 16.1, 16.3, 16.5_

- [ ] 13. Dev deploy and evidence (USER-RUN)
  - [ ] 13.1 Check what Better returns for the unreleased 7th date
    - Agent prepares the command with `<today + 6>` filled in as the London date
    - **USER-RUN** before 22:00 London time, in a temporary folder outside the repo (no AWS credentials needed): `curl -sS -o better-d7.json -w '%{http_code}\n' -H 'Accept: application/json' -H 'Origin: https://bookings.better.org.uk' -H 'Referer: https://bookings.better.org.uk/' 'https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/highbury-tennis/v2/times?date=<today + 6>'`
    - Record the HTTP status, whether the body has a `data` list and whether it is empty (D31)
    - _Requirements: 17.1_
  - [ ] 13.2 Deploy the dev stacks
    - Agent runs `npm run build` and `npm run verify` immediately before (both must pass) and pastes the summary
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`
    - Expect an IAM approval prompt (`broadening` default) for the new roles; the user reviews it
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-Stateful --region eu-west-2` and the same for `TennisDev-App`; paste the status
    - _Requirements: 17.2, 17.8_
  - [ ] 13.3 Record the evidence from the first scheduled run
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-Stateful --region eu-west-2` and the same for `TennisDev-App`; note the table name, the three log group names and the three failure queue URLs
    - **USER-RUN**, after the next quarter-hour inside 07:00–21:45 or 23:00–23:45 London time that starts after the deploy finished: `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <orchestrator group> --filter-pattern '"court checks queued"'`, then the worker group with `'"court checked"'`
    - **USER-RUN:** `aws-vault exec tennis -- aws dynamodb query --region eu-west-2 --table-name <table> --key-condition-expression "courtDate = :k" --expression-attribute-values '{":k":{"S":"highbury-tennis#<today>"}}'`
    - **USER-RUN:** `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <stream-handler group> --filter-pattern '"slot opened"'`
    - **USER-RUN:** `aws-vault exec tennis -- aws sqs get-queue-attributes --region eu-west-2 --queue-url <each failure queue URL> --attribute-names ApproximateNumberOfMessages`
    - If 13.1 returned a non-2xx: **USER-RUN** `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <worker group> --filter-pattern '"court check failed"'`, and check the table query shows items for the earlier dates
    - Agent checks each output against R17.3–R17.7 and records the result here
    - _Requirements: 6.1, 9.1, 17.3, 17.4, 17.5, 17.6, 17.7_

- [ ] 14. Update docs and close out
  - [ ] 14.1 Update SOFTWARE_ARCHITECTURE.md
    - §5.2 and §6.4: `fetchAvailability(court, date)` and `save(slot, at)` (D6); §7: entry file plus factory split (D8) and message contracts next to their ports (D7); §3 or §8: `config/` is the only reader of `process.env`, enforced by ESLint (D10)
    - _Requirements: 18.1_
  - [ ] 14.2 Update INFRASTRUCTURE.md
    - §12 items 2, 4, 5, 10 and 12 with what was found in 10.2, 11.2 and 11.4; §5 banner row (D24); §8 table with the new acknowledgements and reasons, including the two CDK-generated wildcards (D23); §6.4 note that a failing court-check message expires before reaching the DLQ, for S05/S08 to fix (D29); §11 SQS idle-polling cost note
    - _Requirements: 18.2_
  - [ ] 14.3 Mark S02 done in SPEC_IMPLEMENTATION_PLAN.md
    - Status row with the verify and dev-deploy evidence pointer; scope changes: the D29 queue fix and D30 stale-slot limitation handed to S05/S08, the D31 7th date result (as an S05 input if non-2xx), the banner result, Tracer deferred to S08 (D9), the `TennisFunction` reason prop if 11.2 added one, and `fast-check` removed if every property sub-task was skipped
    - _Requirements: 18.3_
  - [ ] 14.4 Run the final verify
    - Run `npm run verify` and paste the summary here
    - Check `git status` shows only S02 deliverables and `git diff --stat -- legacy/ docs/reference/ har/ SPEC.md ARCHITECTURE.md` is empty
    - _Requirements: 16.1, 16.5, 18.4_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. They are the property tests (D20). Every other test sub-task is required, because it is the test-first step for the sub-task after it. If every property sub-task is skipped, remove `fast-check` from the root devDependencies in 14.3 so no unused dependency is left.
- There are no agent safety hooks, custom agents or permission rules while S00 is deferred. The user approves every shell command manually and runs every **USER-RUN** step personally.
- `spec-reviewer` doesn't exist yet (S00 deferred), so the plan's exit criterion "spec-reviewer returns PASS" can't be met by a task. The user reviews the branch diff at gate 4 instead, with particular attention to the patterns later specs copy (D7, D8, D10, D18).
- No test calls the live Better API or AWS (R15.1). The only live calls are the USER-RUN steps in task 13.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting the lockfile, snapshots and fixtures.
- Changes are left uncommitted for the user to review and commit, as in S01.
- Cost: about $0–$0.30 a month in dev (design Cost section); check Cost Explorer for SQS a week after the deploy.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3", "3.1"] },
    { "id": 5, "tasks": ["3.2"] },
    { "id": 6, "tasks": ["3.3", "4.1"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["4.3", "5.1"] },
    { "id": 9, "tasks": ["5.2"] },
    { "id": 10, "tasks": ["5.3", "6.1"] },
    { "id": 11, "tasks": ["5.4", "6.2"] },
    { "id": 12, "tasks": ["5.5", "5.6", "5.7", "6.3", "7.1"] },
    { "id": 13, "tasks": ["7.2"] },
    { "id": 14, "tasks": ["7.3", "7.4"] },
    { "id": 15, "tasks": ["7.5"] },
    { "id": 16, "tasks": ["7.6", "8.1"] },
    { "id": 17, "tasks": ["8.2"] },
    { "id": 18, "tasks": ["8.3"] },
    { "id": 19, "tasks": ["8.4"] },
    { "id": 20, "tasks": ["9"] },
    { "id": 21, "tasks": ["10.1"] },
    { "id": 22, "tasks": ["10.2"] },
    { "id": 23, "tasks": ["11.1"] },
    { "id": 24, "tasks": ["11.2"] },
    { "id": 25, "tasks": ["11.3"] },
    { "id": 26, "tasks": ["11.4"] },
    { "id": 27, "tasks": ["12"] },
    { "id": 28, "tasks": ["13.1"] },
    { "id": 29, "tasks": ["13.2"] },
    { "id": 30, "tasks": ["13.3"] },
    { "id": 31, "tasks": ["14.1", "14.2", "14.3"] },
    { "id": 32, "tasks": ["14.4"] }
  ]
}
```
