# Implementation Plan: 04-persistence-adapters

## Overview

S04 is built in TypeScript (strict), from the shared parts outwards. `DynamoTable` comes first (task 1), then the
cursor codec and the shared item-error module (task 2), then the DynamoDB Local harness and table fixtures (task 3).
With those in place, the four repositories are built one table at a time (tasks 4 to 7), followed by the preferences
stream decoder (task 8) and a backend checkpoint. The three new tables follow in `DataTables` (task 10), then a full
checkpoint, the dev deploy (task 12, USER-RUN) and the documentation close-out (task 13).

Each implementation sub-task is preceded by a sub-task that writes the failing tests for it. The normal task agent
does both, because S00's `test-author` agent is still deferred (D15). Tests are named by criterion and access
pattern, for example `describe("R5.2 / AP-03 close on a closed slot", ...)`. Property tests use fast-check 5.0.1
with `import * as fc from "fast-check"`, 100 runs unless stated, and the tag
`Feature: 04-persistence-adapters, Property N: <title>`. `fc.record` builds null-prototype objects, so expected
values are written as plain literals. Unit tests of SDK calls use S02's Recording_Client (a real
`DynamoDBDocumentClient` with `send` replaced); there is no `aws-sdk-client-mock`.

Steps marked **USER-RUN** need the `tennis` aws-vault profile. The user runs them from `infrastructure/` (or the repo
root for `npm run trigger:dev`) and pastes the output; the agent prepares the command and checks the evidence. The
agent never runs `aws-vault exec`, never deploys `TennisProd-*` or `TennisAccount`, and runs `npm run build` and
`npm run verify` immediately before each deploy.

Four sub-tasks change files that the Lambda bundles import (1.2, 2.2, 4.2 and 8.2). Each regenerates the snapshots
with `npm test -w infrastructure -- -u` and checks that only `S3Key` lines in `TennisDev-App` and `TennisProd-App`
changed (R19.8). They sit in different dependency waves, so the snapshot file is never written by two tasks at once.
Task 10.2 regenerates the Stateful snapshots for the new tables.

## Tasks

- [x] 1. Extend `DynamoTable`
  - [x] 1.1 Write failing tests for `get`, `update`, `queryPage` and `batchWrite`
    - Add cases to `backend/test/unit/adapters/dynamodb/DynamoTable.test.ts`, extending its Recording_Client to recognise `GetCommand`, `UpdateCommand` and `BatchWriteCommand`; change no existing case
    - `get`: request has `TableName` and `Key` and no `ConsistentRead: true`; returns the item, or `undefined` when the reply has none
    - `update`: input passed through with `TableName`; true on success; false on `ConditionalCheckFailedException` with a `ConditionExpression`; rejects with the same error without one; any other error rejects unchanged
    - `queryPage`: exactly one Query with `Limit` and `ExclusiveStartKey` (omitted when no `startKey`); items in reply order; `lastEvaluatedKey` returned, `undefined` when absent; no second request when the reply has a `LastEvaluatedKey`
    - `batchWrite`: no request for empty lists; puts then deletes in one `RequestItems` entry for the table; chunks for 1, 25, 26 and 51 requests; resend of exactly the unprocessed requests; delays from a fixed `random` (0.5 gives 25, 50, 100, 200, 400 ms) recorded by an injected `sleep`; success when the 6th request clears; rejection after 6 requests naming the table, the count left and 6, with no request for a later chunk; an SDK error rejects unchanged and stops
    - Run: only the new cases fail; every S02 case still passes
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_
  - [x] 1.2 Implement the four methods in `adapters/dynamodb/DynamoTable.ts`
    - Per the design's interface and `batchWrite` algorithm (D2, D3); constructor options `{ sleep?, random? }` with a `setTimeout` sleep and `Math.random` as defaults
    - Regenerate the App_Snapshots and confirm only `S3Key` lines changed; record the diff line count
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 19.8_
  - [x] 1.3 Write the property test for batch writes
    - `backend/test/unit/adapters/dynamodb/DynamoTable.batchWrite.property.test.ts`: generate 0–80 puts and deletes and, per request sent, a random subset to leave unprocessed; the oracle tracks the set of processed requests
    - **Property 3: Batch writes apply every request exactly once**
    - **Validates: Requirements 3.2, 3.3, 3.4**

