# Requirements Document

## Introduction

S03 (`03-domain-model`) builds the rest of the domain and application core: every value object, entity and domain
service from SOFTWARE_ARCHITECTURE.md §4, every port from §5.2, the six use cases S02 didn't build, `EmailComposer`,
in-memory fakes for every new port and a shared contract suite for each repository port. Everything is tested with
unit tests against fakes. No Lambda, adapter, table or construct is added, and the deployed S02 skeleton keeps doing
exactly what it does today.

These requirements are derived from [design.md](./design.md); decision IDs (`Dn`) refer to its Decisions table and
`Qn` to its resolved Open questions. Criterion IDs are written `R<n>.<m>` elsewhere (for example R3.3 is
Requirement 3, criterion 3). Access patterns `AP-xx` are those of DATA_MODEL.md §2. S03 defines the ports for AP-01 to
AP-13 and builds the use cases that call them; the DynamoDB implementations of AP-03 to AP-13 are S04 scope (D13).

Days are London calendar days with 0 = Sunday, hours are London wall-clock hours of a slot's start time, and `hourEnd`
is exclusive (D3, D4, D5).

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/03-domain-model`.
- **Backend**: the `backend` npm workspace, with source under `backend/src/`.
- **London_Date**: the `LondonDate` value object in `backend/src/domain/shared/LondonDate.ts`.
- **Day_Of_Week**: the `DayOfWeek` type, an integer 0 (Sunday) to 6 (Saturday).
- **Clock_Change_Sundays**: 2026-03-29, 2026-10-25, 2027-03-28 and 2027-10-31, the UK clock-change days used in tests.
- **User_Id**: the `UserId` value object: a lowercase UUID (a Cognito `sub`).
- **Slot_Id**: the `SlotId` value object: court ID, London date and `HH:mm` start time, written
  `<courtId>#<YYYY-MM-DD>#<HH:mm>`.
- **Court_Slot**: the `CourtSlot` entity, with `isOpen`, `spaces`, `costPence` and `bookingUrl`.
- **Court_Catalogue**: the `CourtCatalogue` class; the production instance is built from `COURTS` in
  `backend/src/domain/courts/courts.ts`.
- **Not_Found_Error**: the `NotFoundError` class in `backend/src/domain/shared/errors.ts`.
- **Day_Time_Window**: the `DayTimeWindow` value object: a day and the hours `hourStart` (inclusive) to `hourEnd`
  (exclusive).
- **Court_Day_Hour**: the `CourtDayHour` value object, the AP-04 subscription key, written `<courtId>#<day>#<hour>`.
- **Preferences**: the `Preferences` entity: identity fields, courts, windows and `active`.
- **Preference_Policy**: the `PreferencePolicy` object passed to `Preferences.create`: a Court_Catalogue,
  `maxCourts` and `maxSubscriptionRows`.
- **Preferences_Input**: the `PreferencesInput` object that `Preferences.create` validates.
- **Subscription_Plan**: the `SubscriptionPlan` domain service whose `reconcile` returns `add` and `remove` lists.
- **Slot_Change_Detector**: the `SlotChangeDetector` domain service whose `diff` returns `toWrite` and `toClose`.
- **Slot_Change**: the S02 `SlotChange` value: optional `before` and an `after` Court_Slot.
- **Notification**: the `Notification` entity: one sent email's user, `sentAt`, slot IDs, delivery status and message
  ID.
- **Slot_Repository**: any implementation of the `SlotRepository` port.
- **Preferences_Repository**, **Subscription_Repository**, **Notification_Repository**: any implementation of the
  `PreferencesRepository`, `SubscriptionRepository` and `NotificationRepository` ports.
- **Contract_Suite**: one of the shared test suites in `backend/test/contract/` that every implementation of a
  repository port must pass.
- **In_Memory_Fakes**: the test implementations in `backend/test/fakes/`: `InMemorySlotRepository`,
  `InMemoryPreferencesRepository`, `InMemorySubscriptionRepository` and `InMemoryNotificationRepository`.
- **Recording_Email_Sender**: the `RecordingEmailSender` fake of the `EmailSender` port.
- **Recording_User_Notification_Queue**: the `RecordingUserNotificationQueue` fake of the `UserNotificationQueue`
  port.
- **User_Notification_Message**: the Zod schema and type in `backend/src/application/ports/UserNotificationQueue.ts`
  for one user-notification queue message body, `{ "userId": "<id>" }`.
- **Find_Subscribers**: the `FindSubscribersForOpenedSlots` use case.
- **Notify_User**: the `NotifyUser` use case.
- **Sync_Subscriptions**: the `SyncSubscriptions` use case.
- **Get_Preferences**, **Save_Preferences**, **List_Notifications**: the `GetPreferences`, `SavePreferences` and
  `ListNotifications` use cases.
