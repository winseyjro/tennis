# Requirements Document

## Introduction

S04 (`04-persistence-adapters`) writes the DynamoDB implementations of the four repository ports S03 fixed, and adds
the three tables they need to `DataTables` in `StatefulStack`. Each repository passes the same contract suite as its
in-memory fake, run against DynamoDB Local. No Lambda, IAM statement, environment variable or composition builder is
added, so the deployed skeleton keeps doing exactly what it does today.

These requirements are derived from [design.md](./design.md). Decision IDs (`Dn`) refer to its Decisions table and
`Qn` to its resolved Open questions. Criterion IDs are written `R<n>.<m>` elsewhere (for example R5.2 is
Requirement 5, criterion 2). Access patterns `AP-xx` are those of DATA_MODEL.md §2, and "the §3 example item" for a
table is the example JSON in DATA_MODEL.md §3.1 to §3.4.

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/04-persistence-adapters`.
- **Dynamo_Table**: the `DynamoTable` class in `backend/src/adapters/dynamodb/DynamoTable.ts`.
- **Recording_Client**: S02's unit-test `DynamoDBDocumentClient` whose `send` is replaced by a recorder that answers
  with scripted replies (SOFTWARE_ARCHITECTURE.md §9).
- **Cursor_Codec**: `backend/src/adapters/dynamodb/cursor.ts`.
- **Notification_Cursor_Check**: `startKeyFor` and `cursorFor` in
  `backend/src/adapters/dynamodb/notification-history/notificationHistoryKeys.ts`.
- **Fake_Cursor_Rules**: the cursor checks of `backend/test/fakes/InMemoryNotificationRepository.ts`, in its order and
  with its reason strings.
- **Slot_Adapter**: `DynamoSlotRepository` (CourtAvailability).
- **Preferences_Adapter**: `DynamoPreferencesRepository` (UserPreferences).
- **Subscription_Adapter**: `DynamoSubscriptionRepository` (CourtSubscription).
- **Notification_Adapter**: `DynamoNotificationRepository` (NotificationHistory).
- **Adapters**: the four classes above.
- **Item_Schema**: a table's strict Zod schema in its `<Table>Item.ts`.
- **Mapper**: a table's `toItem` and `toDomain` functions in its `<table>Mapper.ts`.
- **Preferences_Decoder**: `decodePreferencesChange` in `backend/src/adapters/dynamodb/streams/`.
- **Slot_Decoder**: S02's `decodeSlotChange`.
- **Contract_Suites**: the four suites in `backend/test/contract/*.contract.ts`.
- **Fakes**: the in-memory repositories in `backend/test/fakes/`.
- **DynamoDB_Local**: the container the integration Jest project starts (S02 D17).
- **Harness**: `backend/test/integration/dynamoLocal.ts`.
- **Table_Fixtures**: the JSON files in `backend/test/fixtures/tables/`, one per table.
- **Data_Tables**: the `DataTables` construct in `infrastructure/lib/constructs/DataTables.ts`.
- **Stateful_Tables**: the `StatefulTables` interface in `infrastructure/lib/stacks/StatefulStack.ts`.
- **Stage_Config**: a `StageConfig` value; `retainData` is its data-retention flag.
- **App_Snapshots**: the `TennisDev-App` and `TennisProd-App` entries in
  `infrastructure/test/__snapshots__/snapshot.test.ts.snap`.
- **Verify_Command**: `npm run verify`, with its eight steps.
- **Dev_Trigger**: the script run by `npm run trigger:dev` (S02 D34).
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.

## Requirements

### Requirement 1: Single-item reads and conditional updates

**User Story:** As a developer, I want `DynamoTable` to read one item and update one item with an optional guard, so
that repositories turn failed guards into results without catching SDK errors themselves.

#### Acceptance Criteria

1. WHEN `get(key)` is called, THE Dynamo_Table SHALL send one GetItem with its table name and `key`, without `ConsistentRead: true`, and SHALL return the item, or `undefined` when DynamoDB returns none.
2. WHEN `update(input)` is called, THE Dynamo_Table SHALL send one UpdateItem with its table name and every field of `input` unchanged, and SHALL return true when the call succeeds.
3. IF the UpdateItem fails with `ConditionalCheckFailedException` and `input` has a `ConditionExpression`, THEN THE Dynamo_Table SHALL return false.
4. IF the UpdateItem fails with any other error, or with `ConditionalCheckFailedException` when `input` has no `ConditionExpression`, THEN THE Dynamo_Table SHALL reject with that error unchanged.
5. THE Dynamo_Table SHALL keep the behaviour of `queryAll` and `put` unchanged.

### Requirement 2: One page of a query

**User Story:** As a developer, I want a query that reads exactly one page, so that AP-07 and AP-11 never read more
than their limit.

#### Acceptance Criteria

1. WHEN `queryPage(input, { limit, startKey })` is called, THE Dynamo_Table SHALL send exactly one Query with its table name, the fields of `input`, `Limit` equal to `limit`, and `ExclusiveStartKey` equal to `startKey` when one is given.
2. THE Dynamo_Table SHALL return the page's items in the order DynamoDB returned them, and its `LastEvaluatedKey` as `lastEvaluatedKey`, or `undefined` when the reply has none.
3. WHILE the reply has a `LastEvaluatedKey`, THE Dynamo_Table SHALL NOT send a further Query for the same call.

### Requirement 3: Batch writes with retry

**User Story:** As a developer, I want batch writes that chunk and retry unprocessed items, so that the subscription
sync can write any number of rows (D3).

#### Acceptance Criteria

1. WHEN `batchWrite(puts, deletes)` is called with no puts and no deletes, THE Dynamo_Table SHALL send no request.
2. WHEN `batchWrite` is called, THE Dynamo_Table SHALL send the puts as PutRequests followed by the deletes as DeleteRequests, in chunks of at most 25 requests in that order, one chunk at a time.
3. WHEN a BatchWriteItem reply holds `UnprocessedItems` for the table, THE Dynamo_Table SHALL resend exactly those requests, after waiting `random() × min(1000, 50 × 2^(attempt − 1))` milliseconds, where `attempt` is the number of requests already sent for the chunk.
4. IF a chunk still has unprocessed requests after 6 requests, THEN THE Dynamo_Table SHALL reject with an Error naming the table, the number left unprocessed and the attempt count, and SHALL send no request for any later chunk.
5. IF a BatchWriteItem request fails, THEN THE Dynamo_Table SHALL reject with that error unchanged and SHALL send no further request.
6. THE Dynamo_Table SHALL accept optional `sleep` and `random` functions through its constructor, defaulting to a timer and `Math.random`, so tests run without real waits.

### Requirement 4: Notification cursors

**User Story:** As a user, I want my history cursor to open only my own history, so that nobody can page through
another user's notifications (SOFTWARE_ARCHITECTURE.md §6.2 rule 6, D4).

#### Acceptance Criteria

1. THE Notification_Cursor_Check SHALL encode a key `{ userId, sentAt }` as base64url of the JSON object with `userId` first and `sentAt` second, which is the format the Fakes issue.
2. WHEN `startKeyFor(cursor, caller)` is given a cursor that `cursorFor` produced for a key whose `userId` is the caller's, THE Notification_Cursor_Check SHALL return that key.
3. IF the cursor is empty or doesn't re-encode to itself as base64url, isn't JSON, isn't a JSON object, doesn't hold exactly `userId` and `sentAt`, holds a non-string `userId` or `sentAt`, or holds a `sentAt` that isn't in `toISOString` form, THEN THE Notification_Cursor_Check SHALL throw `ValidationError("Invalid page request", [reason])` with the Fake_Cursor_Rules reason for the first rule that fails.
4. IF the cursor's `userId` isn't the caller's, THEN THE Notification_Cursor_Check SHALL throw `ValidationError("Invalid page request", ["cursor was not issued for this user"])`.
5. THE Cursor_Codec SHALL hold no attribute name of any table.

### Requirement 5: Closing a slot (AP-03)

**User Story:** As the worker, I want to mark a vanished slot closed with a guard, so that S05 can close slots without
recreating expired ones or writing no-op updates.

#### Acceptance Criteria

1. WHEN `close(slotId, at)` is called for a stored open slot, THE Slot_Adapter SHALL send one UpdateItem setting `available` to false and `updatedAt` to `at.toISOString()` with the condition `attribute_exists(courtDate) AND available = :true`, and SHALL return true.
2. WHEN `close` is called for a slot that's already closed, THE Slot_Adapter SHALL return false and SHALL NOT change the stored item.
3. WHEN `close` is called for a slot with no stored item, THE Slot_Adapter SHALL return false and SHALL NOT create an item.
4. WHEN `close` succeeds, THE Slot_Adapter SHALL leave every other attribute of the stored item unchanged.

### Requirement 6: Open slots of a court-day (AP-06) and the full slot port

**User Story:** As the notifier, I want the open slots for one court-day, so that emails list only bookable slots.

#### Acceptance Criteria

1. WHEN `listOpenForCourtDay(courtId, date)` is called, THE Slot_Adapter SHALL query only the partition `<courtId>#<date>` with the filter `available = :true` and SHALL return exactly the stored open slots of that court-day, each parsed with the CourtAvailability Item_Schema.
2. IF a returned item fails the CourtAvailability Item_Schema, THEN THE Slot_Adapter SHALL reject with a ValidationError naming the item key.
3. THE Slot_Adapter SHALL declare `implements SlotRepository`.
4. THE slot Contract_Suite SHALL have no `patterns` option, no `BaseSlotRepository` type and no overloads for a partial repository, and its case names SHALL be unchanged (D14).

### Requirement 7: UserPreferences items

**User Story:** As a developer, I want one stored shape for preferences, read and checked in one place, so that a bad
item fails loudly at the adapter.

#### Acceptance Criteria

1. THE UserPreferences Item_Schema SHALL accept exactly the attributes `userId`, `email`, optional `name`, `courts` (a list of strings), `dayTimeWindows` (a list of `{ day, hourStart, hourEnd }` integers, with no other field), `active`, `createdAt` and `updatedAt` (both ISO 8601 UTC), and SHALL reject any other attribute.
2. WHEN `toItem(preferences, at)` is called, THE Mapper SHALL return the DATA_MODEL.md §3.1 attributes with `courts` in the preferences' order, windows in the preferences' order, `name` omitted when undefined, and `createdAt` and `updatedAt` equal to `at.toISOString()`.
3. WHEN `toDomain(item)` is given an item that passes the Item_Schema, THE Mapper SHALL return `Preferences.restore` of its values, with a court ID outside the catalogue accepted.
4. IF an item fails the Item_Schema or `Preferences.restore`, THEN THE Mapper SHALL throw a ValidationError naming `userId` and every failing field.
5. THE Mapper SHALL map the §3.1 example item to Preferences and back to the same item, given its `createdAt` as `at`.

### Requirement 8: Preferences repository (AP-05, AP-09, AP-10)

**User Story:** As the API and the notifier, I want to read and save one user's preferences, so that saved choices
survive and drive notifications.

#### Acceptance Criteria

1. WHEN `get(userId)` is called for a user with no item, THE Preferences_Adapter SHALL return null.
2. WHEN `get(userId)` is called for a user with an item, THE Preferences_Adapter SHALL read it with one eventually consistent GetItem and return the mapped Preferences.
3. WHEN `save(preferences, at)` is called, THE Preferences_Adapter SHALL send one UpdateItem keyed by `userId` that sets every attribute from `toItem(preferences, at)` through `ExpressionAttributeNames`, sets `createdAt` with `if_not_exists`, and has no condition.
4. WHEN `save` is called with preferences whose `name` is undefined, THE Preferences_Adapter SHALL remove any stored `name`.
5. WHEN a user saves twice, THE Preferences_Adapter SHALL keep the first save's `createdAt` and SHALL store the second save's `updatedAt` and every other field.
6. THE Preferences_Adapter SHALL store the §3.1 example item exactly when saving its Preferences with `at` equal to its `createdAt`.

### Requirement 9: CourtSubscription items

**User Story:** As a developer, I want subscription rows read and written through one schema, so that both read paths
validate what they get.

#### Acceptance Criteria

1. THE CourtSubscription Item_Schema SHALL accept exactly `courtDayHour` (a string `CourtDayHour.parse` accepts) and `userId` (a string `UserId.of` accepts), and SHALL reject any other attribute.
2. THE Mapper SHALL map a row `(key, userId)` to `{ courtDayHour: key.toString(), userId: userId.value }` and back to the same key and user.
3. IF an item fails the Item_Schema, THEN THE Mapper SHALL throw a ValidationError naming the item key and every failing field.
4. THE courtSubscriptionKeys module SHALL export the index name `SubscriptionsByUser`, which the Subscription_Adapter uses for AP-12.

### Requirement 10: Subscription repository (AP-04, AP-12, AP-13)

**User Story:** As the stream handler and the sync, I want to find a key's users and a user's keys and change a user's
rows, so that openings reach exactly the subscribed users.

#### Acceptance Criteria

1. WHEN `userIdsFor(key)` is called, THE Subscription_Adapter SHALL query only the partition `key.toString()` on the table, over every result page, with no `ProjectionExpression`, and SHALL return the parsed user of each item (D6).
2. WHEN `keysFor(userId)` is called, THE Subscription_Adapter SHALL query the `SubscriptionsByUser` index for `userId`, over every result page, and SHALL return the parsed key of each item.
3. WHEN `apply(userId, add, remove)` is called with a key that appears in both lists, THE Subscription_Adapter SHALL reject with a ValidationError and SHALL send no request.
4. WHEN `apply` is called otherwise, THE Subscription_Adapter SHALL remove repeats from each list by key value and SHALL call `batchWrite` with one put per added key and one delete per removed key for that user.
5. WHEN `apply` is called with more than 25 keys in total, THE Subscription_Adapter SHALL store every added row and remove every removed row.
6. WHEN `apply` is called with two empty lists, THE Subscription_Adapter SHALL send no request.

### Requirement 11: NotificationHistory items

**User Story:** As a developer, I want one stored shape for sent notifications, so that the history page and the
dedupe check read the same data.

#### Acceptance Criteria

1. THE NotificationHistory Item_Schema SHALL accept exactly `userId`, `sentAt` (in `toISOString` form), `slotIds` (at least one string), `slotCount` (equal to the length of `slotIds`), `deliveryStatus` (`sent`, `failed` or `bounced`), optional `sesMessageId` and `ttl` (a non-negative integer), and SHALL reject any other attribute.
2. WHEN `toItem(notification)` is called, THE Mapper SHALL return `slotIds` in the notification's sorted order, `slotCount`, `sesMessageId` from `messageId` (omitted when undefined), and `ttl` equal to ⌊`sentAt` milliseconds / 1000⌋ + 7,776,000.
3. WHEN `toDomain(item)` is given an item that passes the Item_Schema, THE Mapper SHALL return `Notification.create` of its values with each slot ID read by `SlotId.parse`.
4. IF an item fails the Item_Schema or `Notification.create`, THEN THE Mapper SHALL throw a ValidationError naming the item key and every failing field.
5. THE Mapper SHALL map the §3.4 example item to a Notification and back to the same item.

### Requirement 12: Latest and recorded notifications (AP-07, AP-08)

**User Story:** As the notifier, I want the latest notification and a guarded record, so that I never email the same
set twice or overwrite a sent record.

#### Acceptance Criteria

1. WHEN `latestFor(userId)` is called, THE Notification_Adapter SHALL send exactly one Query on the user's partition with `ScanIndexForward` false and `Limit` 1, and SHALL return the parsed item, or null when there is none.
2. WHEN `record(notification)` is called and the user has no item with that `sentAt`, THE Notification_Adapter SHALL write `toItem(notification)` with the condition `attribute_not_exists(sentAt)` and SHALL return true.
3. WHEN `record` is called and the user already has an item with that `sentAt`, THE Notification_Adapter SHALL return false and SHALL leave the stored item unchanged.

### Requirement 13: Paged history (AP-11)

**User Story:** As a user, I want my notification history in pages, newest first, so that a long history loads in
small pieces.

#### Acceptance Criteria

1. IF `listFor(userId, page)` is given a `limit` that isn't an integer from 1 to 100, THEN THE Notification_Adapter SHALL reject with `ValidationError("Invalid page request", …)` before checking the cursor and before sending any request.
2. IF the cursor fails the Notification_Cursor_Check for `userId`, THEN THE Notification_Adapter SHALL reject with that ValidationError and SHALL send no request.
3. WHEN `listFor` is called with a valid page request, THE Notification_Adapter SHALL send one Query on the caller's partition with `ScanIndexForward` false, `Limit` equal to `limit` and `ExclusiveStartKey` from the cursor, and SHALL return the parsed items in that order.
4. WHEN the Query returns a `LastEvaluatedKey`, THE Notification_Adapter SHALL return as `nextCursor` the `cursorFor` of that key, after checking it holds string `userId` and `sentAt`; otherwise `nextCursor` SHALL be null.

### Requirement 14: Preferences stream decoding

**User Story:** As the subscription sync (wired in S07), I want each UserPreferences stream record as a user ID and
their current preferences, so that the sync reads the same stored shape as the repository (D9).

#### Acceptance Criteria

1. WHEN the Preferences_Decoder is given an INSERT or MODIFY record, THE Preferences_Decoder SHALL return `{ userId, current }`, with `userId` from `dynamodb.Keys` and `current` the NewImage mapped by the UserPreferences Mapper.
2. WHEN the Preferences_Decoder is given a REMOVE record, THE Preferences_Decoder SHALL return `{ userId, current: null }` with `userId` from `dynamodb.Keys`, without reading any image.
3. IF a record has no `dynamodb` section, no readable `Keys`, an invalid `userId` key, an INSERT or MODIFY without NewImage, a NewImage that fails the Item_Schema or `Preferences.restore`, a NewImage whose `userId` differs from the key, or an unsupported `eventName`, THEN THE Preferences_Decoder SHALL throw a ValidationError naming the record's key.
4. THE Slot_Decoder SHALL keep its behaviour and messages unchanged after its unmarshalling and key-description helpers move to a shared module (D16).

### Requirement 15: Shared item error formatting

**User Story:** As a developer, I want one way of describing schema failures, so that every table reports bad items
the same way (D16).

#### Acceptance Criteria

1. THE four Mappers SHALL describe Item_Schema failures through one shared module in `backend/src/adapters/dynamodb/`.
2. THE CourtAvailability Mapper SHALL produce the same ValidationError messages and details as before the move, with its existing tests unchanged.

### Requirement 16: Contract suites on DynamoDB Local

**User Story:** As a developer, I want every repository contract to run against DynamoDB Local, so that the fakes the
use cases are tested with behave like the real tables.

#### Acceptance Criteria

1. THE integration project SHALL run each of the four Contract_Suites against its Adapter on DynamoDB_Local, each in its own test file with its own table, with `propertyRuns: 25`.
2. THE slot Contract_Suite run on DynamoDB_Local SHALL cover AP-01, AP-02, AP-03 and AP-06.
3. THE Harness SHALL create each table from its Table_Fixture, enabling a stream only when the fixture names a stream view type and creating every global secondary index the fixture lists.
4. THE Table_Fixtures SHALL include `user-preferences.json`, `court-subscription.json` and `notification-history.json` next to `court-availability.json`.
5. THE Contract_Suites SHALL keep passing against the Fakes with unchanged case names and expectations.
6. THE integration tests SHALL check, for each new table, that the stored item equals the §3 example item, that an item failing its Item_Schema makes the read reject with a ValidationError naming the key, and that reads return nothing from neighbouring partitions.

### Requirement 17: The three new tables

**User Story:** As the owner, I want the UserPreferences, CourtSubscription and NotificationHistory tables defined as
DATA_MODEL.md §3 describes, so that S06 and S07 can wire their Lambdas to them.

#### Acceptance Criteria

1. THE Data_Tables SHALL create `TableV2`s with construct IDs `UserPreferences`, `CourtSubscription` and `NotificationHistory`, alongside the unchanged `CourtAvailability`.
2. THE UserPreferences table SHALL have partition key `userId` (S), no sort key, no index, a `NEW_AND_OLD_IMAGES` stream and no TTL.
3. THE CourtSubscription table SHALL have partition key `courtDayHour` (S), sort key `userId` (S), no stream, no TTL, and one global secondary index `SubscriptionsByUser` with partition key `userId`, sort key `courtDayHour` and projection `KEYS_ONLY`.
4. THE NotificationHistory table SHALL have partition key `userId` (S), sort key `sentAt` (S), no index, no stream and TTL on `ttl`.
5. THE four tables SHALL use on-demand billing, the AWS-owned encryption key, one replica in the stack's region and no `TableName`.
6. THE key schema, attribute definitions, stream view type and indexes of each synthesised table SHALL equal those in its Table_Fixture.
7. THE Stateful_Tables SHALL expose `courtAvailability`, `userPreferences`, `courtSubscription` and `notificationHistory`, each the table Data_Tables synthesises.

### Requirement 18: Retention, recovery and stable identity

**User Story:** As the owner, I want prod tables protected and their identity fixed, so that no deploy can replace or
delete stored data by accident.

#### Acceptance Criteria

1. WHERE `retainData` is true, THE Data_Tables SHALL give each table DeletionPolicy and UpdateReplacePolicy `Retain` and deletion protection on.
2. WHERE `retainData` is false, THE Data_Tables SHALL give each table DeletionPolicy and UpdateReplacePolicy `Delete` and deletion protection off.
3. THE UserPreferences table SHALL have point-in-time recovery on in every stage, and the other three tables SHALL have it off (D10, Q2).
4. THE infrastructure tests SHALL lock each table's logical ID to the value captured at its first synthesis, in both Stateful stacks, with `DataTablesCourtAvailabilityDAB38167` unchanged.
5. THE Data_Tables SHALL carry exactly one `AwsSolutions-DDB3` acknowledgement with a reason on each of the three tables with PITR off, and none on UserPreferences.
6. THE app SHALL synthesise with cdk-nag and RequireRetention reporting no error, and `npm run synth` SHALL succeed for all five stacks.

### Requirement 19: Nothing deployed changes behaviour

**User Story:** As the owner, I want S04 to add storage without changing what runs, so that the skeleton keeps working
while later specs wire the new repositories.

#### Acceptance Criteria

1. THE Repository SHALL add no Lambda function, IAM statement, environment variable, event source mapping or composition builder.
2. THE App_Snapshots SHALL differ from `main` only in `S3Key` lines.
3. THE files under `backend/src/application/` and `backend/src/domain/` SHALL be unchanged.
4. THE Fakes SHALL be unchanged.
5. THE Repository SHALL add no dependency to any `package.json`.
6. THE files under `legacy/`, `har/` and `docs/reference/`, root `SPEC.md` and `ARCHITECTURE.md` SHALL be unchanged.
7. THE S02 and S03 tests SHALL pass with unchanged case names and expectations, apart from the slot Contract_Suite's removed `patterns` option, the integration slot run's options, and the infrastructure tests' table lists.
8. WHEN a task changes a file that a Lambda bundle imports, THE Agent SHALL regenerate the App_Snapshots and confirm only `S3Key` lines changed.

### Requirement 20: Dev deploy

**User Story:** As the owner, I want the new tables in dev with the CourtAvailability table untouched, so that S05 to
S07 build on a real stage.

#### Acceptance Criteria

1. WHEN the User runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`, THE diff SHALL show three new tables in `TennisDev-Stateful`, no change to the CourtAvailability table, and only Lambda code changes in `TennisDev-App`.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/`, immediately after the Agent's `npm run build` and Verify_Command have passed, both stacks SHALL reach `UPDATE_COMPLETE` in eu-west-2.
3. WHEN the User describes the three new tables, THE output SHALL show their key schemas, the UserPreferences stream, the `SubscriptionsByUser` index, TTL on NotificationHistory, and PITR on UserPreferences only.
4. WHEN the User runs `aws-vault exec tennis -- npm run trigger:dev` after the deploy, THE Dev_Trigger SHALL exit with code 0.
5. THE deploy commands in this spec SHALL name only `TennisDev-Stateful` and `TennisDev-App`.

### Requirement 21: Documentation close-out

**User Story:** As a developer, I want the architecture docs to match what S04 built, so that S05 to S07 start from
accurate tables and adapter behaviour.

#### Acceptance Criteria

1. THE DATA_MODEL.md SHALL describe as built: the status line, AP-04 without a projection (D6), AP-10 with aliases, `if_not_exists` and `REMOVE` (D5), AP-13's retry numbers (D3), the §3.4 `sentAt` range note (D18), and §8 Q3 answered (PITR off on NotificationHistory).
2. THE SOFTWARE_ARCHITECTURE.md SHALL describe `DynamoTable`'s methods, the cursor module and `decodePreferencesChange` as built, and SHALL no longer describe the transitional `Pick` on `DynamoSlotRepository` or the contract `patterns` option.
3. THE INFRASTRUCTURE.md SHALL describe all four tables as built in §2 and §6.1, with their logical IDs and PITR settings, and SHALL keep §12 item 12 open for S06 and S07.
4. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S04 as done and record its scope changes and hand-offs.
5. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary SHALL be recorded in the final task.
