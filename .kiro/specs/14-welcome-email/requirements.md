# Requirements Document

## Introduction

S14 (`14-welcome-email`) sends each user one welcome email after their first save of preferences with alerts on. The
email lists the courts that match their choices and are free now, or says none are free. The subscription-sync
function queues it on the existing user-notification queue, and the Notifier sends it with a new use case. Slot-opened
alerts don't change.

The scope comes from [design.md](./design.md) (draft 2, gate 1 answered on 2026-12-30). S14 builds on S13's Notifier
(the dev allow-list, permanent rejections, the alerts link and sign-off) and starts after S13 is merged. Criterion IDs
are written `R<n>.<m>`. S14 adds no access pattern. The Notifier uses AP-05 to AP-08 for the welcome, and the
subscription-sync function gains a producer role on the user-notification queue. R13 depends on your answer to
design Q8 (the send interval, open), and is written with the recommended answer.

## Glossary

- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec` and never deploys
  `TennisProd-*`.
- **Sync_Handler**: `createSubscriptionSyncHandler` and the `SubscriptionSync` Lambda it runs in.
- **Notifier**: the `engine/notifier` Lambda and its handler.
- **Queue**: `UserNotificationQueue` and its port and SQS adapter.
- **Welcome_Message**: a Queue message body `{"userId":"<id>","kind":"welcome"}`.
- **Alert_Message**: a Queue message body with no `kind`, as the stream handler sends today.
- **Fresh_First_Save**: a UserPreferences stream record whose `eventName` is `INSERT`, whose `NewImage` decodes to
  preferences with `active` true, and whose `ApproximateCreationDateTime` is less than 15 minutes (900,000 ms) before
  `clock.now()`.
- **Welcome_Use_Case**: the new `SendWelcomeEmail` use case.
- **Wanted_Open_Slots**: the slots `wantedOpenSlots` returns: AP-06 for every court in the preferences on each of the
  7 London dates from today, filtered by `Preferences.wants`.
- **Started_Slot**: a slot whose date is today's London date and whose `startTime` is at or before the current London
  time as `HH:mm`.
- **Welcome_Slots**: the Wanted_Open_Slots that aren't Started_Slots.
- **Allow_List**: S13's `ALLOWED_RECIPIENTS` set, or null when unset.
- **Alert_Golden_Files**: the golden files in `backend/test/fixtures/emails/` as merged with S13.
- **Verify_Command**: `npm run verify`.

## Requirements

### Requirement 1: A fresh first save queues a welcome

**User Story:** As a new user, I want an email as soon as I've set up my alerts, so I know they work and see what's
free now.

#### Acceptance Criteria

1. WHEN the Sync_Handler has synced a Fresh_First_Save, THE Sync_Handler SHALL enqueue one Welcome_Message for that
   record's user and log `info` `welcome queued` with `userId`.
2. WHEN a record is a MODIFY or a REMOVE, THE Sync_Handler SHALL NOT enqueue a Welcome_Message.
3. WHEN an INSERT record's preferences have `active` false, THE Sync_Handler SHALL NOT enqueue a Welcome_Message.
4. WHEN an INSERT record's `ApproximateCreationDateTime` is 15 minutes or more before `clock.now()`, or is missing,
   THE Sync_Handler SHALL NOT enqueue a Welcome_Message.
5. IF decoding or syncing a record fails, THEN THE Sync_Handler SHALL NOT enqueue a Welcome_Message for it, and SHALL
   report the record as a batch item failure, as before S14.
6. IF the enqueue fails, THEN THE Sync_Handler SHALL log `warn` `welcome not queued` with `userId` and the error's
   name and message, and SHALL NOT report the record as a batch item failure.
7. THE Sync_Handler SHALL enqueue only after the sync has succeeded and its `subscriptions synced` line is logged,
   and that line SHALL be unchanged.
8. THE log lines SHALL NOT contain the user's email address or name.

### Requirement 2: The queue message

#### Acceptance Criteria

1. THE `UserNotificationMessage` schema SHALL accept `{ userId }` and `{ userId, kind: "welcome" }`, and SHALL reject
   any other `kind` value and any other field.
2. THE Queue port SHALL have `enqueueWelcome(userId)`, and `enqueue(userIds)` SHALL keep its signature.
3. THE SQS adapter's `enqueue` SHALL send the same bodies as before S14, byte for byte.
4. WHEN `enqueueWelcome` is called, THE SQS adapter SHALL send one `SendMessageBatch` request with one entry whose
   body is the Welcome_Message, built through the schema.
5. IF SQS reports that entry as failed, THEN `enqueueWelcome` SHALL throw `UserNotificationQueueError` naming the
   user.

### Requirement 3: The Notifier sends each message to its use case

#### Acceptance Criteria

1. WHEN a record's body is a Welcome_Message, THE Notifier SHALL run the Welcome_Use_Case for its user.
2. WHEN a record's body is an Alert_Message, THE Notifier SHALL run `NotifyUser`, as before S14.
3. IF a body is not JSON or fails the schema, THEN THE Notifier SHALL report the record as a batch item failure
   without quoting the body, as before S14.
4. WHEN the Welcome_Use_Case returns `sent`, THE Notifier SHALL log `info` `welcome sent` with `userId`, `slotCount`
   and `sesMessageId`, and WHEN it also has `slotCount` above 0 and `recorded` false, SHALL log `warn`
   `notification not recorded`.
5. WHEN the Welcome_Use_Case returns `skipped`, THE Notifier SHALL log `info` `welcome skipped` with `userId` and
   `reason`.
6. WHEN the Welcome_Use_Case returns `failed`, THE Notifier SHALL log `warn` `welcome rejected` with `userId`,
   `slotCount` and `error`, and SHALL NOT report the record as a batch item failure.
7. WHEN the Welcome_Use_Case throws, THE Notifier SHALL log `error` `notification failed` and report the record as a
   batch item failure, as for alerts.

### Requirement 4: Who gets a welcome

#### Acceptance Criteria

1. WHEN the user has no preferences (AP-05), THE Welcome_Use_Case SHALL skip with `no-preferences`.
2. WHEN the preferences have `active` false, THE Welcome_Use_Case SHALL skip with `inactive`.
3. WHILE the Allow_List isn't null, WHEN the preferences' email in lower case isn't in it, THE Welcome_Use_Case SHALL
   skip with `recipient-not-allowed`.
4. WHEN the user has any notification (AP-07 returns one), THE Welcome_Use_Case SHALL skip with `already-emailed`.
5. THE Welcome_Use_Case SHALL make the checks in the order R4.1, R4.2, R4.3, R4.4, and SHALL read no slots and send
   nothing when it skips.
6. THE Welcome_Use_Case SHALL NOT read the user's notification list (AP-11).

### Requirement 5: Which slots the welcome lists

#### Acceptance Criteria

1. THE Welcome_Use_Case SHALL list exactly the Welcome_Slots.
2. THE Welcome_Use_Case SHALL use the same `wantedOpenSlots` function as `NotifyUser`, and `NotifyUser`'s results for
   every input SHALL be the same as before S14.
3. THE `londonTimeOfDay` helper SHALL return the time in Europe/London as `HH:mm` from `00:00` to `23:59`, in GMT and
   in BST.
4. THE Notifier's slot-opened alerts SHALL still list Started_Slots, as before S14.

### Requirement 6: Welcome email with courts free

#### Acceptance Criteria

1. WHEN the Welcome_Slots aren't empty, THE welcome's subject SHALL be `🎾 Welcome to CourtPing: N tennis courts free
   now`, with `court` for N = 1.
2. THE text body SHALL be, in order: the alert's greeting; `Welcome to CourtPing. Your alerts are on.`; `N tennis
   court slots match your choices and are free now:` (`slot matches` and `is` for N = 1); the alert's slot list; `From
   now on, we'll email you when another court opens up at one of your times.`; `Book quickly before they're gone!`;
   S13's alerts link line; `The CourtPing team`; with a blank line between each.
3. THE HTML body SHALL have the heading `🎾 Welcome to CourtPing` and the same paragraphs in the same order, in the
   alert's layout and styles.
4. THE HTML body SHALL escape every value from outside the code (name, court names, booking URLs, the site URL), as
   the alert does.

### Requirement 7: Welcome email with no courts free

#### Acceptance Criteria

1. WHEN the Welcome_Slots are empty, THE welcome's subject SHALL be `🎾 Welcome to CourtPing`.
2. THE text body SHALL be, in order: the alert's greeting; `Welcome to CourtPing. Your alerts are on.`; `None of your
   courts are free at your times right now. We'll email you as soon as one opens up.`; S13's alerts link line; `The
   CourtPing team`; with a blank line between each.