- **Email_Composer**: the `EmailComposer` application service in `backend/src/application/services/EmailComposer.ts`.
- **Check_Court_Availability**: the S02 `CheckCourtAvailability` use case.
- **Dynamo_Slot_Repository**: the S02 `DynamoSlotRepository` adapter class.
- **DynamoDB_Local**: the `amazon/dynamodb-local` container that the integration Jest project starts (S02).
- **Domain_Import_Scan**: the test `backend/test/unit/architecture/domain-imports.test.ts`.
- **Jest_Config**: the root `jest.config.mjs`.
- **Verify_Command**: `npm run verify` (S01), with its eight steps.
- **App_Snapshots**: the `TennisDev-App` and `TennisProd-App` entries in
  `infrastructure/test/__snapshots__/snapshot.test.ts.snap`.
- **Legacy_Tests**: `legacy/lambda/tests/userStore.test.ts`, with 12 cases (7 under `slotMatchesDayAndTime`, 5 under
  `slotMatchesCourt`).
- **Dev_Trigger**: the S02 script run by `npm run trigger:dev` (S02 D34).
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.

## Requirements

### Requirement 1: London weekdays

**User Story:** As a developer, I want a London date to know its weekday, so that matching never depends on UTC or on
clock changes.

#### Acceptance Criteria

1. WHEN `dayOfWeek()` is called on a London_Date, THE London_Date SHALL return its Day_Of_Week, with 0 for Sunday and 6 for Saturday (for example 2026-12-27 gives 0 and 2026-11-13 gives 5).
2. THE London_Date SHALL return 0 from `dayOfWeek()` for each of the Clock_Change_Sundays, computed from the calendar date alone.
3. WHEN `LondonDate.today(now).next(n)` is computed for any instant `now` and any `n` from 1 to 14, THE London_Date SHALL give dates whose weekdays each follow the previous date's weekday modulo 7, and whose first weekday equals the Europe/London weekday of `now`.
4. WHEN `LondonDate.today` is given the instant of 00:30 London time on any of the Clock_Change_Sundays, THE London_Date SHALL equal that Sunday's date.
5. THE `isDayOfWeek` function SHALL return true exactly for the integers 0 to 6.

### Requirement 2: Identifiers and lookups

**User Story:** As a developer, I want user and slot identifiers that validate and parse in one place, so that
malformed values fail where they enter the system.

#### Acceptance Criteria

1. IF `UserId.of` receives a value that is not a lowercase UUID of 8-4-4-4-12 hexadecimal digits, THEN `UserId.of` SHALL throw a `ValidationError` that names the value.
2. WHEN `SlotId.parse` receives the `toString()` of any valid Slot_Id, THE Slot_Id SHALL equal the original; IF the string is not `<courtId>#<YYYY-MM-DD>#<HH:mm>` with a valid court ID, date and start time, THEN `SlotId.parse` SHALL throw a `ValidationError`.
3. WHEN `startHour()` is called, THE Slot_Id SHALL return the hour of its start time as an integer from 0 to 23 (`00:00` gives 0, `10:30` gives 10, `23:59` gives 23).
4. WHEN `CourtCatalogue.find` is called, THE Court_Catalogue SHALL return the court with that ID, or `undefined` for an ID not in the catalogue, without throwing.
5. THE Not_Found_Error SHALL be an `Error` whose `name` is `NotFoundError` and that keeps its message.

### Requirement 3: Day-and-time windows

**User Story:** As a user, I want a time window to mean the slots that start inside it, so that "10 to 14" gives me
the 10:00 to 13:59 starts and nothing at 14:00.

#### Acceptance Criteria

1. IF `DayTimeWindow.of` receives a `day` that is not an integer from 0 to 6, or `hourStart` and `hourEnd` that are not integers with `0 ≤ hourStart < hourEnd ≤ 24`, THEN `DayTimeWindow.of` SHALL throw a `ValidationError` with one detail per failing field.
2. WHEN `contains(slotId)` is called, THE Day_Time_Window SHALL return true exactly when `slotId.date.dayOfWeek()` equals `day` and `hourStart ≤ slotId.startHour() < hourEnd`.
3. THE Day_Time_Window SHALL treat `hourEnd` as exclusive, so that `{ day: 0, hourStart: 11, hourEnd: 14 }` contains Sunday 11:00 and 13:30 slots and does not contain Sunday 10:00 or 14:00 slots.
4. WHEN a slot starts at 10:30, THE Day_Time_Window SHALL contain the slot exactly when hour 10 is in the window, so that `{ d, 10, 11 }` contains it and `{ d, 11, 12 }` does not.
5. THE Day_Time_Window `{ d, 0, 24 }` SHALL contain every slot on day `d` whose start time is from 00:00 to 23:59.
6. WHEN `hours()` is called, THE Day_Time_Window SHALL return the integers `hourStart` to `hourEnd − 1` in ascending order.
7. WHEN `overlaps(other)` is called, THE Day_Time_Window SHALL return true exactly when both windows have the same day and at least one hour in common, so that adjacent windows `{ d, 10, 12 }` and `{ d, 12, 14 }` do not overlap.
8. WHEN a slot's date is one of the Clock_Change_Sundays, THE Day_Time_Window SHALL give the same `contains` result for start times 00:00, 01:00, 01:30 and 02:00 as for the same start times on the Sunday seven days earlier.