- [x] 2. Add the cursor codec and the shared item-error module
  - [x] 2.1 Write failing tests for `cursor.ts`, `itemErrors.ts` and the NotificationHistory cursor check
    - `backend/test/unit/adapters/dynamodb/cursor.test.ts`: encode writes fields in the given order; decode round trips; rejects empty, non-base64url (`%%%%`, a string that doesn't re-encode to itself), non-JSON and non-object JSON (`[]`, `"x"`, `null`)
    - `backend/test/unit/adapters/dynamodb/itemErrors.test.ts`: an unknown-key issue names the attributes; a field issue gives `<path>: <message>`; an empty path gives `item: <message>`
    - `backend/test/unit/adapters/dynamodb/notification-history/notificationHistoryKeys.test.ts`: `cursorFor` gives the fake's string for the same key (compare with a literal); `startKeyFor` returns the key for its owner; each Fake_Cursor_Rules rejection with its exact reason, including the four malformed cursors and the foreign cursor the notification contract uses
    - The existing `courtAvailabilityMapper` tests are the regression check for the move and stay unchanged
    - Run: the new suites fail only with "Cannot find module"
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 15.1, 15.2_
  - [x] 2.2 Implement `cursor.ts`, `itemErrors.ts` and `notificationHistoryKeys.ts` (keys and cursor parts), and switch `courtAvailabilityMapper.ts` to `itemErrors.ts`
    - Per D4 and D16; the reason strings are copied from `InMemoryNotificationRepository.ts`; the fake itself isn't edited
    - Regenerate the App_Snapshots and confirm only `S3Key` lines changed
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 15.1, 15.2, 19.8_
  - [x] 2.3 Write the property test for cursors
    - `backend/test/unit/adapters/dynamodb/notification-history/notificationHistoryKeys.property.test.ts`: keys from `uuidArb` and instants 1970–9999; random strings and mutated cursors never make `startKeyFor` throw anything but `ValidationError`
    - **Property 2: Cursors round trip and only open the caller's history**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**

- [x] 3. Extend the DynamoDB Local harness and add the table fixtures
  - [x] 3.1 Write failing tests for the harness changes
    - Add cases to `backend/test/integration/dynamoLocal.test.ts`: a fixture without `StreamViewType` creates a table with no stream; a fixture with `GlobalSecondaryIndexes` creates the index (checked with `DescribeTable`); each of the four Table_Fixtures parses and creates a table; `court-availability.json` still gives the S02 table
    - Run `npm run test:integration`: only the new cases fail
    - _Requirements: 16.3, 16.4_
  - [x] 3.2 Extend `TableFixture` and `createTable`, and add the three fixtures
    - Optional `StreamViewType` and `GlobalSecondaryIndexes` (`IndexName`, `KeySchema`, `Projection.ProjectionType`) in the strict schema; `StreamSpecification` only when a view type is given
    - `user-preferences.json`, `court-subscription.json` (with `SubscriptionsByUser`, `KEYS_ONLY`), `notification-history.json`, from DATA_MODEL.md §3; export a path constant for each
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:integration`
    - _Requirements: 16.3, 16.4_

- [x] 4. Finish the slot repository (AP-03, AP-06)
  - [x] 4.1 Write failing tests for `close` and `listOpenForCourtDay`, and remove the contract's `patterns` option
    - In `backend/test/contract/slotRepository.contract.ts`, remove `patterns`, `SlotAccessPattern` gating, `BaseSlotRepository` and the overloads, so every case and property operation always runs; keep every `describe` and `it` name (D14)
    - In `backend/test/integration/dynamoSlotRepository.test.ts`, call the suite with `{ propertyRuns: 25 }` and add raw-item checks: `close` on an open slot sets `available` false and `updatedAt`, other attributes unchanged; `close` on a closed slot leaves the raw item identical (including `updatedAt`); `close` on a missing slot creates no item; `listOpenForCourtDay` ignores closed slots and neighbouring partitions
    - New `backend/test/unit/adapters/dynamodb/court-availability/DynamoSlotRepository.test.ts` with the Recording_Client: AP-03's `UpdateExpression`, `ConditionExpression` and values; AP-06's `KeyConditionExpression` and `FilterExpression`; an invalid item rejects with a ValidationError naming the key
    - Run: the type check fails on the missing methods; `inMemorySlotRepository.test.ts` passes unchanged
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.4, 16.2_
  - [x] 4.2 Implement `close` and `listOpenForCourtDay` in `DynamoSlotRepository.ts` and restore `implements SlotRepository`
    - Per the design's table; update the class doc comment to drop the S03 transition note
    - Regenerate the App_Snapshots and confirm only `S3Key` lines changed
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm run test:integration`, `npm test -w infrastructure`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 16.1, 16.2, 19.8_

- [x] 5. Build the preferences adapter (UserPreferences)
  - [x] 5.1 Write failing tests for the UserPreferences item, keys, mapper and repository
    - `backend/test/unit/adapters/dynamodb/user-preferences/`: `UserPreferencesItem.test.ts` (the §3.1 example passes; each rule rejects: unknown attribute, missing field, bad `userId`, non-integer or extra window field, non-boolean `active`, bad timestamps); `userPreferencesMapper.test.ts` (R7.2–R7.5, the example both ways, `name` omitted, off-catalogue court, `restore` failures named with `userId`); the AP-10 attribute list equals the schema's keys minus `userId`
    - `DynamoPreferencesRepository.test.ts` with the Recording_Client: `get` request shape and null; `save` request with every attribute aliased, `if_not_exists(#createdAt, …)`, `REMOVE #name` only when `name` is undefined, no `ConditionExpression`
    - `backend/test/integration/dynamoPreferencesRepository.test.ts`: the contract with `{ propertyRuns: 25 }`; the stored item equals the §3.1 example; `createdAt` kept and `updatedAt` replaced across two saves; `name` removed; a raw invalid item makes `get` reject naming `userId`
    - Run: the new suites fail only with "Cannot find module"
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 16.1, 16.6_
  - [x] 5.2 Implement `UserPreferencesItem.ts`, `userPreferencesKeys.ts`, `userPreferencesMapper.ts` and `DynamoPreferencesRepository.ts`
    - Per D5 and the AP-10 update builder; the mapper uses `itemErrors.ts`; nothing bundled imports these files
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm run test:integration`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 15.1, 16.1, 16.6_
  - [x] 5.3 Write the property test for the preferences mapper round trip
    - `backend/test/unit/adapters/dynamodb/user-preferences/userPreferencesMapper.property.test.ts`, using `preferencesArb()` from `backend/test/unit/domain/preferences/arbitraries.ts`
    - **Property 1: Items round trip through their mappers** (preferences part)
    - **Validates: Requirements 7.2, 7.3**

- [x] 6. Build the subscription adapter (CourtSubscription)
  - [x] 6.1 Write failing tests for the CourtSubscription item, keys, mapper and repository
    - `backend/test/unit/adapters/dynamodb/court-subscription/`: item schema accepts the §3.2 example and rejects an unknown attribute, `#0#09`, `#7#10` and a bad `userId`; mapper both ways; `SUBSCRIPTIONS_BY_USER` is `SubscriptionsByUser`
    - `DynamoSubscriptionRepository.test.ts` with the Recording_Client: AP-04 query on the table with no `ProjectionExpression` and no `IndexName`; AP-12 on the index; `apply` with overlap sends nothing; repeats removed; empty lists send nothing; one put per add and one delete per remove
    - `backend/test/integration/dynamoSubscriptionRepository.test.ts`: the contract with `{ propertyRuns: 25 }`; stored item equals the §3.2 example; 60 adds then 60 removes in one `apply` each; `keysFor` reads through `SubscriptionsByUser` (the index name matches the fixture); a raw invalid item makes both reads reject naming the key
    - Run: the new suites fail only with "Cannot find module"
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 16.1, 16.6_
  - [x] 6.2 Implement `CourtSubscriptionItem.ts`, `courtSubscriptionKeys.ts`, `courtSubscriptionMapper.ts` and `DynamoSubscriptionRepository.ts`
    - Per D6 and D7; the overlap message matches the fake's
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm run test:integration`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 15.1, 16.1, 16.6_
  - [x] 6.3 Write the property test for the subscription mapper round trip
    - `backend/test/unit/adapters/dynamodb/court-subscription/courtSubscriptionMapper.property.test.ts`
    - **Property 1: Items round trip through their mappers** (subscription part)
    - **Validates: Requirements 9.2**

- [x] 7. Build the notification adapter (NotificationHistory)
  - [x] 7.1 Write failing tests for the NotificationHistory item, mapper and repository
    - `backend/test/unit/adapters/dynamodb/notification-history/`: item schema accepts the §3.4 example and rejects an unknown attribute, empty `slotIds`, a `slotCount` mismatch, an unknown `deliveryStatus`, a `sentAt` not in `toISOString` form, a negative `ttl`; mapper both ways, `sesMessageId` omitted when undefined, `ttl` for the example
    - `DynamoNotificationRepository.test.ts` with the Recording_Client: AP-07 is one Query with `ScanIndexForward` false and `Limit` 1; AP-08 condition; AP-11 limit checked before the cursor, cursor checked before any request, `ExclusiveStartKey` passed, `nextCursor` from `LastEvaluatedKey` and null without one, a malformed `LastEvaluatedKey` rejects
    - `backend/test/integration/dynamoNotificationRepository.test.ts`: the contract with `{ propertyRuns: 25 }`; stored item equals the §3.4 example; a duplicate `record` leaves the raw item identical; `latestFor` reads one item from a history of 30; a raw invalid item makes `latestFor` and `listFor` reject naming the key
    - Run: the new suites fail only with "Cannot find module"
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 12.1, 12.2, 12.3, 13.1, 13.2, 13.3, 13.4, 16.1, 16.6_
  - [x] 7.2 Implement `NotificationHistoryItem.ts`, `notificationHistoryMapper.ts` and `DynamoNotificationRepository.ts`, and finish `notificationHistoryKeys.ts`
    - Per D4 and D8; `latestFor` and `listFor` use `queryPage`, never `queryAll`
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm run test:integration`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 12.1, 12.2, 12.3, 13.1, 13.2, 13.3, 13.4, 15.1, 16.1, 16.6_
  - [x] 7.3 Write the property test for the notification mapper round trip
    - `backend/test/unit/adapters/dynamodb/notification-history/notificationHistoryMapper.property.test.ts`, with `sentAt` from 1970 to 9999 (D18)
    - **Property 1: Items round trip through their mappers** (notification part)
    - **Validates: Requirements 11.2, 11.3**

- [x] 8. Decode UserPreferences stream records
  - [x] 8.1 Write failing tests for `decodePreferencesChange`
    - Fixture events in `backend/test/fixtures/events/`: `preferences-insert.json`, `preferences-modify.json`, `preferences-remove.json` (built from the §3.1 example)
    - `backend/test/unit/adapters/dynamodb/streams/decodePreferencesChange.test.ts`: INSERT and MODIFY give `{ userId, current }` equal to the example; REMOVE gives `current: null` without reading images; each R14.3 failure throws a ValidationError naming the key (no `dynamodb`, no `Keys`, bad `userId` key, no NewImage, invalid NewImage, mismatched `userId`, unknown `eventName`)
    - `decodeSlotChange.test.ts` and its property test stay unchanged as the regression check
    - Run: the new suite fails only with "Cannot find module"
    - _Requirements: 14.1, 14.2, 14.3, 14.4_
  - [x] 8.2 Implement `streams/decodePreferencesChange.ts` and `streams/streamImage.ts`, and switch `decodeSlotChange.ts` to the shared helpers
    - Per D9 and D16; `decodeSlotChange` keeps its messages
    - Regenerate the App_Snapshots and confirm only `S3Key` lines changed
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 19.8_
  - [x] 8.3 Write the property test for preferences stream decoding
    - `backend/test/unit/adapters/dynamodb/streams/decodePreferencesChange.property.test.ts`: records built with `marshall(toItem(p, at))` for INSERT, MODIFY and REMOVE
    - **Property 4: Preferences stream records decode to what was stored**
    - **Validates: Requirements 14.1, 14.2**

- [x] 9. Checkpoint: the backend passes verify
  - Run `npm run verify` and paste the summary and coverage lines here
  - Check `git diff --stat main -- backend/src/domain backend/src/application backend/test/fakes backend/src/entrypoints backend/src/composition backend/src/config` is empty
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 16.1, 16.5, 19.3, 19.4, 19.7_
  - Result: every check passed and nothing was changed except this note. `npm run verify` passed all 8 steps on two consecutive runs. The `audit` step passes; its output lists the same 18 moderate Jest-chain advisories as S03 (`minimatch`, `glob`, `test-exclude`; the fix would be the breaking jest@30.4.2), left alone. Unit: 103 suites, 1780 tests. Integration: 5 suites (`dynamoLocal`, `dynamoSlotRepository`, `dynamoPreferencesRepository`, `dynamoSubscriptionRepository`, `dynamoNotificationRepository`), 112 tests, so all four contract suites run on DynamoDB Local (R16.1). Infrastructure: 10 suites, 675 tests, 5 snapshots. No property test failed.
      ```
      Verify summary:
        PASS  typecheck                6.2s
        PASS  lint                     7.9s
        PASS  layer-rules              0.8s
        PASS  unit                     4.6s
        PASS  integration              6.9s
        PASS  infrastructure-tests    15.8s
        PASS  synth                    5.4s
        PASS  audit                    0.7s
      All 8 steps passed.
      ```
    - Coverage (unit project, `--coverage`; the threshold covers `backend/src/domain` and `backend/src/application` only): `All files | 100 | 100 | 100 | 100`, and every listed file is at 100% statements, branches, functions and lines.
    - Scope (R19.3, R19.4): `git diff --stat main -- backend/src/domain backend/src/application backend/test/fakes backend/src/entrypoints backend/src/composition backend/src/config` is empty, and `git status` shows no untracked files under those paths. No `package.json` or `package-lock.json` differs from `main`.
    - Snapshots: `git diff --stat main -- infrastructure/test/__snapshots__/` is 4 insertions and 4 deletions, all `S3Key` lines (two in `TennisDev-App`, two in `TennisProd-App`).
    - Changed S02/S03 test files (R19.7), each checked with `git diff main`:
      - `contract/slotRepository.contract.ts`: `patterns`, the gating, `BaseSlotRepository` and the overloads removed (D14); no `describe`/`it` name removed.
      - `contract/inMemorySlotRepository.test.ts`: the import drops `slotContractPatterns`, and the S03 R12.7 block (`"S03 R12.7 the slot contract's patterns option"`, three cases) that tested the removed option is deleted, with a comment pointing to D14. This is the only removal of case names; it follows from the removed `patterns` option.
      - `integration/dynamoSlotRepository.test.ts`: the options become `{ propertyRuns: 25 }` and raw-item AP-03/AP-06 checks are added; no case removed.
      - `integration/dynamoLocal.test.ts`: cases added; the `newTable()` helper gains an optional fixture argument that defaults to the S02 fixture; no expectation changed.
      - `integration/dynamoLocal.ts` (the Harness, not a test file): optional `StreamViewType` and `GlobalSecondaryIndexes` plus three fixture path constants (task 3.2).
      - `unit/adapters/dynamodb/DynamoTable.test.ts`: cases added; the inline Recording_Client moved to the new `recordingClient.ts`; no case name or expectation removed.
      - `unit/adapters/dynamodb/streams/streamFixtures.ts`: three fixture names added to the `StreamFixture` union.
    - No DynamoDB Local container is left. `docker ps -a` lists only containers that predate this run.

- [x] 10. Add the three tables to `DataTables`
  - [x] 10.1 Write failing infrastructure tests for the new tables
    - Extend `infrastructure/test/DataTables.test.ts`: for each of the four `retainData`/stage configs and each new table, its definition against its Table_Fixture (keys, attribute definitions, stream, GSI), TTL, billing, encryption, replica region, PITR (on for UserPreferences only), no `TableName`, an exact property list, retention and deletion protection from `retainData`, a RequireRetention control case, and cdk-nag with exactly three DDB3 acknowledgements (not on UserPreferences)
    - Logical IDs: until 10.2 captures them, assert each new table's logical ID matches `^DataTables<ConstructId>[0-9A-F]{8}$` and that CourtAvailability's is still `DataTablesCourtAvailabilityDAB38167`
    - `buildApp` cases: four tables in both Stateful stacks, `StatefulTables` exposes all four with the synthesised `Ref`s
    - In `app.test.ts`, the Stateful resource-type list becomes four `AWS::DynamoDB::GlobalTable`s
    - Run `npm test -w infrastructure`: only the new and changed cases fail
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6_
  - [x] 10.2 Implement the three tables in `DataTables.ts` and widen `StatefulTables`
    - Per D10 and the design's table; `AppStack` and `NotificationEngine` unchanged
    - Capture the three logical IDs from the first synthesis and pin them as constants in `DataTables.test.ts` and `app.test.ts`, replacing the pattern check (the one permitted test edit; record the values here)
    - Regenerate the snapshots; confirm the Stateful stacks gain the three tables and the App stacks don't change
    - Run `npm run build`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 19.1_
    - Result: the logical IDs captured at first synthesis (aws-cdk-lib 2.279.0), the same in both Stateful stacks, are `DataTablesUserPreferencesE5A02176`, `DataTablesCourtSubscriptionC9E73F90` and `DataTablesNotificationHistory5A18C1D8`; CourtAvailability is still `DataTablesCourtAvailabilityDAB38167`. They are pinned in `DataTables.test.ts` (three constants, used by the construct and `buildApp` cases instead of the pattern check) and in `app.test.ts` (`STATEFUL_TABLE_LOGICAL_IDS`, with a new case that each Stateful stack's global tables are exactly those four). `exposedTable` in `DataTables.test.ts` now uses typed access. `npm run build`, `npm run lint`, `npm test -w infrastructure` (10 suites, 885 tests; 2 snapshots updated, 3 passed) and `npm run synth -- --quiet` (all five stacks) pass. Snapshot diff against `main`: 258 insertions and 4 deletions. `TennisDev-Stateful` and `TennisProd-Stateful` each gain the three tables (127 lines each) and nothing else; the App stacks still differ only in the same four `S3Key` lines as before this task. `AppStack`, `NotificationEngine`, `TennisFunction`, `config.ts` and `cdk.json` are unchanged.

- [x] 11. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and `npm run synth -- --quiet` (credential-free); record that all five stacks synthesise
  - Check `git diff --stat main -- legacy/ har/ docs/reference/ SPEC.md ARCHITECTURE.md backend/src/domain backend/src/application backend/test/fakes infrastructure/lib/constructs/NotificationEngine.ts infrastructure/lib/constructs/TennisFunction.ts infrastructure/lib/stacks/AppStack.ts infrastructure/lib/config.ts infrastructure/cdk.json .dependency-cruiser.cjs eslint.config.mjs jest.config.mjs` is empty, and that no `package.json` or `package-lock.json` changed
  - Check `git diff main -- infrastructure/test/__snapshots__/` changes only `S3Key` lines in the App stacks and adds the three tables in the Stateful stacks
  - List every changed S02 or S03 test file and confirm each change is one R19.7 allows
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 18.6, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7_
  - Result: every check passed and nothing was changed except this note. `npm run verify` passed all 8 steps on two consecutive runs; `audit` lists the same 18 moderate Jest-chain advisories as task 9, left alone. Unit: 103 suites, 1780 tests. Integration: 5 suites, 112 tests. Infrastructure: 10 suites, 885 tests, 5 snapshots passed. No property test failed.
      ```
      Verify summary:
        PASS  typecheck                5.7s
        PASS  lint                     7.7s
        PASS  layer-rules              0.8s
        PASS  unit                     5.4s
        PASS  integration              8.6s
        PASS  infrastructure-tests    16.7s
        PASS  synth                    6.1s
        PASS  audit                    0.7s
      All 8 steps passed.
      ```
    - Synth (R18.6): `npm run synth -- --quiet` exits 0 with no credentials and writes templates for all five stacks (`TennisAccount`, `TennisDev-Stateful`, `TennisDev-App`, `TennisProd-Stateful`, `TennisProd-App`); cdk-nag and RequireRetention report no error.
    - Scope (R19.3, R19.4, R19.6): the task's `git diff --stat main -- legacy/ har/ docs/reference/ SPEC.md ARCHITECTURE.md backend/src/domain backend/src/application backend/test/fakes …NotificationEngine.ts …TennisFunction.ts …AppStack.ts …config.ts infrastructure/cdk.json .dependency-cruiser.cjs eslint.config.mjs jest.config.mjs` is empty, and `git status --untracked-files=all` shows no new file under those paths. The branch has no commits ahead of `main`; all S04 work is uncommitted, and nothing is staged.
    - Dependencies (R19.5): no `package.json` or `package-lock.json` differs from `main` or is untracked.
    - No new runtime wiring (R19.1): only `infrastructure/lib/constructs/DataTables.ts` and `infrastructure/lib/stacks/StatefulStack.ts` changed under `infrastructure/lib` and `infrastructure/bin`; their added lines match none of `lambda`, `Function`, `iam`, `grant`, `PolicyStatement`, `environment`, `EventSource` or `composition`. `backend/src/composition`, `backend/src/entrypoints` and `backend/src/config` are unchanged, and nothing in them imports the new adapters or `decodePreferencesChange`.
    - Snapshots (R19.2): `git diff --stat main -- infrastructure/test/__snapshots__/` is 258 insertions and 4 deletions in six hunks. `TennisDev-App` and `TennisProd-App` each have two hunks, both a single `S3Key` line (8 changed `S3Key` lines in total). `TennisDev-Stateful` and `TennisProd-Stateful` each gain one 127-line hunk adding `DataTablesUserPreferencesE5A02176`, `DataTablesCourtSubscriptionC9E73F90` and `DataTablesNotificationHistory5A18C1D8`, all `AWS::DynamoDB::GlobalTable`, with `Delete` policies in dev and `Retain` in prod. No other resource type, policy, role, function, environment, output or export line changed.
    - Changed S02/S03 test files (R19.7), each checked with `git diff main`:
      - `contract/slotRepository.contract.ts`: `patterns`, `SlotAccessPattern`, `slotContractPatterns`, `BaseSlotRepository`, the overloads and the gated operation mix removed (D14). The set of `describe`/`it` names is unchanged; the three S03 blocks that were registered through `describeFor` are now plain `describe`s with the same names.
      - `contract/inMemorySlotRepository.test.ts`: the S03 block `"S03 R12.7 the slot contract's patterns option"` (three cases testing `slotContractPatterns` itself) is deleted with the option, with a comment citing D14. **For the user to confirm:** this is the only removal of S02/S03 case names in the backend. It follows from the removed option, but R19.7 names only "the removed `patterns` option", not these cases explicitly.
      - `integration/dynamoSlotRepository.test.ts`: options become `{ propertyRuns: 25 }`; AP-03/AP-06 raw-item checks added; no case removed.
      - `integration/dynamoLocal.test.ts`: cases added; `newTable()` takes an optional fixture defaulting to the S02 one; no expectation changed.
      - `integration/dynamoLocal.ts` (Harness): optional `StreamViewType` and `GlobalSecondaryIndexes`, three fixture path constants.
      - `unit/adapters/dynamodb/DynamoTable.test.ts`: cases added; the inline Recording_Client moved to `recordingClient.ts`; no case or expectation removed.
      - `unit/adapters/dynamodb/streams/streamFixtures.ts`: three fixture names added to the `StreamFixture` union.
      - `infrastructure/test/DataTables.test.ts` (table lists): two S02 cases are replaced by four-table versions, `"creates exactly one table, as a TableV2 …"` → `"R17.1 creates exactly four TableV2s …"` and `"acknowledges exactly AwsSolutions-DDB3 (D23), on the CourtAvailability table …"` → `"R18.5 acknowledges AwsSolutions-DDB3 (D23) on each PITR-off table …"`. `"reports an error for a DESTROY table …"` keeps its name and now expects all four tables' errors. `DataTablesCourtAvailabilityDAB38167` is still pinned.
      - `infrastructure/test/app.test.ts` (table lists): the Stateful resource-type list becomes four `AWS::DynamoDB::GlobalTable`s, plus a new case locking the four logical IDs.
    - No DynamoDB Local container is left; `docker ps -a` lists only containers that predate this run.

- [x] 12. Dev deploy and evidence (USER-RUN)
  - [x] 12.1 Review the dev diff
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`
    - Agent checks: three new `AWS::DynamoDB::GlobalTable` resources in `TennisDev-Stateful`, nothing on `DataTablesCourtAvailabilityDAB38167`, no "requires replacement", and only Lambda code (`S3Key`) in `TennisDev-App`. Stop and ask if anything else appears
    - _Requirements: 20.1, 20.5_
    - Result: the user ran `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`, and every check passed. `TennisDev-Stateful` adds three `[+] AWS::DynamoDB::GlobalTable` resources, `DataTablesUserPreferencesE5A02176`, `DataTablesCourtSubscriptionC9E73F90` and `DataTablesNotificationHistory5A18C1D8`, and nothing else; `DataTablesCourtAvailabilityDAB38167` does not appear in the diff, and nothing "requires replacement" (change-set diff method). `TennisDev-App` changes only `Code.S3Key` on `NotificationEngineWorkerFunction868CD230` (`20cedb56…` → `359b4a57…`) and `NotificationEngineStreamHandlerFunctionBC2EBAD3` (`eaa99c88…` → `0dacece3…`); the orchestrator is unchanged. The CLI reports "Number of stacks with differences: 2".
  - [x] 12.2 Deploy the dev stacks
    - Agent runs `npm run build` and `npm run verify` immediately before (both must pass) and pastes the summary
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`. No IAM change is expected, so the CLI should show no approval prompt
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-Stateful --region eu-west-2`, and the same for `TennisDev-App`; agent checks both are `UPDATE_COMPLETE`
    - _Requirements: 20.2, 20.5_
    - Result: every check passed. Before the deploy, `npm run build` passed, then `npm run verify` passed all 8 steps; nothing was changed except this note and the 12.1 note. `audit` lists the same 18 moderate Jest-chain advisories as task 9, left alone. Unit: 103 suites, 1780 tests. Integration: 5 suites, 112 tests. Infrastructure: 10 suites, 885 tests, 5 snapshots passed. No property test failed.
      ```
      Verify summary:
        PASS  typecheck                5.8s
        PASS  lint                     8.4s
        PASS  layer-rules              0.8s
        PASS  unit                     6.6s
        PASS  integration              9.0s
        PASS  infrastructure-tests    16.9s
        PASS  synth                    6.0s
        PASS  audit                    1.4s
      All 8 steps passed.
      ```
      The user then ran `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/` on 2026-12-27. No approval prompt appeared (no IAM change). `TennisDev-Stateful` deployed in 41.19 s and `TennisDev-App` in 16.26 s, 89.36 s in total. The `TennisDev-Stateful` outputs are unchanged: still only the three CourtAvailability exports (table `TennisDev-Stateful-DataTablesCourtAvailabilityDAB38167-1CWB5H68PYLM3`, stream label `2026-12-26T20:53:54.894`), so the existing table and its stream were not replaced. `describe-stacks` shows `TennisDev-Stateful` `UPDATE_COMPLETE` (LastUpdatedTime `2026-12-27T16:54:52.733Z`) and `TennisDev-App` `UPDATE_COMPLETE` (LastUpdatedTime `2026-12-27T16:55:52.900Z`). Both stacks are tagged `Project=tennis-notifier`, `ManagedBy=cdk` and `Stage=dev`, with termination protection off.
  - [x] 12.3 Record the table evidence
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-Stateful --region eu-west-2` for the physical table names
    - **USER-RUN** for each new table: `aws-vault exec tennis -- aws dynamodb describe-table --table-name <name> --region eu-west-2`, `aws-vault exec tennis -- aws dynamodb describe-time-to-live --table-name <name> --region eu-west-2` and `aws-vault exec tennis -- aws dynamodb describe-continuous-backups --table-name <name> --region eu-west-2`
    - Agent checks the key schemas, the UserPreferences stream (`NEW_AND_OLD_IMAGES`), `SubscriptionsByUser` (`KEYS_ONLY`), TTL on NotificationHistory only, PITR on UserPreferences only, deletion protection off, on-demand billing
    - _Requirements: 20.3_
    - Result: every check passed. On 2026-12-27 the user ran `describe-stack-resources` for `TennisDev-Stateful`, then `describe-table`, `describe-time-to-live` and `describe-continuous-backups` for each new table, in one aws-vault session. The stack holds `CDKMetadata` and four `AWS::DynamoDB::GlobalTable` resources. `DataTablesCourtAvailabilityDAB38167` → `TennisDev-Stateful-DataTablesCourtAvailabilityDAB38167-1CWB5H68PYLM3` is still CREATE_COMPLETE at 2026-12-26T20:54:26Z, so this deploy did not touch it. The three new tables are all CREATE_COMPLETE on 2026-12-27: `DataTablesUserPreferencesE5A02176` → `TennisDev-Stateful-DataTablesUserPreferencesE5A02176-1RJ7G1A2P49S6`, `DataTablesCourtSubscriptionC9E73F90` → `TennisDev-Stateful-DataTablesCourtSubscriptionC9E73F90-U50L5AW3WW0V` and `DataTablesNotificationHistory5A18C1D8` → `TennisDev-Stateful-DataTablesNotificationHistory5A18C1D8-L860K2KUJHII`. UserPreferences has key `userId` (S, HASH), a `NEW_AND_OLD_IMAGES` stream (label `2026-12-27T16:54:56.814`), no GSI, TTL DISABLED and PITR ENABLED (35 days). CourtSubscription has key `courtDayHour` (S, HASH) + `userId` (S, RANGE), no stream, GSI `SubscriptionsByUser` (`userId` HASH, `courtDayHour` RANGE, `KEYS_ONLY`, ACTIVE), TTL DISABLED and PITR DISABLED. NotificationHistory has key `userId` (S, HASH) + `sentAt` (S, RANGE), no stream, no GSI, TTL ENABLED on `ttl` and PITR DISABLED. All three are ACTIVE, `PAY_PER_REQUEST`, `DeletionProtectionEnabled` false, with 0 items and 0 bytes. `ContinuousBackupsStatus` is ENABLED on all three because it is DynamoDB's always-on backup capability, not PITR; the PITR check uses `PointInTimeRecoveryStatus`. So the key schemas, the UserPreferences stream, `SubscriptionsByUser` `KEYS_ONLY`, TTL on NotificationHistory only, PITR on UserPreferences only, deletion protection off and on-demand billing all match.
  - [x] 12.4 Run the dev trigger once
    - **USER-RUN** from the repo root: `aws-vault exec tennis -- npm run trigger:dev`
    - Agent checks `courtsQueued` 2, a `court checked` line for each court, empty failure queues and exit 0
    - _Requirements: 20.4_
    - Result: every check passed. The user ran `aws-vault exec tennis -- npm run trigger:dev` from the repo root against account 711801599713, stack `TennisDev-App`, eu-west-2. It invoked `TennisDev-App-NotificationEngineOrchestratorFuncti-S7WxWPoq55kV` with `{"scheduledTime":"2026-12-27T16:57:54Z"}` and got `courtsQueued: 2`; the orchestrator logged "court checks queued" at 2026-12-27T16:57:55.542Z. The worker logged one `court checked` line per court: `highbury-tennis` with slotsFetched 0 and slotsWritten 0, and `tennis-court-outdoor` with slotsFetched 10 and slotsWritten 0. The stream handler logged 0 "slot opened" lines. CourtCheckDlq, ScheduleDlq and StreamHandlerFailures each held 0 messages, and the script ended with `Result: OK (exit 0)`. slotsWritten 0 means no slot changed since the previous run, so no stream records were produced and no "slot opened" lines are expected; this is consistent. `highbury-tennis` returned 0 slots in this run.

- [x] 13. Update docs and close out
  - [x] 13.1 Update DATA_MODEL.md
    - Status line; AP-04 without a projection (D6); AP-10 as built (D5); AP-13 retry numbers (D3); §3.4 `sentAt` range note (D18); §8 Q3 answered: PITR off on NotificationHistory
    - _Requirements: 21.1_
    - Result: only `docs/architecture/DATA_MODEL.md` changed (59 insertions, 21 deletions), each item checked against the code. Status line: S04 tables and repositories built, dev deploy 2026-12-27, only AP-01/AP-02 called by a deployed Lambda, S05–S07 wire the rest; "Last updated" is S04. §3.1 PITR: on in every stage (D10). §3.4: sort key in exact `toISOString` form, TTL ⌊epoch seconds⌋ + 90 days, PITR off (§8 Q3), and a `sentAt` range note (1970–9999, why unguarded, D18). AP-04: `ProjectionExpression` removed, with the reason (D6), matching `DynamoSubscriptionRepository.userIdsFor`. AP-10: the expression `DynamoPreferencesRepository.save` builds (every attribute aliased, `#createdAt = if_not_exists(#createdAt, :updatedAt)`, `REMOVE #name` when `name` is undefined, no condition) and why (D5). AP-11: the fake and the adapter share the cursor format and checks (`notificationHistoryKeys.ts`). AP-13: `apply`'s overlap check and de-duplication (D7) and `DynamoTable.batchWrite`'s chunks of 25, resend of unprocessed requests only, `random() × min(1000, 50 × 2^(attempt − 1))` ms wait, 6 attempts, 1.55 s worst-case wait, then reject (D3); the timeout is noted as S07's to size. §8 Q3: answered no, with the dev `describe-continuous-backups` evidence.
  - [x] 13.2 Update SOFTWARE_ARCHITECTURE.md
    - §6.1 to §6.4 as built: `DynamoTable` methods and options, `cursor.ts` and `itemErrors.ts`, `decodePreferencesChange` and `streamImage.ts`; remove the transitional `Pick` and `patterns` notes in §5.2, §6.4 and §9
    - _Requirements: 21.2_
    - Result: only `docs/architecture/SOFTWARE_ARCHITECTURE.md` changed, each statement checked against `backend/src/adapters/dynamodb/`, the four contract suites' options and `composition/checkCourtAvailability.ts`. §5.2: the "Transition until S04 and S05" block becomes "Slot repository use until S05 and S06"; the `DynamoSlotRepository` `Pick` bullet, the `patterns` bullet and "No compiled code calls…" are gone, and the two use-case `Pick`s that are still in code (`CheckCourtAvailability`, `NotifyUser`) stay. §6.1: the class diagram has the constructor with `options?`, `queryPage(input, page) QueryPage`, and no `byUserIndex` field (the index name is `SUBSCRIPTIONS_BY_USER` in `courtSubscriptionKeys.ts`); new "as built" text covers each `DynamoTable` method with its SDK call and access patterns, the `{ sleep?, random? }` options, the batch retry numbers, `cursor.ts`, `itemErrors.ts`, a per-folder table, and the fact that only `DynamoSlotRepository` is constructed by composition. §6.2: rules 5 and 7 mention AP-07 and point to §6.1's numbers. §6.3: a decoder table, `decodePreferencesChange`'s behaviour (no caller until S07) and `streamImage.ts`. §6.4: the intro no longer calls AP-03/AP-06 future work, and the `DynamoSlotRepository` and `DynamoTable` sketches match the code (key and mapper function names, constructor options, `update`'s condition check). §9: the contract row, the integration row (four fixtures, one table per repository), the error-paths row (`recordingClient.ts`) and the S03 "contract suite options" and "fresh IDs" notes no longer describe `patterns` or S04 as future. Also, to keep the doc consistent: the status line adds S04, and the §8 tree lists `itemErrors.ts` and the three `streams/` files. `application/ports/SlotRepository.ts` still carries the S03 "Until S04…" doc comment (R19.3 forbids editing it in S04); the doc doesn't repeat it.
  - [x] 13.3 Update INFRASTRUCTURE.md
    - §2 retention table and §6.1 "As built" for four tables with their logical IDs and PITR; §10 S04 deploy notes; §12 item 12 still open for S06 and S07
    - _Requirements: 21.3_
    - Result: only `docs/architecture/INFRASTRUCTURE.md` changed, checked against `DataTables.ts`, `StatefulStack.ts` and the 10.2 and 12.1–12.4 notes. Status line: S04 added. §2: an "As built (S04)" paragraph (`StatefulTables` exposes all four; AppStack still reads only `courtAvailability`, so no new outputs), the NotificationHistory retention row cites DATA_MODEL.md §8 Q3, and the note under the retention table covers all four tables and says PITR doesn't follow `retainData`. §6.1: "As built (S02, S04)" with a four-row table of construct ID, logical ID, stream, GSI, TTL, PITR and spec, plus retention, PITR, fixture, cdk-nag and "not wired yet" bullets; the "arrive in S04" line is gone. §10: the dev-deploy row mentions S04, and "Deploy notes (S04)" records the diff, deploy, physical names, table checks, the `ContinuousBackupsStatus` vs `PointInTimeRecoveryStatus` reading and the trigger run, with prod not deployed (Q7). §12 item 12: still open, for whichever of S06 and S07 grants on CourtSubscription first. Beyond the listed sections, to keep the doc consistent: the §4 tree and paragraph, §8's DDB3 row and acknowledgement table (two S04 rows), and §11's DynamoDB cost row.
  - [x] 13.4 Mark S04 done in SPEC_IMPLEMENTATION_PLAN.md
    - Status, evidence and scope changes (D6, D9, D14, D18, the Q7 deploy scope, the missing `cdk-reviewer`); hand-offs to S05 (`close` wiring, `UpdateItem` grant), S06 and S07 (repository wiring, §12 item 12, `decodePreferencesChange`)
    - Check README.md for anything S04 changes; edit only if a command or table listing is out of date
    - _Requirements: 21.4_
    - Result: the S04 entry in `docs/development/SPEC_IMPLEMENTATION_PLAN.md` gains a Status row (done, with the evidence from tasks 9, 10.2, 11 and 12; prod not deployed) and a Scope changes row, in the S02/S03 format. The Scope changes row covers Q7, D15, D6, D5, D9, D14, D18, D10/Q2, the pre-existing uncommitted work, the property tests and the hand-offs to S05, S06 and S07. It includes the stale "Until S04 …" sentence in `SlotRepository.ts` (lines 6–10), left for the next spec that touches `application/`. It also lists the deletion of the `"S03 R12.7 the slot contract's patterns option"` block as **awaiting the user's confirmation** at branch review (R19.7). README.md had two out-of-date table listings, now fixed: "Repository status" now names the three new tables in `TennisDev-Stateful`, and the `DataTables.ts` line in Project Structure lists all four tables. No command in README.md changed. No other file was edited.
  - [x] 13.5 Run the final verify
    - Run `npm run verify` and paste the summary here
    - _Requirements: 21.5_
    - Result: every check passed and nothing was changed except this note. `npm run verify` passed all 8 steps after the 13.1–13.4 doc edits; `audit` lists the same 18 moderate Jest-chain advisories as task 9, left alone. Unit: 103 suites, 1780 tests. Integration: 5 suites, 112 tests. Infrastructure: 10 suites, 885 tests, 5 snapshots passed. No property test failed. Nothing is staged, and `docker ps -a` lists the same containers before and after the run, none of them DynamoDB Local.
      ```
      Verify summary:
        PASS  typecheck                5.9s
        PASS  lint                     8.6s
        PASS  layer-rules              0.8s
        PASS  unit                     6.3s
        PASS  integration              8.6s
        PASS  infrastructure-tests    15.7s
        PASS  synth                    5.9s
        PASS  audit                    1.3s
      All 8 steps passed.
      ```

## Notes

- Tasks marked with `*` are optional property tests (design Testing Strategy). The user plans to run them, as in S02
  and S03. Every other test sub-task is required, because it is the test-first step for the sub-task after it.
- `spec-reviewer` and `cdk-reviewer` don't exist (S00 deferred, D15). The user's branch review at gate 4 and review of
  the `cdk diff` in 12.1 replace them.
- No test calls AWS or the live Better API. DynamoDB Local runs only in the integration project. The only live calls
  are the USER-RUN steps in task 12.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting
  snapshots and fixtures.
- Changes are left uncommitted for the user to review and commit. Never stage `better-d7.json` or any
  `tasks.meta.json`.
- Cost: three on-demand tables and PITR on a table of a few KB, well under £5 a month (design Cost section).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1"] },
    { "id": 1, "tasks": ["1.2", "3.2"] },
    { "id": 2, "tasks": ["1.3", "2.2"] },
    { "id": 3, "tasks": ["2.3", "4.1", "5.1", "6.1", "7.1", "8.1"] },
    { "id": 4, "tasks": ["4.2", "5.2", "6.2", "7.2"] },
    { "id": 5, "tasks": ["5.3", "6.3", "7.3", "8.2"] },
    { "id": 6, "tasks": ["8.3"] },
    { "id": 7, "tasks": ["9"] },
    { "id": 8, "tasks": ["10.1"] },
    { "id": 9, "tasks": ["10.2"] },
    { "id": 10, "tasks": ["11"] },
    { "id": 11, "tasks": ["12.1"] },
    { "id": 12, "tasks": ["12.2"] },
    { "id": 13, "tasks": ["12.3", "12.4"] },
    { "id": 14, "tasks": ["13.1", "13.2", "13.3", "13.4"] },
    { "id": 15, "tasks": ["13.5"] }
  ]
}
```