3. THE HTML body SHALL have the heading `🎾 Welcome to CourtPing`, the same paragraphs in the same order, and no slot
   list or "Book quickly" line.

### Requirement 8: Sending and recording the welcome

#### Acceptance Criteria

1. THE Welcome_Use_Case SHALL send through the Notifier's paced sender, from the same address and configuration set
   as alerts.
2. WHEN a welcome with Welcome_Slots is sent, THE Welcome_Use_Case SHALL record a `sent` notification with the SES
   message ID, `sentAt` `clock.now()` and the Welcome_Slots' IDs, and return `sent` with the slot count and whether it
   was recorded.
3. WHEN a welcome without slots is sent, THE Welcome_Use_Case SHALL record nothing and return `sent` with `slotCount`
   0 and `recorded` false.
4. WHEN the send throws `PermanentEmailRejection`, THE Welcome_Use_Case SHALL record a `failed` notification with no
   message ID if there are Welcome_Slots, record nothing if there are none, and return `failed` with reason
   `rejected`.
5. WHEN the send throws any other error, THE Welcome_Use_Case SHALL record nothing and rethrow.
6. IF recording throws, THEN THE Welcome_Use_Case SHALL rethrow.

### Requirement 9: Infrastructure

#### Acceptance Criteria

1. THE `SubscriptionSync` function SHALL have `USER_NOTIFICATION_QUEUE_URL` set to the Queue's URL.
2. THE `SubscriptionSync` function's policy SHALL add exactly `sqs:SendMessage` on `UserNotificationQueue`, and
   SHALL still have no statement on the UserPreferences table.