### Requirement 4: Subscription keys

**User Story:** As a developer, I want one key type for "court, day, hour", so that the stream handler's lookup and
the subscription rows use the same format.

#### Acceptance Criteria

1. IF `CourtDayHour.of` receives a court ID that fails `CourtId.of`, a `day` that is not an integer from 0 to 6, or an `hour` that is not an integer from 0 to 23, THEN `CourtDayHour.of` SHALL throw a `ValidationError`.
2. THE Court_Day_Hour SHALL format as `<courtId>#<day>#<hour>` with day and hour in decimal without leading zeros, for example `highbury-tennis#0#10` and `highbury-tennis#6#9`.
3. WHEN `CourtDayHour.parse` receives the `toString()` of any valid Court_Day_Hour, THE Court_Day_Hour SHALL equal the original; IF the string is not in that format with valid parts, THEN `CourtDayHour.parse` SHALL throw a `ValidationError`.
4. WHEN `CourtDayHour.fromSlot(slotId)` is called, THE Court_Day_Hour SHALL have the slot's court ID, `slotId.date.dayOfWeek()` and `slotId.startHour()`, so that `highbury-tennis#2026-12-27#10:30` gives `highbury-tennis#0#10`.
5. WHEN `equals` is called, THE Court_Day_Hour SHALL return true exactly when the court IDs, days and hours are equal.

### Requirement 5: Validating new preferences

**User Story:** As a user, I want every mistake in my saved preferences reported at once, so that I can fix them in
one go and never save preferences that can't notify me.

#### Acceptance Criteria

1. WHEN `Preferences.create` receives a Preferences_Input that meets every rule in this requirement, THE Preferences SHALL hold the input's fields, with courts in input order and windows sorted by day and then `hourStart`.
2. IF the Preferences_Input has no courts, THEN `Preferences.create` SHALL throw a `ValidationError`, because an empty court list does not mean "all courts" (D8).
3. IF the Preferences_Input has no windows, THEN `Preferences.create` SHALL throw a `ValidationError` (D8).
4. IF any court ID in the Preferences_Input fails `CourtId.of` or is not in the Preference_Policy's Court_Catalogue, THEN `Preferences.create` SHALL throw a `ValidationError` whose details name every such court ID.
5. IF the Preferences_Input repeats a court ID, or has more courts than the Preference_Policy's `maxCourts`, THEN `Preferences.create` SHALL throw a `ValidationError` naming the repeated ID or the count and the cap.
6. IF a window in the Preferences_Input fails the rules of R3.1, THEN `Preferences.create` SHALL throw a `ValidationError` whose details name each failing window by its index.
7. IF two windows in the Preferences_Input have the same day and share an hour, THEN `Preferences.create` SHALL throw a `ValidationError`; WHEN windows on the same day share no hour, THE Preferences SHALL accept them (for example 07–09 and 18–21, or 10–12 and 12–14).
8. IF the `email` is empty, longer than 254 characters, contains whitespace, or does not have exactly one `@` with text on both sides, THEN `Preferences.create` SHALL throw a `ValidationError` naming `email`.
9. IF a `name` is given and its trimmed length is not from 1 to 256 characters, THEN `Preferences.create` SHALL throw a `ValidationError` naming `name`.
10. IF the rules of R5.2 to R5.9 hold and the number of courts × the number of distinct (day, hour) pairs the windows cover exceeds the Preference_Policy's `maxSubscriptionRows`, THEN `Preferences.create` SHALL throw a `ValidationError` naming the count and the cap.
11. WHEN a Preferences_Input breaks several rules of this requirement, THE `ValidationError` from `Preferences.create` SHALL have a detail for each broken rule.
12. THE Preferences SHALL take the caps and the court list only from the Preference_Policy, with no cap value defined under `backend/src/domain/` (D10).

### Requirement 6: Restoring and pausing preferences

**User Story:** As a user, I want my saved preferences to stay readable when the court list or the caps change, so
that I don't silently stop getting emails.

#### Acceptance Criteria

1. WHEN `Preferences.restore` receives the fields of any Preferences that `Preferences.create` returned, THE Preferences SHALL have the same fields and the same `subscriptionKeys()`.
2. WHEN `Preferences.restore` receives props that name a court not in any Court_Catalogue, or that exceed any cap, THE Preferences SHALL accept them; IF the props break R5.2, R5.3, R5.7, R5.8, R5.9 or repeat a court ID, THEN `Preferences.restore` SHALL throw a `ValidationError` naming the failing fields (D6).
3. WHEN `pause()` is called, THE Preferences SHALL return preferences with the same fields and `active` false.

### Requirement 7: Matching slots to preferences

**User Story:** As a user, I want to be notified about a slot exactly when it is on one of my courts and starts inside
one of my windows, so that the stream handler and the notifier always agree.

#### Acceptance Criteria

1. WHILE the Preferences are active, THE Preferences SHALL return from `subscriptionKeys()` the Court_Day_Hour for every court × every distinct (day, hour) its windows cover, each once, sorted by `toString()`.
2. WHILE the Preferences are inactive, THE Preferences SHALL return an empty list from `subscriptionKeys()` and false from `wants` for every Slot_Id (D7).
3. WHEN `wants(slotId)` is called, THE Preferences SHALL return true exactly when they are active, the slot's court is in their courts and one of their windows contains the slot.
4. IF the slot's court is not in the Preferences' courts, THEN `wants` SHALL return false.
5. FOR ALL Preferences and Slot_Ids, `wants(slotId)` SHALL be true exactly when `subscriptionKeys()` contains a key equal to `CourtDayHour.fromSlot(slotId)`.
6. WHEN a slot starts at 10:30 on a court in the Preferences and a window covers hour 10 of that day, THE Preferences SHALL want the slot.

### Requirement 8: Legacy matching tests ported

**User Story:** As the project owner, I want the legacy matching tests carried over with the bug-fixed rule, so that
the new code is checked against the cases the live system was written for.

#### Acceptance Criteria

1. THE Backend unit tests SHALL include each of the 12 Legacy_Tests cases, each with a `// ported from legacy userStore.test.ts: "<case name>"` comment.
2. THE ported "matches boundary hours correctly" and "supports multiple day/time windows" cases SHALL expect a Sunday 14:00 slot not to match a window ending at 14, with a comment citing the README.md `hourEnd` fix, and SHALL keep every other assertion of those cases unchanged (D3).
3. THE ported "returns false when user has no day/time windows (empty array)" and "returns true when user has no court restrictions (empty array)" cases SHALL each assert that `Preferences.create` throws a `ValidationError` (D8, D25).
4. THE ported "works with ClubSpark courts" and "works with mixed Better and ClubSpark courts" cases SHALL use a test Court_Catalogue that contains the court IDs they name.
5. THE Repository SHALL show no change under `legacy/` (`git diff --stat -- legacy/` is empty).

### Requirement 9: Subscription reconciliation

**User Story:** As a developer, I want the subscription sync to compute the rows to add and remove from the desired
and actual sets, so that it is safe to retry and repairs earlier failures.

#### Acceptance Criteria

1. WHEN `reconcile(desired, actual)` is called, THE Subscription_Plan SHALL return `add` equal to the keys in `desired` and not in `actual`, and `remove` equal to the keys in `actual` and not in `desired`, each once and sorted by `toString()`.
2. WHEN either input repeats a key, THE Subscription_Plan SHALL return the same result as for the input without repeats.
3. WHEN `desired` and `actual` hold the same keys, THE Subscription_Plan SHALL return empty `add` and `remove` lists.
4. FOR ALL `desired` and `actual`, the keys of `actual` minus `remove`, together with `add`, SHALL equal the keys of `desired` as a set.

### Requirement 10: Closing vanished slots

**User Story:** As a developer, I want change detection to also name the stored open slots that the provider no longer
lists, so that S05 can mark them closed (AP-03) without new comparison logic.

#### Acceptance Criteria

1. WHEN `diff(stored, fetched)` is called, THE Slot_Change_Detector SHALL return `toWrite` by the S02 rule (S02 R6.4), unchanged.
2. WHEN `diff(stored, fetched)` is called, THE Slot_Change_Detector SHALL return as `toClose` exactly the stored slots that are open and whose Slot_Id is not among the fetched slots, in stored order.
3. WHEN a stored slot that is already closed is not among the fetched slots, THE Slot_Change_Detector SHALL leave the slot out of `toClose`.
4. WHEN a stored slot is closed and the fetched slot with the same Slot_Id is open, THE Slot_Change_Detector SHALL return the fetched slot in `toWrite` and leave the slot out of `toClose`.
5. IF the stored slots repeat a Slot_Id, THEN the Slot_Change_Detector SHALL throw a `ValidationError` naming the Slot_Id.
6. WHEN `close()` is called on a Court_Slot, THE Court_Slot SHALL return a Court_Slot with the same Slot_Id, `spaces`, `costPence` and `bookingUrl` and `isOpen` false (D14).
7. FOR ALL stored and fetched lists for one court-day, saving `toWrite` and closing `toClose` in `stored` and then calling `diff` again with the same fetched list SHALL give empty `toWrite` and `toClose`.