3. `SubscriptionSyncEnv` SHALL require `USER_NOTIFICATION_QUEUE_URL`, so a function without it fails at cold start
   naming the variable.
4. THE `SubscriptionSync` event source mapping, the Notifier's environment and policy, and every logical ID in both
   App stacks SHALL be unchanged.
5. THE cdk-nag checks SHALL pass with no new acknowledgement.

### Requirement 10: Unchanged behaviour

#### Acceptance Criteria

1. THE Alert_Golden_Files SHALL be unchanged.
2. THE `NotifyUser` tests merged with S13 SHALL pass with no change to their expectations.
3. THE subscription sync SHALL CONTINUE TO write the same rows for every record as before S14.
4. THE Repository SHALL have no change under `frontend/`, `legacy/` or `packages/api-contracts/`, and no change to
   `put-preferences`.
5. Nothing SHALL be deployed to `TennisProd-*` or `TennisNotifierStack`.

### Requirement 11: Dev deploy and evidence (gate 5)

#### Acceptance Criteria

1. BEFORE any deploy, THE Verify_Command and `cdk synth --strict` SHALL pass.
2. THE `cdk diff` for `TennisDev-App` SHALL change only `SubscriptionSync`'s environment and policy and the functions'
   code.
3. AFTER the deploy, a first save on dev with a court free now SHALL produce `welcome queued` and `welcome sent`
   lines and a welcome listing the slot, which History shows; the time from save to arrival SHALL be recorded.
4. AFTER the deploy, a second save by that user SHALL produce no `welcome queued` line.
5. AFTER the deploy, a first save with no court free SHALL produce the no-courts welcome, and History SHALL be empty.
6. AFTER the deploy, a first save by a dev user not on the Allow_List SHALL produce `welcome skipped` with
   `recipient-not-allowed` and no SES send.

### Requirement 12: Docs and close-out

#### Acceptance Criteria

1. THE INFRASTRUCTURE.md SHALL describe `SubscriptionSync` as a producer on the Queue (§6.4) with its new grant
   (§7).
2. THE DATA_MODEL.md SHALL describe the welcome in "Keeping subscriptions in sync" and "Notifying", including when a
   welcome is and isn't recorded.
3. THE SPEC.md SHALL note under FR3 that a user's first save with alerts on sends one welcome email.
4. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S14 done with any scope changes.
5. THE S13 `tasks.md` task 10 SHALL no longer say an alert can be triggered by changing preferences.
6. THE Verify_Command summary SHALL be pasted into the last task.

### Requirement 13: The send interval (Q8)

Depends on design Q8 and is written for its recommended answer, (a). It amends S06 R6.12, which set 1,000 ms for the
SES sandbox. If you choose (b) or (c), this requirement changes or is dropped at gate 2.

#### Acceptance Criteria

1. THE `SEND_INTERVAL_MS` constant in `composition/notifyUser.ts` SHALL be 150.
2. THE Notifier's `maxConcurrency` (2) × 1,000 / `SEND_INTERVAL_MS` SHALL be at most 14, the account's SES send rate
   since production access.
3. THE comment on `SEND_INTERVAL_MS` SHALL cite the production quota of 14 a second and the Notifier's
   `maxConcurrency` of 2 instead of the sandbox, and THE comment above the Notifier's `maxConcurrency` in
   `NotificationEngine.ts` SHALL say that raising it means working out the interval again.
4. THE `PacedEmailSender` class and its tests, the Notifier's use of one paced sender per container, and the
   Notifier's `batchSize` and `maxConcurrency` SHALL be unchanged.
5. THE S06 `requirements.md` R6.12 SHALL carry a note that S14 amends it, and the pacing lines in INFRASTRUCTURE.md
   §6.4, SOFTWARE_ARCHITECTURE.md, DATA_MODEL.md §4 and README.md "Notifications" SHALL give the new interval.