### Requirement 11: Notification records

**User Story:** As a developer, I want a notification value that knows which slots an email listed, so that the
notifier can tell whether a new email would repeat the last one.

#### Acceptance Criteria

1. IF `Notification.create` receives a `sentAt` that is not a valid date, no slot IDs, repeated slot IDs, or a `deliveryStatus` other than `sent`, `failed` or `bounced`, THEN `Notification.create` SHALL throw a `ValidationError` that names the failing field, and for a repeated slot ID names that Slot_Id.
2. WHEN `Notification.create` succeeds, THE Notification SHALL hold its slot IDs sorted by `toString()` and a `slotCount` equal to their number.
3. WHEN `coversSameSlotsAs(slotIds)` is called, THE Notification SHALL return true exactly when the argument holds the same set of Slot_Ids, ignoring order and repeats in the argument.
4. WHEN a Slot_Id is added to or removed from the argument of `coversSameSlotsAs`, THE Notification SHALL return false.

### Requirement 12: Slot repository port (AP-01, AP-02, AP-03, AP-06)

**User Story:** As a developer, I want the slot repository port to cover every slot access pattern now, so that the
notifier can be built against it before S04 writes the DynamoDB methods.

#### Acceptance Criteria

1. THE `SlotRepository` port SHALL declare `listForCourtDay` (AP-01), `listOpenForCourtDay` (AP-06), `save` (AP-02) and `close` (AP-03) with the design's signatures.
2. WHEN `listOpenForCourtDay(courtId, date)` is called, THE Slot_Repository SHALL return the open slots of that court-day and no closed slot and no slot of another court-day.
3. WHEN `close(slotId, at)` is called for a stored open slot, THE Slot_Repository SHALL return true and store the slot closed with its other fields unchanged.
4. IF `close(slotId, at)` is called for a slot that is not stored or is already closed, THEN THE Slot_Repository SHALL return false and change nothing.
5. THE `InMemorySlotRepository` SHALL pass the slot Contract_Suite for all four access patterns, including its model-based property.
6. THE Dynamo_Slot_Repository SHALL pass the slot Contract_Suite against DynamoDB_Local with the `patterns` option `["AP-01", "AP-02"]`, until S04 implements AP-03 and AP-06 (D13).
7. WHERE the slot Contract_Suite is run without a `patterns` option, THE Contract_Suite SHALL run the cases of all four access patterns.

### Requirement 13: Preferences repository port (AP-05, AP-09, AP-10)

**User Story:** As a developer, I want a preferences repository contract, so that S04's DynamoDB repository behaves
exactly like the fake the use cases were tested with.

#### Acceptance Criteria

1. WHEN `get(userId)` is called for a user who has never been saved, THE Preferences_Repository SHALL return `null`.
2. WHEN `get(userId)` is called after `save(preferences, at)`, THE Preferences_Repository SHALL return Preferences equal to the saved ones in every field, including window order.
3. WHEN `save` is called again for the same user, THE Preferences_Repository SHALL replace the stored Preferences, so that `get` returns the last saved state.
4. WHEN `save(preferences, at)` is called on the `InMemoryPreferencesRepository`, THE `InMemoryPreferencesRepository` SHALL record the Preferences and `at` in its `saves` list.
5. THE `InMemoryPreferencesRepository` SHALL pass the preferences Contract_Suite, including its model-based property.

### Requirement 14: Subscription repository port (AP-04, AP-12, AP-13)

**User Story:** As a developer, I want a subscription repository contract, so that lookups by key and by user always
agree with the rows that were applied.

#### Acceptance Criteria

1. WHEN `userIdsFor(key)` is called, THE Subscription_Repository SHALL return every user with a row for that key, each once (AP-04).
2. WHEN `keysFor(userId)` is called, THE Subscription_Repository SHALL return every key the user has a row for, each once (AP-12).
3. WHEN `apply(userId, add, remove)` is called, THE Subscription_Repository SHALL hold a row for each key in `add` and no row for any key in `remove` for that user, and applying the same lists again SHALL change nothing (AP-13).
4. WHEN `apply` is called for one user, THE Subscription_Repository SHALL leave every other user's rows unchanged.
5. IF `apply` receives a key in both `add` and `remove`, THEN THE Subscription_Repository SHALL throw a `ValidationError` and change nothing.
6. THE `InMemorySubscriptionRepository` SHALL pass the subscription Contract_Suite, including its model-based property.

### Requirement 15: Notification repository port (AP-07, AP-08, AP-11)

**User Story:** As a user, I want my notification history listed newest first, one page at a time, so that I can see
what I was sent without anyone else's history leaking in.

#### Acceptance Criteria

1. WHEN `latestFor(userId)` is called, THE Notification_Repository SHALL return the user's Notification with the latest `sentAt`, or `null` when the user has none (AP-07).
2. WHEN `record(notification)` is called for a new (user, `sentAt`) pair, THE Notification_Repository SHALL store the Notification and return true; IF the user already has a Notification with that `sentAt`, THEN THE Notification_Repository SHALL return false and change nothing (AP-08).
3. WHEN `listFor(userId, page)` is called and `nextCursor` is followed from the first page, THE Notification_Repository SHALL return each of that user's Notifications exactly once, newest first, at most `limit` per page, and then a `nextCursor` of `null` (AP-11).
4. IF `listFor` receives a cursor that is malformed or was issued for another user, THEN THE Notification_Repository SHALL throw a `ValidationError`.
5. IF `listFor` receives a `limit` that is not an integer from 1 to 100, THEN THE Notification_Repository SHALL throw a `ValidationError`.
6. THE `InMemoryNotificationRepository` SHALL pass the notification Contract_Suite, including its model-based property.

### Requirement 16: Queue and email ports and recording fakes

**User Story:** As a developer, I want the user-notification message contract and the email port fixed now, with fakes
that record what they were given, so that S06's adapters and the use cases share one definition.

#### Acceptance Criteria

1. THE Backend SHALL define the User_Notification_Message schema once, in `backend/src/application/ports/UserNotificationQueue.ts` (D22).
2. WHEN a body `{ "userId": "<non-empty string>" }` is parsed, THE User_Notification_Message schema SHALL return it unchanged; IF the body has an empty `userId`, no `userId` or any other field, THEN THE User_Notification_Message schema SHALL reject it.
3. WHEN `enqueue(userIds)` is called, THE Recording_User_Notification_Queue SHALL record a copy of the user IDs of that call.
4. WHEN `send(email)` is called, THE Recording_Email_Sender SHALL record the email and resolve to `msg-1`, `msg-2` and so on in call order; WHEN `failNext(error)` was called before, THE Recording_Email_Sender SHALL reject the next send with that error and record nothing for it.
5. WHERE a fake is given a shared `journal`, THE In_Memory_Fakes, Recording_Email_Sender and Recording_User_Notification_Queue SHALL push one entry per method call to that journal at call time.

### Requirement 17: Find subscribers for opened slots (AP-04)

**User Story:** As a user, I want to be queued for an email when a slot I subscribe to opens, once per batch, so that
openings reach me without duplicate work.

#### Acceptance Criteria

1. WHEN Find_Subscribers runs on a batch of Slot_Changes, THE Find_Subscribers use case SHALL ignore every Slot_Change that does not open a slot.
2. WHEN Find_Subscribers runs, THE Find_Subscribers use case SHALL call `userIdsFor` once for each distinct `CourtDayHour.fromSlot(after.id)` of the opening changes, so that a 10:00 and a 10:30 opening on the same court and day share one query.
3. WHEN at least one user is subscribed to a queried key, THE Find_Subscribers use case SHALL call `enqueue` once with the distinct users across the batch.
4. WHEN no user is subscribed to any queried key, THE Find_Subscribers use case SHALL make no `enqueue` call.
5. WHEN Find_Subscribers completes, THE Find_Subscribers use case SHALL return `slotsOpened`, `keysQueried` and `usersQueued` equal to the number of opening changes, distinct keys and distinct users.
6. IF the Subscription_Repository or the queue throws, THEN THE Find_Subscribers use case SHALL reject with the same error.
7. FOR ALL subscription rows and batches, the users enqueued by Find_Subscribers SHALL be exactly the distinct users subscribed to the key of some opening change.

### Requirement 18: Notify a user (AP-05 to AP-08)

**User Story:** As a user, I want an email when the open slots that match my preferences change, and no email
otherwise, so that I hear about new courts without repeats.

#### Acceptance Criteria

1. IF the user has no stored Preferences, THEN THE Notify_User use case SHALL return `skipped` with reason `no-preferences` and read no slot, send nothing and record nothing.
2. IF the user's Preferences are inactive, THEN THE Notify_User use case SHALL return `skipped` with reason `inactive` and read no slot, send nothing and record nothing.
3. WHEN the user's Preferences are active, THE Notify_User use case SHALL call `listOpenForCourtDay` (AP-06) for every court in the Preferences × every date of `LondonDate.today(clock.now()).next(7)`, including when the clock is on one of the Clock_Change_Sundays.
4. WHEN the open slots are read, THE Notify_User use case SHALL treat as matching exactly the open slots the Preferences want.
5. IF no open slot matches, THEN THE Notify_User use case SHALL return `skipped` with reason `no-matching-slots` and send nothing and record nothing.
6. IF the user's latest Notification (AP-07) covers the same slots as the matching set, THEN THE Notify_User use case SHALL return `skipped` with reason `already-notified` and send nothing and record nothing.
7. WHEN the matching set is non-empty and differs from the latest Notification's slots, THE Notify_User use case SHALL send the email that Email_Composer composes for the Preferences and the matching slots, and after the send SHALL record (AP-08) a Notification with the matching Slot_Ids, `sentAt` equal to `clock.now()`, status `sent` and the returned message ID.
8. WHEN `record` returns false after a send, THE Notify_User use case SHALL return `sent` with `recorded` false.
9. IF any port throws, including `record` after a successful send, THEN THE Notify_User use case SHALL reject with the same error.
10. WHEN Notify_User returns `sent`, THE result SHALL hold the user ID, `slotCount` equal to the number of matching slots, the message ID and `recorded`.

### Requirement 19: Sync subscriptions (AP-12, AP-13)

**User Story:** As a user, I want my subscription rows to follow my saved preferences, so that I am queued for exactly
the slots I asked about.

#### Acceptance Criteria

1. WHEN Sync_Subscriptions runs for a user, THE Sync_Subscriptions use case SHALL read the user's keys with `keysFor` (AP-12) and apply the `add` and `remove` lists that `reconcile(current?.subscriptionKeys() ?? [], keys)` returns (AP-13).
2. WHEN the reconcile result has empty `add` and `remove` lists, THE Sync_Subscriptions use case SHALL make no `apply` call.
3. WHEN `current` is `null` or inactive, THE Sync_Subscriptions use case SHALL remove every row the user has.
4. IF `current` is not `null` and `current.userId` differs from the given user ID, THEN THE Sync_Subscriptions use case SHALL throw a `ValidationError` before calling the Subscription_Repository.
5. WHEN Sync_Subscriptions completes, THE Sync_Subscriptions use case SHALL return the user ID and `added` and `removed` equal to the lengths of the applied lists.
6. IF the Subscription_Repository throws, THEN THE Sync_Subscriptions use case SHALL reject with the same error.

### Requirement 20: Preferences and history use cases (AP-09, AP-10, AP-11)

**User Story:** As a user, I want to read and save my preferences and page through my history, so that the API in S07
has tested behaviour to call.

#### Acceptance Criteria

1. WHEN Get_Preferences runs for a user with stored Preferences, THE Get_Preferences use case SHALL return them; IF the user has none, THEN THE Get_Preferences use case SHALL throw a Not_Found_Error.
2. WHEN Save_Preferences runs with a valid Preferences_Input, THE Save_Preferences use case SHALL call `save` once with the Preferences that `Preferences.create` returns and `at` equal to `clock.now()`, and SHALL return those Preferences.
3. IF the Preferences_Input is invalid, THEN THE Save_Preferences use case SHALL throw the `ValidationError` from `Preferences.create` and make no `save` call.
4. WHEN List_Notifications runs, THE List_Notifications use case SHALL call `listFor` with the user ID, `limit` 20 and the given cursor, and return the page unchanged.
5. IF a repository throws, THEN Get_Preferences, Save_Preferences and List_Notifications SHALL reject with the same error.

### Requirement 21: Email composition

**User Story:** As a user, I want an email that lists every new slot clearly and safely, so that I can book straight
from it.

#### Acceptance Criteria

1. WHEN `compose(recipient, slots)` is called, THE Email_Composer SHALL return an email addressed to the recipient's `email` with the subject `🎾 1 tennis court available!` for one slot and `🎾 N tennis courts available!` for N slots.
2. THE Email_Composer SHALL group the slots by court, under the court's display name or the court ID when the Court_Catalogue doesn't have the court, and order them by date and then start time.
3. THE Email_Composer SHALL include in both the text and the HTML part, for each slot, the English weekday name, the date, the start time, the price as `£x.yy` from `costPence` (0 gives `£0.00`, 5 gives `£0.05`, 1285 gives `£12.85`), the spaces and the booking URL.
4. THE Email_Composer SHALL greet the recipient as `Hi <name>,` when a name is given and `Hi,` otherwise.
5. THE Email_Composer SHALL HTML-escape `<`, `>`, `&`, `"` and `'` in every value it interpolates into the HTML part, including the name and court display names.
6. IF `compose` is called with no slots, THEN THE Email_Composer SHALL throw a `ValidationError`.
7. THE Email_Composer SHALL give the same email for the same inputs whatever the process locale and time zone.

### Requirement 22: Domain purity and layering

**User Story:** As a developer, I want the domain to depend on nothing but itself, so that it stays fast to test and
free of infrastructure.

#### Acceptance Criteria

1. THE Domain_Import_Scan SHALL fail when any file under `backend/src/domain/` imports a module that is not under `backend/src/domain/`, including packages such as `zod` and `node:` modules (D2).
2. THE Backend SHALL pass the layer rules in `.dependency-cruiser.cjs`, with `.dependency-cruiser.cjs` and `eslint.config.mjs` unchanged and the S02 layer-rule tests passing unchanged.
3. THE Repository SHALL add no runtime or development dependency to any `package.json`.
4. THE Backend SHALL add no file under `backend/src/entrypoints/`, `backend/src/composition/` or `backend/src/config/`, so that the six new use cases have no entrypoint or composition builder (D15).

### Requirement 23: Coverage enforcement in verify

**User Story:** As the project owner, I want domain coverage enforced by `verify`, so that "near-complete branch
coverage of `domain/`" stays true after S03.

#### Acceptance Criteria

1. THE Jest_Config SHALL collect coverage from `backend/src/domain/**` and `backend/src/application/**`.
2. THE Jest_Config SHALL set a `coverageThreshold` for `./backend/src/domain/` of 100 % lines, functions and statements and at least 95 % branches.
3. THE Verify_Command SHALL run its `unit` step with `--coverage`, so that the step fails when the threshold is not met, and SHALL keep its eight step names in the same order.
4. WHEN the final Verify_Command passes, THE close-out task SHALL record the coverage summary for `backend/src/domain/` and `backend/src/application/`.

### Requirement 24: S02 skeleton unchanged

**User Story:** As the project owner, I want S03 to leave the deployed skeleton's behaviour exactly as it is, so that
dev keeps working while the core grows around it.

#### Acceptance Criteria

1. THE S02 test cases SHALL pass with unchanged names and expectations; S03 adds cases to existing test files, and changes `dynamoSlotRepository.test.ts` only to pass the `patterns` option of R12.6.
2. THE Check_Court_Availability use case SHALL write only new or changed open slots and close no slot, ignoring `toClose`, with its slot dependency typed `Pick<SlotRepository, "listForCourtDay" | "save">` (D13, D14).
3. THE Dynamo_Slot_Repository SHALL change only its `implements` clause, to `Pick<SlotRepository, "listForCourtDay" | "save">`, and no other adapter file SHALL change.
4. THE Repository SHALL show no change under `infrastructure/lib/`, `backend/src/entrypoints/`, `backend/src/composition/`, `backend/src/config/`, `docs/reference/` or `har/`, and none to `backend/src/domain/courts/courts.ts`, `infrastructure/cdk.json`, root `SPEC.md` or root `ARCHITECTURE.md`.
5. THE tests `NotificationEngine.test.ts`, `nag.test.ts`, `bundles.test.ts` and `TennisFunction.test.ts` SHALL pass unchanged.
6. WHEN the App_Snapshots are regenerated, THE App_Snapshots SHALL differ from S02's only in Lambda `S3Key` lines, and the other three stack snapshots SHALL not change (D24).
7. WHEN each checkpoint and the close-out run the Verify_Command, THE Verify_Command SHALL report all eight steps as passed.

### Requirement 25: Optional dev redeploy (user-run)

**User Story:** As the project owner, I want the option to redeploy dev with the S03 bundles and prove they still
work, so that dev matches `main` before S04 builds on it.

#### Acceptance Criteria

1. WHERE the User chooses to redeploy, WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-App` from `infrastructure/` after the Agent's `npm run build` and Verify_Command have passed, THE stack `TennisDev-App` SHALL reach `UPDATE_COMPLETE` in eu-west-2.
2. WHERE the User has redeployed, WHEN the User runs `aws-vault exec tennis -- npm run trigger:dev` from the repository root, THE Dev_Trigger SHALL print `courtsQueued` 2 and a `court checked` line for each of `highbury-tennis` and `tennis-court-outdoor`, and SHALL exit with code 0.
3. THE deploy command in this spec SHALL name only the stack `TennisDev-App`.

### Requirement 26: Documentation close-out

**User Story:** As a developer, I want the architecture docs to match what S03 built, so that S04 to S07 start from
accurate signatures and rules.

#### Acceptance Criteria

1. THE SOFTWARE_ARCHITECTURE.md SHALL describe, as built: §4 the `costPence` field, format-only `CourtId`, `Preferences.create` and `restore`, and `CourtSlot.close`; §5.1 the use-case result types and no `CourtCatalogue` port; §5.2 the D12 signatures and the transitional D13 `Pick`; §9 the Domain_Import_Scan and the coverage threshold.
2. THE DATA_MODEL.md SHALL state the matching conventions of D3 to D5, answer §8 Q2 (D8) and Q5 (D4), hand Q1 to S07 (D10), use the example key `highbury-tennis#0#10` beside the Sunday example slot, name `domain/courts/courts.ts` as the court list, and describe several non-overlapping windows per day (D9).
3. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S03 as done and record its scope changes and hand-offs: S04 finishes `DynamoSlotRepository` and drops the contract `patterns` option, S05 applies `toClose`, S06 owns the Q9 gap and the email golden file, S07 settles the cap values and whether `name` is required, and the stale inclusive-`hourEnd` note in root SPEC.md.
4. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary and the coverage summary SHALL be recorded in the final task.
