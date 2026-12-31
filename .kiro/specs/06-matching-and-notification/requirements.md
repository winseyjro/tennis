# Requirements Document

## Introduction

S06 (`06-matching-and-notification`) closes the loop from an opened slot to an email. The stream handler stops only
logging opened slots (S02) and runs `FindSubscribersForOpenedSlots`, which finds the subscribed users with AP-04 and
queues one user-notification message per user. A new notifier function reads that queue and runs `NotifyUser`, which
re-reads the user's preferences (AP-05), lists the matching open slots (AP-06), skips the email when the slots are the
same as in the user's last email (AP-07), sends the email through SES with `EmailComposer` and an SESv2 adapter, and
records it (AP-08). Each stage's Stateful stack gains a `SendingDomain` construct that creates the stage's SES domain
identity on a subdomain of the project domain `courtping.net` (`mail.dev.courtping.net` in dev, `mail.courtping.net`
in prod), with Easy DKIM, a custom MAIL FROM domain and a DMARC record in the existing Route 53 hosted zone (Q11). A
new `EmailSending` construct in the App stack imports that identity by name, creates one configuration set that sends
bounce and complaint events to the ops topic, and grants `ses:SendEmail` only for that identity, configuration set
and sender address.

S06 also fixes a polling bug first, because the notifier depends on fresh availability. Since about 2026-12-27
21:00 UTC the dev worker has logged 65 `court check failed` lines and the dev `CourtCheckDlq` has filled with 13
messages, for `tufnell-park-tennis`, `highbury-tennis` and `tennis-court-outdoor`. `BetterApiClient.ts` line 112
rejects a Better times response whose `action_to_show.status` is `null` ("unexpected body:
data.N.action_to_show.status: Invalid input: expected string, received null"), which Better has so far returned only
on the newest date of the 7-day window (2027-01-02 on 27 Dec). The likely cause is newly published slots that can't
be booked yet; that is a hypothesis, and the design confirms it from a recorded response and the worker logs. The
DLQ count may have grown since S07's check if the failures recur each evening. Requirements 1 to 3 cover the fix and
come first in the task order, so polling recovers before the notifier relies on it.

The scope comes from `docs/development/SPEC_IMPLEMENTATION_PLAN.md` (S06) and the hand-offs recorded in its S03, S04,
S05 and S07 rows: S03 D15 (the two use cases run only against fakes), D17 and Q9 (a slot emailed, booked and freed
again isn't emailed again), D20 (`EmailComposer` built, golden file and wording handed to S06); S04's wiring hand-off
for AP-04 to AP-08; S05's note that AP-03 and D20 now produce reopened slots; S07's hand-offs (the notifier keeps the
AP-05 re-check because subscription rows can be briefly stale, DATA_MODEL.md AP-12; the stream handler's
CourtSubscription grant is hand-written, as S07 D18 settled for INFRASTRUCTURE.md §12 item 12; `SyncFailures` alarms
stay with S08) and its hand-off of the Better `null` status bug. The designs it builds on are DATA_MODEL.md §4
(AP-04 to AP-08) and §5, SOFTWARE_ARCHITECTURE.md §5.1, §5.2 and §7, and INFRASTRUCTURE.md §2, §6.4, §6.5, §6.7, §7,
§8, §11 and §12 items 12 and 14.

Criterion IDs are written `R<n>.<m>` elsewhere (R5.2 is Requirement 5, criterion 2). Access patterns `AP-xx` are
those of DATA_MODEL.md §2. S06 implements AP-04, AP-05, AP-06, AP-07 and AP-08, and no other access pattern. The
questions Q1 to Q10 at the end were answered at gate 1 on 2026-12-28, and Q11 (the project domain) was answered
later the same day; the criteria encode the answers. Three values stay open by decision, and the criteria say how
each is closed: the Hosted_Zone's ID (the User supplies it from a read-only command before the infrastructure tasks,
R10.11), whether the dev Ses_Identity verifies after the dev deploy (a read-only check the User runs before the
email test, R17.16) and the Ops_Email (the User supplies the dev address just before the dev deploy, R17.13 and
R17.14; S11 sets prod's, R10.5).

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/06-matching-and-notification`.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.
- **Better_Client**: `BetterApiClient` in `backend/src/adapters/booking-providers/better/`.
- **Better_Provider**: `BetterProvider` in the same folder, the production `BookingProvider`.
- **Better_Entry**: one element of the `data` list of a Better `/v2/times` response.
- **Not_Bookable_Yet**: a Better_Entry whose `action_to_show.status` is `null` or whose `action_to_show` has no
  `status` key (Q1 answer).
- **Bookable_Entry**: a Better_Entry whose `action_to_show.status` is `"BOOK"` and whose `spaces` is greater than 0 (the
  S05 rule).
- **Null_Status_Fixture**: the recorded Better response with at least one Not_Bookable_Yet entry that R2 adds.
- **Check_Court_Availability**: the use case `backend/src/application/use-cases/CheckCourtAvailability.ts`.
- **Date_Failure** and **Court_Check_Error**: as defined in the S05 requirements (an error for one of a check's 7
  dates, and the `CourtCheckError` thrown after the dates finish when any date failed).
- **Worker**: the `engine/worker` Lambda and its handler factory.
- **Court_Check_DLQ**: the dev SQS queue `CourtCheckDlq` (`TennisDev-App-NotificationEngineCourtCheckDlqC4171974-…`).
- **Stream_Handler**: the `engine/stream-handler` Lambda and its handler factory `createStreamHandler`.
- **Slot_Change**: the `SlotChange` that `decodeSlotChange` builds from one CourtAvailability stream record.
- **Opening_Change**: a Slot_Change whose `opensSlot()` is true: an INSERT with an open new image, or a MODIFY from a
  closed old image to an open new image.
- **Find_Subscribers**: the use case `FindSubscribersForOpenedSlots`.
- **Opened_Key**: the `CourtDayHour` that `CourtDayHour.fromSlot` builds from an Opening_Change's slot.
- **User_Notification_Queue**: the SQS queue `UserNotificationQueue`; **User_Notification_DLQ** is its dead-letter
  queue `UserNotificationDlq`.
- **User_Notification_Message**: the message body `{ "userId": "<id>" }` defined by `UserNotificationMessage` in
  `backend/src/application/ports/UserNotificationQueue.ts`.
- **Sqs_User_Notification_Queue**: the SQS adapter of the `UserNotificationQueue` port that S06 adds.
- **Notifier**: the `engine/notifier` Lambda and its handler factory.
- **Notify_User**: the use case `NotifyUser`.
- **Notification_Week**: the 7 London dates `LondonDate.today(clock.now()).next(7)` of one Notify_User run.
- **Matching_Slots**: the open slots that AP-06 returns for the user's courts and the Notification_Week and that the
  user's preferences want (`Preferences.wants`).
- **Latest_Notification**: the user's NotificationHistory item with the latest `sentAt` (AP-07).
- **Email_Composer**: `EmailComposer` in `backend/src/application/services/`.
- **Golden_Files**: the committed expected outputs of the Email_Composer golden-file test.
- **Ses_Email_Sender**: the SESv2 adapter of the `EmailSender` port that S06 adds.
- **Email_Sending**: the `EmailSending` construct in `infrastructure/lib/constructs/EmailSending.ts`, in each App stack.
- **Project_Domain**: `courtping.net`, registered by the User in Route 53 (Q11 answer). The apex and
  `dev.courtping.net` are reserved for the prod and dev websites (S09); S06 uses only the `mail.` subdomains.
- **Hosted_Zone**: the existing public Route 53 hosted zone of the Project_Domain, which the domain registration
  created. S06 imports it by ID and name from `HOSTED_ZONE` in `infrastructure/lib/config.ts`, which each
  Stage_Config holds as its `hostedZone` field (design D40), and never creates,
  modifies or deletes the zone itself.
- **Sending_Domain**: the `SendingDomain` construct in `infrastructure/lib/constructs/SendingDomain.ts`, in each
  Stateful stack, which creates the Ses_Identity and its DNS records.
- **Ses_Identity**: the SES domain identity of a stage, created by the Sending_Domain and named by the Stage_Config
  field `sesIdentity`: `mail.dev.courtping.net` in dev and `mail.courtping.net` in prod (Q11 answer, replacing Q6's
  `winseyjro.uk`).
- **Mail_From_Domain**: the custom MAIL FROM domain of a Ses_Identity, `bounce.` followed by the Ses_Identity's name.
- **Sender_Address**: the `From` address of every notification email, named by the Stage_Config field
  `senderAddress`: `alerts@mail.dev.courtping.net` in dev and `alerts@mail.courtping.net` in prod (Q11 answer).
- **Sender_Domain**: the Project_Domain, `courtping.net`, which every Sender_Address and Ses_Identity ends with.
- **Legacy_Identity**: the SES identity `winseyjro.uk` that the Legacy_Stack sends from; S06 neither imports nor
  changes it (Q11 answer).
- **Configuration_Set**: the SES configuration set that Email_Sending creates.
- **Monitoring**: the `Monitoring` construct in `infrastructure/lib/constructs/Monitoring.ts`, in each App stack. S06
  creates it with the Ops_Topic only; S08 adds the alarms (Q5 answer).
- **Ops_Topic**: the SNS topic `Monitoring/OpsTopic` that receives bounce and complaint events, and later S08's alarms
  (Q5 answer).
- **Ops_Email**: the address in the Stage_Config field `opsEmail` that the Ops_Topic emails. It is unset (`null`)
  until the User supplies the dev address (R17.13) and S11 sets prod's (R10.5).
- **Notification_Engine**: the `NotificationEngine` construct in `infrastructure/lib/constructs/NotificationEngine.ts`.
- **Stream_Handler_Failures**: the SQS queue `StreamHandlerFailures`, the on-failure destination of the Stream_Handler
  event source mapping.
- **Stage_Config**: the `StageConfig` of one stage in `infrastructure/lib/config.ts`.
- **Ses_Sandbox**: the SES sandbox state of the account in eu-west-2: only verified recipients, at most 200 emails in
  24 hours and 1 email a second.
- **Sandbox_Recipients**: the SES-verified recipient addresses in the Stage_Config field `sandboxRecipients`, whose
  identity ARNs the R10.4 statement also names, because while the account is in the Ses_Sandbox SES checks
  `ses:SendEmail` against the recipient's identity as well as the sender's (Q12). Dev's holds the User's verified
  address; prod's is empty.
- **Stateful_Snapshots** and **App_Snapshots**: the `TennisDev-Stateful`/`TennisProd-Stateful` and
  `TennisDev-App`/`TennisProd-App` entries in `infrastructure/test/__snapshots__/snapshot.test.ts.snap`.
- **Verify_Command**: `npm run verify`, with its eight steps.
- **Dev_Trigger**: the script run by `npm run trigger:dev` (`scripts/trigger-dev.ts`, S02 D34).
- **Legacy_Stack**: `TennisNotifierStack`, deployed from `legacy/infrastructure/`.

## Requirements

### Requirement 1: Better entries that can't be booked yet (bug fix)

**User Story:** As the owner, I want the worker to accept Better entries whose status is `null`, so that a court check
stops failing on the newest date and every court's availability stays fresh.

#### Acceptance Criteria

1. WHEN a Better `/v2/times` response holds a Better_Entry whose `action_to_show.status` is `null`, THE Better_Client SHALL accept the response and return that entry with its status unchanged.
2. WHEN a Better_Entry's `action_to_show` object has no `status` key, THE Better_Client SHALL accept the entry as R1.1 does and return it with the status `null`.
3. THE Better_Provider SHALL treat a Not_Bookable_Yet entry as not open, and SHALL return no CourtSlot for it, so that such an entry never queues a user or appears in an email until Better lists it as a Bookable_Entry.
4. IF a Better_Entry's `action_to_show` is missing or isn't an object, or its `status` is present and is neither a string nor `null`, THEN THE Better_Client SHALL throw a `BetterApiError` naming the requested date and the field, as it does today.
5. FOR ALL Better responses that the Better_Client accepts, adding Not_Bookable_Yet entries at any positions SHALL leave the CourtSlots that the Better_Provider returns unchanged.
6. THE Better_Client SHALL keep every other parsing rule unchanged: the request, timeout, 422 date-error rule (S02 D32), the start-time, `spaces`, price and date checks, and the date-mismatch check.
7. WHEN a stored open slot's Better_Entry becomes Not_Bookable_Yet, THE Check_Court_Availability use case SHALL close that slot with AP-03, as for any stored open slot that the fetch doesn't return as open (S05 R5.1).

### Requirement 2: Recorded response with a null status

**User Story:** As a developer, I want a recorded Better response that holds a `null` status, so that the fix is tested
against what Better really sends and not against a guess.

#### Acceptance Criteria

1. THE Repository SHALL hold, under `backend/test/fixtures/better/`, one recorded `/v2/times` response that holds at least one Not_Bookable_Yet entry, with the court and the requested date in its file name, and the capture date and London time in the doc comment of `backend/test/unit/adapters/booking-providers/better/betterFixtures.ts`.
2. THE Agent SHALL capture the Null_Status_Fixture only with GET requests to Better's public times endpoint that the User approves at task time, at most 3 in all, sent from the Agent's machine and not through AWS, stopping at the first response that holds a Not_Bookable_Yet entry, following S05 D25.
3. IF none of the approved requests returns a Not_Bookable_Yet entry, THEN THE Agent SHALL stop and ask the User, and SHALL NOT commit a hand-edited response as a recorded one.
4. WHEN the Better_Provider is given the Null_Status_Fixture through an injected fetch, THE Better_Provider SHALL return exactly one open CourtSlot for every Bookable_Entry in it and no other CourtSlot.
5. THE design SHALL record, from the Null_Status_Fixture and from the User's read of the Worker's `court check failed` lines, which dates and London times returned Not_Bookable_Yet entries, and SHALL state whether the hypothesis in the Introduction holds.
6. THE unit and integration tests SHALL make no request to the live Better API.
7. WHEN the Agent has shown the User that the untracked `better-d7.json` in the Repository root holds the same content as `backend/test/fixtures/better/times-not-viewable-422.json`, and the User has confirmed, THE Agent SHALL delete `better-d7.json` (Q10 answer).

### Requirement 3: One failing date and the court check

**User Story:** As the owner, I want a clear rule for what one bad date does to a court check, so that a Better problem
on one date is visible without silently stopping the other dates.

#### Acceptance Criteria

1. IF a Date_Failure occurs for one of a check's dates, THEN THE Check_Court_Availability use case SHALL keep its S05 behaviour: it SHALL still check every other date and SHALL then throw a Court_Check_Error, so that SQS retries the record and a date that keeps failing reaches the Court_Check_DLQ.
2. WHEN a Better response holds only Bookable_Entries, entries with other string statuses and Not_Bookable_Yet entries, THE Check_Court_Availability use case SHALL record no Date_Failure for that date.

### Requirement 4: Stream handler finds and queues subscribers (AP-04)

**User Story:** As a tennis player, I want to be queued for a notification whenever a slot I subscribe to opens,
whether it is new or freed up, so that I hear about it on the next notifier run.

#### Acceptance Criteria

1. WHEN the Stream_Handler receives a batch of CourtAvailability stream records of which at least one decodes to an Opening_Change, THE Stream_Handler SHALL decode each record with `decodeSlotChange` and run Find_Subscribers once with the Slot_Changes of every record it decoded.
2. WHEN a batch holds Opening_Changes, THE Find_Subscribers use case SHALL query AP-04 once for each distinct Opened_Key in the batch and SHALL enqueue each user that those queries return exactly once.
3. WHEN a Slot_Change isn't an Opening_Change (a MODIFY from open to open, such as a change of `spaces` or price), THE Find_Subscribers use case SHALL make no AP-04 query and enqueue no user for it.
4. WHEN a batch's AP-04 queries return no user, THE Find_Subscribers use case SHALL make no enqueue call.
5. FOR ALL batches of Slot_Changes and all CourtSubscription contents, THE set of users that Find_Subscribers enqueues SHALL equal the union of the AP-04 results for the batch's distinct Opened_Keys, with each user enqueued once.
6. IF a record fails to decode, THEN THE Stream_Handler SHALL log `slot change undecodable` at error level with the record's event ID and sequence number and the error's name and message, SHALL report that record in `batchItemFailures`, and SHALL still run Find_Subscribers for the other records.
7. IF an AP-04 query or the enqueue fails, THEN THE Stream_Handler SHALL log `subscribers lookup failed` at error level with the error's name and message, and SHALL fail every decoded record of the batch, so that the event source mapping retries and bisects the batch.
8. WHEN Find_Subscribers completes, THE Stream_Handler SHALL log `subscribers queued` at info level with `slotsOpened`, `keysQueried` and `usersQueued`.
9. THE Stream_Handler SHALL keep logging one `slot opened` line for each Opening_Change, with the S02 attributes, so that the Dev_Trigger and earlier evidence queries still match.
10. THE Stream_Handler SHALL take its event source mapping as built in S02 (INFRASTRUCTURE.md §6.4): the `eventName` INSERT or MODIFY and `NewImage.available` true filter, starting position `LATEST`, batch size 100, bisect on error, reported batch item failures, 2 retry attempts, a maximum record age of 1 hour, parallelization factor 1 and Stream_Handler_Failures as the on-failure destination, plus a maximum batching window of 30 seconds.
11. WHEN no record of a batch decodes to an Opening_Change, THE Stream_Handler SHALL make no Find_Subscribers call and write no `subscribers queued` line, so that a batch of `spaces` or price changes behaves as in S02.

### Requirement 5: User-notification queue adapter

**User Story:** As a developer, I want the stream handler's messages built from the shared message schema, so that the
notifier can always read what the stream handler sends.

#### Acceptance Criteria

1. THE Sqs_User_Notification_Queue SHALL send one User_Notification_Message per user, with the body built through the `UserNotificationMessage` schema, in `SendMessageBatch` calls of at most 10 entries.
2. IF SQS reports failed entries in a `SendMessageBatch` response, THEN THE Sqs_User_Notification_Queue SHALL send the remaining batches and then throw one error that names each failed entry's user ID, code and message.
3. FOR ALL valid user IDs, encoding a User_Notification_Message with the Sqs_User_Notification_Queue and decoding it with `UserNotificationMessage` and `UserId.of` SHALL give the same user ID (round trip).
4. THE `UserNotificationMessage` schema and the `UserNotificationQueue` port SHALL be unchanged.

### Requirement 6: Notifier emails a user (AP-05 to AP-08)

**User Story:** As a tennis player, I want one email listing the open slots I asked for when something new opens, so
that I can book before someone else does.

#### Acceptance Criteria

1. WHEN the Notifier receives an SQS record, THE Notifier SHALL parse its body with `UserNotificationMessage`, build the user ID with `UserId.of`, and run Notify_User for that user.
2. WHEN Notify_User runs, THE Notify_User use case SHALL read the user's preferences with AP-05 before any other read, and SHALL send no email and make no AP-06 call when the preferences are missing or `active` is false, because subscription rows can be briefly stale (DATA_MODEL.md AP-12, S07 hand-off).
3. WHEN the user's preferences are active, THE Notify_User use case SHALL read the open slots of every court in the preferences for each date of the Notification_Week with AP-06, and SHALL keep only the slots that `Preferences.wants`.
4. FOR ALL preferences and stored CourtAvailability contents, THE slots in a sent email SHALL be exactly the Matching_Slots.
5. WHEN there are no Matching_Slots, THE Notify_User use case SHALL send no email and make no AP-07 or AP-08 call.
6. WHEN the Matching_Slots hold the same set of slot IDs as the Latest_Notification, ignoring order, THE Notify_User use case SHALL send no email and make no AP-08 call.
7. WHEN the Matching_Slots differ from the Latest_Notification's slot IDs, or the user has no notification, THE Notify_User use case SHALL compose the email with the Email_Composer, send it with the Ses_Email_Sender, and only then record it with AP-08, with `sentAt` from the clock, the slot IDs sorted, `slotCount`, `deliveryStatus` `sent`, the SES message ID and a `ttl` 90 days after `sentAt`.
8. IF the send fails, THEN THE Notify_User use case SHALL make no AP-08 call, and THE Notifier SHALL report the record in `batchItemFailures`.
9. IF AP-08 resolves false, THEN THE Notifier SHALL log `notification not recorded` at warn level with the user ID and the SES message ID, and SHALL treat the record as processed.
10. FOR ALL users and stored states, WHEN the Notifier processes the same User_Notification_Message twice with no change to the stored state in between, THE Notifier SHALL send at most one email (idempotence through AP-07).
11. THE Notifier SHALL process the records of one batch one after another.
12. WHEN the Notifier sends more than one email in one invocation, THE Notifier SHALL start each send at least 1,000 milliseconds after the previous send started, to stay within the Ses_Sandbox rate of 1 email a second. **Amended by S14** (`14-welcome-email` R13, Q8 (a)): the interval is 150 milliseconds since SES production access (14 emails a second; 2 concurrent Notifier invocations × 1,000 / 150 ≈ 13.3). The sandbox rate no longer applies.

### Requirement 7: No duplicate email from overlapping messages

**User Story:** As a tennis player, I want one email per change, not two in a row, when several courts open slots in
the same polling run.

#### Acceptance Criteria

1. FOR ALL Notifier batches that hold more than one User_Notification_Message for the same user, WHEN the stored slots and preferences don't change during the batch, THE Notifier SHALL send that user at most one email.
2. WHEN the Worker writes the open slots of one polling run's courts within 30 seconds, THE Stream_Handler mapping's batching window (R4.10) SHALL let those records arrive in one Stream_Handler batch, so that each subscribed user is queued once for that run.

### Requirement 8: SES email sender adapter

**User Story:** As the owner, I want emails sent through SESv2 with the configuration set, so that every email is
covered by the scoped permission and its bounces and complaints are reported.

#### Acceptance Criteria

1. THE Ses_Email_Sender SHALL send each email with the SESv2 `SendEmail` call, with the Sender_Address as `FromEmailAddress`, the email's recipient as the only destination address, the composed subject, text part and HTML part in UTF-8, and the Configuration_Set as `ConfigurationSetName`.
2. WHEN SES accepts the email, THE Ses_Email_Sender SHALL resolve to the `MessageId` of the response.
3. IF the `SendEmail` call rejects, or the response has no `MessageId`, THEN THE Ses_Email_Sender SHALL throw an error whose name is `EmailSendError` and whose message holds the SES error name and message and no email address.
4. THE Ses_Email_Sender SHALL take the Sender_Address and the Configuration_Set name from the Notifier's environment variables `SENDER_ADDRESS` and `SES_CONFIGURATION_SET`, parsed once at cold start by `backend/src/config/env.ts`.

### Requirement 9: Email content and golden files

**User Story:** As the owner, I want the email's exact text and HTML locked by a test, so that any change to what users
receive is deliberate and reviewed.

#### Acceptance Criteria

1. THE Email_Composer golden-file test SHALL compose emails for fixed inputs that cover one slot, several slots on two courts, a court that the catalogue no longer holds, a recipient with no name, and a name holding each of `& < > " '`, and SHALL compare the subject, the text part and the HTML part of each with its Golden_Files byte for byte.
2. THE golden-file test SHALL write or update Golden_Files only when it is run with an explicit update flag, which the Verify_Command doesn't set.
3. THE Email_Composer's wording and layout SHALL stay as S03 built them.

### Requirement 10: Email sending infrastructure (§6.5)

**User Story:** As the owner, I want each stage to send from its own authenticated subdomain of the project domain, a
configuration set with bounce and complaint reporting, and a send permission scoped to one identity, set and address,
so that the notifier can only send what it should, dev can't harm prod's sending reputation, and I hear about
delivery problems.

#### Acceptance Criteria

1. THE Sending_Domain construct in each stage's Stateful stack SHALL create exactly one SES email identity, the stage's Ses_Identity, as a domain identity with Easy DKIM using 2,048-bit keys and the Mail_From_Domain as its MAIL FROM domain, and THE Email_Sending construct SHALL import the Ses_Identity by name and SHALL create no SES email identity.
2. THE Email_Sending construct SHALL create one Configuration_Set with no physical name.
3. THE Configuration_Set SHALL have one event destination that sends `BOUNCE` and `COMPLAINT` events, and no other event type, to the Ops_Topic.
4. THE Email_Sending construct SHALL grant the Notifier role exactly one SES statement: `ses:SendEmail` on the Ses_Identity ARN and the Configuration_Set ARN, and, for each address in the stage's `sandboxRecipients`, that address's identity ARN, with the condition `StringEquals` `ses:FromAddress` equal to the Sender_Address (Q12).
5. THE Stage_Config SHALL hold `sesIdentity` `mail.dev.courtping.net` and `senderAddress` `alerts@mail.dev.courtping.net` for dev, `sesIdentity` `mail.courtping.net` and `senderAddress` `alerts@mail.courtping.net` for prod, and `opsEmail` for each stage, either as an address the User has supplied or as `null`; prod's `opsEmail` SHALL stay `null` until S11, which deploys prod.
6. THE Ops_Topic SHALL deny publishing without TLS, SHALL have exactly one email subscription to the Ops_Email WHERE the stage's `opsEmail` is set and none where it is `null`, and SHALL let SES publish the Configuration_Set's events through one topic-policy statement limited to `ses.amazonaws.com`, the stage's account and the Configuration_Set's ARN, because SES needs that permission to publish to a topic.
7. THE Ses_Identity SHALL have no default configuration set and SHALL leave feedback forwarding at its default, because the Ses_Email_Sender names the Configuration_Set on every send (R8.1) and bounces reach the Ops_Topic through it.
8. THE Sender_Domain SHALL appear in `infrastructure/lib/` and `backend/src/` only as the `HOSTED_ZONE` zone name and the `senderAddress` and `sesIdentity` values in `infrastructure/lib/config.ts`, so that moving to another domain is a config change and a redeploy.
9. IF a Stage_Config `opsEmail` is an empty string, isn't an email address, or uses a reserved example domain (`example.com`, `example.net`, `example.org`, or a name ending in `.example`, `.invalid`, `.test` or `.localhost`), THEN THE infrastructure tests SHALL fail.
10. IF a Stage_Config `senderAddress` isn't an address in the domain that `sesIdentity` names, IF a `sesIdentity` isn't a subdomain of the `HOSTED_ZONE` zone name, or IF the two stages' `sesIdentity` values are equal, THEN THE infrastructure tests SHALL fail.
11. THE Sending_Domain SHALL import the Hosted_Zone with the `HOSTED_ZONE` ID and zone name from `infrastructure/lib/config.ts`, received through the Stage_Config field `hostedZone` that every stage sets to `HOSTED_ZONE` (design D40), with no AWS lookup at synthesis, and SHALL create no hosted zone; the User SHALL supply the ID from a read-only `route53 list-hosted-zones-by-name` command before the infrastructure tasks, and `HOSTED_ZONE` SHALL be committed, as `ACCOUNT_ID` is, because a zone ID isn't secret.
12. THE Sending_Domain SHALL create, in the Hosted_Zone, exactly these records for its Ses_Identity: the three DKIM `CNAME` records whose names and values the identity returns; an `MX` record on the Mail_From_Domain with priority 10 and `feedback-smtp.<region>.amazonses.com`; a `TXT` record on the Mail_From_Domain with `v=spf1 include:amazonses.com ~all`; and a `TXT` record on `_dmarc.` followed by the Ses_Identity's name with `v=DMARC1; p=none`. It SHALL create no record on the Project_Domain's apex or on `dev.courtping.net`.
13. THE Ses_Identity and its records SHALL follow the stage's `retainData`: retained on deletion and replacement in prod, destroyed with the stack in dev.
14. THE Stage_Config SHALL hold `sandboxRecipients`, the stage's Sandbox_Recipients: `["winseyjro@googlemail.com"]` for dev and `[]` for prod; every dev entry SHALL pass the R10.9 address rules, prod's list SHALL stay empty, and S11 SHALL empty dev's after SES production access (Q12). **Amended by S13** (`13-auth-email-from-domain` D17, R9.5): S13 requested production access instead of S11 (granted 2026-12-30) and emptied dev's list, so both stages now hold `[]`.

### Requirement 11: Notifier and queue infrastructure (§6.4)

**User Story:** As the owner, I want the notifier's function, queue and mapping set so that an SES rejection is retried
and a message that keeps failing lands in a DLQ instead of vanishing.

#### Acceptance Criteria

1. THE Notification_Engine SHALL create the Notifier as a `TennisFunction` with the construct ID `Notifier`, a 30-second timeout, and exactly the environment variables `USER_PREFERENCES_TABLE`, `COURT_AVAILABILITY_TABLE`, `NOTIFICATION_HISTORY_TABLE`, `SENDER_ADDRESS` and `SES_CONFIGURATION_SET` next to the `TennisFunction` defaults.
2. THE Notification_Engine SHALL create the User_Notification_Queue with a visibility timeout of 180 seconds (6 times the Notifier timeout), a redrive policy to the User_Notification_DLQ with `maxReceiveCount` 5, a retention period of 4 days, SQS-managed encryption and a TLS-only queue policy.
3. THE User_Notification_DLQ SHALL keep messages for 14 days, with SQS-managed encryption and a TLS-only queue policy.
4. THE Notification_Engine SHALL map the User_Notification_Queue to the Notifier with batch size 10, reported batch item failures and maximum concurrency 2.
5. WHEN SES rejects a send for a record on every receive, THE User_Notification_Queue SHALL deliver the record 5 times and then move it to the User_Notification_DLQ.
6. THE User_Notification_Queue SHALL have a retention period longer than 5 times its visibility timeout, so that a message that fails on every receive reaches the User_Notification_DLQ before it expires.
7. THE Notification_Engine SHALL give the Stream_Handler exactly the environment variables `COURT_SUBSCRIPTION_TABLE` and `USER_NOTIFICATION_QUEUE_URL` next to the `TennisFunction` defaults, and SHALL keep its construct ID and 10-second timeout.
8. THE infrastructure tests SHALL check the Stream_Handler mapping's filter criteria, retry attempts, maximum record age, bisect setting, batching window and on-failure destination, and the Notifier mapping's settings, against the synthesised template.
9. THE Notification_Engine SHALL create the new resources after the existing ones and SHALL rename no existing construct, so that every existing logical ID stays the same.

### Requirement 12: Least-privilege permissions

**User Story:** As the owner, I want the stream handler and the notifier to hold exactly the permissions their access
patterns need, so that a bug in either can't touch data it has no business with.

#### Acceptance Criteria

1. THE Stream_Handler role's default policy SHALL hold exactly the X-Ray write statement, the stream-read statement from the event source on the CourtAvailability stream ARN, the send statement from the on-failure destination on Stream_Handler_Failures, a hand-written `dynamodb:Query` on the CourtSubscription table ARN with no index resource, and `sqs:SendMessage` on the User_Notification_Queue.
2. THE Notifier role's default policy SHALL hold exactly the X-Ray write statement, `dynamodb:GetItem` on the UserPreferences table ARN, `dynamodb:Query` on the CourtAvailability table ARN, `dynamodb:Query` and `dynamodb:PutItem` on the NotificationHistory table ARN, the SQS consume statement from the event source on the User_Notification_Queue, and the R10.4 SES statement.
3. THE two roles SHALL hold no wildcard action, no `index/*` resource and no `Resource: "*"` apart from the X-Ray write statement.
4. THE Notifier role SHALL hold no permission on the CourtSubscription table and no write permission on the UserPreferences or CourtAvailability tables.

### Requirement 13: Functions, bundles and compliance

**User Story:** As the owner, I want the new and changed functions to follow the project's Lambda, layout and
compliance rules, so that they behave like the other functions and synthesis stays clean.

#### Acceptance Criteria

1. THE Notifier entry file `backend/src/entrypoints/engine/notifier.ts` and the Stream_Handler entry file SHALL hold only imports and `export const handler = <factory>(…)`, and each handler factory SHALL import nothing from `composition/`, `config/`, `adapters/`, the AWS SDK or the Powertools Logger.
2. THE Stream_Handler entry file SHALL keep importing `decodeSlotChange` from `adapters/dynamodb/streams/`, and no other new import from `adapters/` SHALL appear in any entrypoint.
3. WHEN the bundle test imports the Notifier bundle and the Stream_Handler bundle in a child Node process with dummy environment values and no network access, THE bundle SHALL load and export a `handler` function.
4. WHEN the bundle test invokes the Stream_Handler bundle with a record that opens no slot, THE handler SHALL return no batch item failure and make no network call.
5. THE app SHALL synthesise with cdk-nag and RequireRetention reporting no error, with the acknowledgements that the design lists, each with a written reason, and `npm run synth` SHALL succeed for all five stacks without AWS credentials.

### Requirement 14: Cost

**User Story:** As the owner, I want the notification path's cost estimated and any risk above £5 a month flagged
before I deploy, so that sending email can't run up the bill unnoticed.

#### Acceptance Criteria

1. THE design SHALL estimate the monthly cost of S06's additions at 10 users: SES sends, Notifier and Stream_Handler invocations and duration, the User_Notification_Queue mapping's idle polling against the account's shared 1 million free SQS requests, the AP-04 to AP-08 reads and writes, and Ops_Topic email notifications.
2. THE design SHALL estimate the worst case under open sign-up, both while the Ses_Sandbox caps sending at 200 emails in 24 hours and after production access, and SHALL flag every path whose estimate exceeds £5 a month.
3. IF any S06 estimate exceeds £5 a month, THEN THE design SHALL name the bound that limits it and ask the User to accept or change it at gate 2.

### Requirement 15: What must not change

**User Story:** As the owner, I want S06 to add the notification path and the Better fix without disturbing the stored
data, the old system's emails or the work of S02 to S07, so that dev keeps polling and nothing stateful is replaced.

#### Acceptance Criteria

1. THE files under `legacy/`, `har/` and `docs/reference/`, root `SPEC.md` and root `ARCHITECTURE.md` SHALL be unchanged.
2. THE repository ports `PreferencesRepository`, `SlotRepository`, `SubscriptionRepository` and `NotificationRepository`, and the public methods of the four DynamoDB repositories, SHALL be unchanged.
3. THE Legacy_Stack SHALL keep sending its emails unchanged, because S06 deploys no legacy stack and neither imports nor changes the Legacy_Identity.
4. WHILE the account is in the Ses_Sandbox, THE dev Notifier SHALL be able to deliver only to SES-verified addresses, and S06 SHALL request no SES production access.
5. THE files under `backend/src/domain/` SHALL be unchanged.
6. THE orchestrator, the schedules, the court-check queue and DLQ, the Worker's event source mapping and IAM statements, the subscription-sync path and the API SHALL be unchanged; the Worker's code SHALL change only through the Better adapter files of R1.
7. THE Stateful_Snapshots SHALL be unchanged apart from the Sending_Domain's resources (R10.1, R10.12) and outputs that the App stacks read, and the four tables and the user pool SHALL keep their logical IDs and properties.
8. THE App_Snapshots SHALL differ from `main` only by the Notifier, its role, log group and mapping, the User_Notification_Queue and User_Notification_DLQ, the Email_Sending and Ops_Topic resources, the Stream_Handler's environment, policy and mapping batching window, their cdk-nag metadata, the parameters that read Stateful outputs, and `S3Key` lines.
9. THE existing behaviour of the test fakes SHALL be unchanged, with any new fake option added alongside the existing ones.
10. THE S01 to S05 and S07 tests SHALL pass with unchanged case names and expected outcomes, apart from the cases that the design's "Existing tests that change" table lists; outside those cases, test code may change only mechanically (imports, setup helpers, construct props and `StageConfig` literals).
11. THE existing Better fixtures under `backend/test/fixtures/better/` SHALL be unchanged, and the `BetterApiClient.test.ts` case `names the date and the field for a missing status` SHALL change only as the design's "Existing tests that change" table says, because Q1 makes a missing status valid.
12. THE Repository SHALL add only the dependency `@aws-sdk/client-sesv2`, pinned to the same version as the other AWS SDK clients, to `backend/package.json`, and the packages npm adds to `package-lock.json` for it.

### Requirement 16: Dev trigger covers the notifier

**User Story:** As the owner, I want the on-demand dev run to show the notification path, so that I can check S06 in
dev without reading each log group by hand.

#### Acceptance Criteria

1. THE Dev_Trigger SHALL read the User_Notification_DLQ's depth next to the existing failure queues and SHALL count a non-empty User_Notification_DLQ as it counts the others.
2. WHEN the run's window holds `subscribers queued`, `user notified`, `notification skipped` or `notification failed` lines, THE Dev_Trigger SHALL print the number of each.
3. THE Dev_Trigger SHALL keep its account and region checks, the meaning of its exit codes and its other output unchanged.

### Requirement 17: Dev deploy and evidence (user-run)

**User Story:** As the owner, I want S06 deployed to dev with evidence of a real email from a real slot opening and of
polling recovered, so that S08 and S11 build on a notification path proven in AWS.

#### Acceptance Criteria

1. WHEN the User runs the design's read-only SES checks before the first deploy (`aws-vault exec tennis -- aws sesv2 get-account --region eu-west-2`, `list-email-identities`, and `get-email-identity` for the User's own address), THE output SHALL show the User's address verified for sending in eu-west-2 and no existing identity named the dev Ses_Identity or the dev Sender_Address, and the deploy evidence SHALL record the account's production-access status and send quota.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`, THE diff SHALL show in `TennisDev-Stateful` only the added Sending_Domain resources (one `AWS::SES::EmailIdentity` and six `AWS::Route53::RecordSet`) and R15.7's outputs and, in `TennisDev-App`, only added resources, the Stream_Handler's environment, policy and batching-window changes and `Code.S3Key` changes, with no resource replaced or removed.
3. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/`, immediately after the Agent's `npm run build` and Verify_Command have passed, both stacks SHALL reach `UPDATE_COMPLETE` in eu-west-2, and the IAM approval prompt, checked against R12 before approval, SHALL list only the R12 statements, the Lambda trust statement, the TLS-only queue and topic policies, the SES publish statement on the Ops_Topic (R10.6), and the `AWSLambdaBasicExecutionRole` attachment.
4. WHEN the User confirms the Ops_Topic subscription from its email, THE topic's subscription list SHALL show the Ops_Email as confirmed.
5. WHEN the deploy has finished, THE User SHALL record the Court_Check_DLQ's message count and then purge the Court_Check_DLQ, and SHALL NOT purge it before the R1 fix is deployed.
6. WHEN the scheduled runs of one evening after the purge have finished, covering at least 21:00 to 22:45 London time (or the window that R2.5 identifies), THE Worker log group SHALL hold a `court checked` line for each of `highbury-tennis`, `tennis-court-outdoor` and `tufnell-park-tennis` in every run and no `court check failed` line, and the Court_Check_DLQ SHALL report `ApproximateNumberOfMessages` 0.
7. WHEN a slot opens in dev for a court, day and hour that a test user subscribes to, where the test user's email is the User's own SES-verified address, either from a scheduled run or from the design's controlled reopening followed by the Dev_Trigger, THE User's inbox SHALL receive one email that lists that slot, the Notifier SHALL log `user notified` with the SES message ID, and NotificationHistory SHALL hold one item for the test user with `deliveryStatus` `sent` and that message ID.
8. WHEN a later run finds the same Matching_Slots for the test user, THE Notifier SHALL log `notification skipped` with the reason `already-notified`, and the User's inbox SHALL receive no second email.
9. WHEN the User sends one SES test email through the Configuration_Set to the SES mailbox simulator's bounce address, THE Ops_Email SHALL receive an SNS notification of the bounce.
10. WHEN the User sends one message with an invalid body to the User_Notification_Queue, THE User_Notification_DLQ SHALL hold it within 20 minutes, after 5 `notification failed` lines for its message ID, and the deploy evidence SHALL record both before the User purges the User_Notification_DLQ.
11. WHEN the evidence steps have finished, THE Court_Check_DLQ, `ScheduleDlq`, Stream_Handler_Failures, `SyncFailures` and the User_Notification_DLQ SHALL each report `ApproximateNumberOfMessages` 0, and `aws-vault exec tennis -- npm run trigger:dev` SHALL exit with code 0.
12. THE deploy commands in this spec SHALL name only `TennisDev-Stateful` and `TennisDev-App`.
13. WHEN the dev deploy task starts, THE Agent SHALL add an infrastructure test that fails while the dev Stage_Config's `opsEmail` is `null`, then ask the User for the dev Ops_Email and set it in the dev Stage_Config, so that the Verify_Command that R17.3 requires can't pass with the address unset.
14. IF the User supplies no dev Ops_Email, THEN THE Agent SHALL stop before the dev deploy.
15. IF the R17.1 checks show the User's address not verified for sending in eu-west-2 while the account is in the Ses_Sandbox, or show an existing identity named the dev Ses_Identity or the dev Sender_Address, THEN THE Agent SHALL stop before the dev deploy and ask the User.
16. WHEN the dev deploy has finished and before the R17.7 email test, THE User SHALL run `aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity mail.dev.courtping.net --region eu-west-2`, and its output SHALL show `VerifiedForSendingStatus` true, `DkimAttributes.Status` `SUCCESS` and `MailFromAttributes.MailFromDomainStatus` `SUCCESS`; IF it doesn't within 72 hours of the deploy, THEN THE Agent SHALL stop and ask the User.

### Requirement 18: Documentation close-out

**User Story:** As a developer, I want the docs to match what S06 built and fixed, so that S08 and S11 start from
accurate notification behaviour, costs and queue state.

#### Acceptance Criteria

1. THE INFRASTRUCTURE.md SHALL describe as built: the new Stage_Config fields and `HOSTED_ZONE` in §2, the Sending_Domain in the Stateful stack, the Project_Domain's name plan (apex and `dev.` for the websites, `mail.` and `mail.dev.` for SES), the Stream_Handler and Notifier columns, the user-notification queue and the batching window in §6.4, Email_Sending in §6.5, the Monitoring construct with the Ops_Topic in §6.7, the two roles in §7, the new acknowledgements in §8, the S06 deploy notes in §10, the S06 costs and any £5 flag in §11, and §12 item 14 settled.
2. THE INFRASTRUCTURE.md §10 S05 deferred-check bullet SHALL no longer say that the Court_Check_DLQ holds one `no-such-court` test message, and SHALL record what it held from the null-status failures and when it was purged.
3. THE SOFTWARE_ARCHITECTURE.md SHALL describe the two use cases as wired in §5.1, the Notifier and Stream_Handler entrypoints and their log lines in §7, the new adapters in §8, and the Better_Client's Not_Bookable_Yet rule.
4. THE DATA_MODEL.md SHALL describe AP-04 to AP-08 as built, record the answer to §8 Q7 (set equality, Q2 answer), and name S06 in its status line.
5. THE README.md SHALL describe the notification path in dev, how to see a dev email and its NotificationHistory item, and the Dev_Trigger's new output.
6. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S06 as done, record its scope changes (including that it absorbed the Better null-status fix that S07 handed to an S05 bugfix spec), correct the S05 entry's note about one `no-such-court` message in the Court_Check_DLQ, and record the hand-offs to S08 (alarms on the Ops_Topic and the User_Notification_DLQ), S09 (the websites on `courtping.net` and `dev.courtping.net`, their ACM certificates in us-east-1 and the `siteOrigins` entries), and S11 (prod's `opsEmail`, the dev-recipient guard before SES production access, emptying dev's `sandboxRecipients` after production access, the prod Ses_Identity that the first prod deploy creates and its verification check, and the optional apex hardening `v=spf1 -all` with DMARC `p=reject`).
7. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary SHALL be recorded in the final task.


## Gate 1 questions (answered)

You answered all ten on 2026-12-28. Q6 chose the sender, and whether its domain is verified in eu-west-2 is still
unknown, so that stays a read-only check you run before the first deploy (R17.1, R17.15). For Q5 you didn't give the
ops address or say whether dev and prod share one, so `opsEmail` is a Stage_Config value that you supply for dev just
before the deploy (R17.13, R17.14) and that S11 sets for prod (R10.5). Every other answer is the recommendation.

- **Q1. Which `null`-like statuses are valid? (R1.1, R1.2, R15.11.)** The logs show `status: null`. A missing
  `status` key hasn't been seen. **Recommendation: accept `null` and a missing `status` key, and keep rejecting a
  missing `action_to_show` object or a non-string, non-null status.** Both mean "nothing to book", and Better
  dropping the key is the same change in another form. It changes one S05 test case (`a missing status`), whose
  expectation flips from a failure to an accepted entry. The alternative, `null` only, changes no existing test but
  would fail the whole court again if Better ever drops the key.
  **Answer (2026-12-28): the recommendation.** `null` and a missing key are both accepted (a missing key is returned
  as `null`); a missing `action_to_show` or any other non-string status still fails (R1.1, R1.2, R1.4).
- **Q2. Which slot sets count as "already emailed"? (R6.6, R15.5; S03 Q9, DATA_MODEL.md §8 Q7.)** Options:
  (a) **set equality, as S03 built it**: skip only when the matching set equals the last email's set. A slot that was
  emailed, booked and freed again isn't emailed again if the rest of the set is unchanged (legacy behaves the same),
  and an email is sent when the set shrank and a re-freed slot came back.
  (b) **subset**: skip when every matching slot was already in the last email. Fewer repeat emails, the same
  re-freed gap, and a change to `Notification` and two S03 test expectations.
  (c) **re-send re-freed slots**: carry the opened slot IDs and their opening time in the message and send when one
  opened after the last email. This tells users about cancellations, but changes the message schema (R5.4) and
  re-sends every slot after a Better glitch that empties a date and refills it on the next run (S05 D20).
  **Recommendation: (a)**, recorded as the answer to DATA_MODEL.md §8 Q7 with the cancellation gap noted for a later
  spec. It matches the plan's key criterion and changes no domain code.
  **Answer (2026-12-28): (a) set equality.** The domain is unchanged (R15.5), DATA_MODEL.md §8 Q7 records the answer
  and the cancellation gap (R18.4).
- **Q3. Should one bad date still fail the whole court check? (R3.1.)** Today (S05 R6) the other 6 dates are written
  on the first receive, then the record fails, SQS delivers it 4 more times (each refetching all 7 dates, 28 extra
  Better requests per court), and it lands in the Court_Check_DLQ. Options: (a) **keep this**: the DLQ is the signal
  S08's alarm will watch, and the R1 fix removes the current cause. (b) **fail only when every date fails**: log the
  failed dates at error level, let the record succeed and leave the date to the next run 15 minutes later. This stops
  the retries, but a date that keeps failing never reaches the DLQ, so S08 would need a log-metric alarm instead.
  **Recommendation: (a)**, because it keeps the existing alarm path and changes no S05 behaviour or test.
  **Answer (2026-12-28): (a) keep the S05 behaviour** (R3.1).
- **Q4. Stopping duplicate emails when several courts open slots in one run. (R4.10, R7.2.)** The worker checks 2
  courts at a time, so one run's writes can reach the stream handler in 2 or 3 batches. Each batch queues the user,
  and 2 notifier invocations can then run at once, both read "no email yet" (AP-07) and both send. Options: (a)
  **accept it** and record it. (b) **a 30-second maximum batching window on the stream-handler mapping**, so one
  run's writes usually arrive in one batch, plus the notifier's one-after-another processing (R6.11, R7.1). It adds
  up to 30 s of latency and costs nothing. (c) **a FIFO user-notification queue grouped by user**, which serialises
  each user's messages but changes INFRASTRUCTURE.md §6.4's queue type and lets one failing message hold up that
  user's later ones for about 15 minutes. **Recommendation: (b).** It doesn't remove every duplicate (a retry or a
  late write can still split a run), so the design records the remaining case.
  **Answer (2026-12-28): (b) a 30-second batching window** (R4.10, R7.2), with the remaining case recorded in the
  design's Risks.
- **Q5. The ops topic. (R10.3, R10.5, R10.6.)** INFRASTRUCTURE.md §6.7 puts the ops topic in S08's `Monitoring`
  construct, but S06 needs it for bounce and complaint events. Options: (a) **S06 creates the topic at the construct
  path S08 will use** (for example `Monitoring/OpsTopic`), in both stages, with its email subscription; S08 then adds
  only the alarms. (b) S06 creates a separate SES-events topic. (c) S06 adds no event destination and S08 adds it
  later, which leaves dev bounces unreported until then. **Recommendation: (a).** **Also needed: the Ops_Email
  address, and whether dev and prod share it.**
  **Answer (2026-12-28): (a) `Monitoring/OpsTopic`, created by S06 in both stages.** No address was given, and
  whether the stages share one is open. `opsEmail` is a Stage_Config value that may be `null`; a `null` stage gets the
  topic with no subscription. No placeholder address is ever committed (R10.9): the Agent asks you for the dev
  address in the dev deploy task, after adding a test that fails while it is unset, so the deploy can't run without
  it (R17.13, R17.14). Prod's stays `null` until S11, which deploys prod (R10.5).
- **Q6. Sender address and SES identity. (R8.1, R10.1, R10.4, R10.5; INFRASTRUCTURE.md §12 item 14.)** The
  architecture diagram shows `tennis@winseyjro.uk`; INFRASTRUCTURE.md §2's example is `alerts@winseyjro.uk`. **Which
  address should send, and is it the same in both stages?** Whether `winseyjro.uk` (a domain identity) or an
  address identity is verified in eu-west-2, and the account's sandbox status there, are AWS facts, checked with
  these read-only commands:

  ```sh
  aws-vault exec tennis -- aws sesv2 get-account --region eu-west-2
  aws-vault exec tennis -- aws sesv2 list-email-identities --region eu-west-2
  aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity winseyjro.uk --region eu-west-2
  ```

  If the domain isn't verified in eu-west-2, S06 can't send from it there, and the region rule (eu-west-2 only)
  means verifying it there is a step you run before the deploy.
  **Superseded the same day by Q11 (`courtping.net`); kept for the record.**
  **Answer (2026-12-28): `alerts@winseyjro.uk` from the `winseyjro.uk` identity, in both stages, for now.** You plan a
  dedicated project domain later, so the sender address and the identity are Stage_Config values (`senderAddress`,
  `sesIdentity`) and appear nowhere else in `infrastructure/lib/` or `backend/src/` (R10.5, R10.8); a domain change
  is then a config change and a redeploy. Whether `winseyjro.uk` is verified in eu-west-2 is still unknown: the
  commands above are a USER-RUN check before the first deploy, and the dev deploy stops if the identity isn't
  verified (R17.1, R17.15).
- **Q7. The sandbox send rate. (R6.12.)** The sandbox allows 1 email a second. INFRASTRUCTURE.md §6.4 assumed that
  processing records one after another keeps under it, but back-to-back sends take about 0.1 to 0.2 s each.
  **Recommendation: space sends in one invocation at least 1 s apart.** With `maxConcurrency` 2 two invocations can
  still send at once; SES then answers with a throttling error, the SDK retries it, and if that fails the record is
  retried by SQS (R6.8). A batch of 10 then takes about 10 s, inside the 30 s timeout. The alternative is no spacing,
  relying on those retries alone, which on a release night can delay some users' emails by the 180 s visibility
  timeout.
  **Answer (2026-12-28): the recommendation, at least 1,000 ms between send starts** (R6.12).
- **Q8. Keeping dev on verified addresses. (R15.4.)** Dev and prod share the account and region, so SES production
  access, which S11 requests, would also let dev email anyone who signs up to the dev pool. Options: (a) **rely on
  the sandbox in S06**, and hand S11 a guard to add before it requests production access; (b) add a dev-only
  `ses:Recipients` condition to the R10.4 statement now (SESv2 `SendEmail` supports that key,
  [service authorization reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_sesv2.html)),
  which puts the allowed addresses into `config.ts` and so into git. **Recommendation: (a)**, with the hand-off
  recorded (R18.6).
  **Answer (2026-12-28): (a) rely on the sandbox**, with the guard handed to S11 (R15.4, R18.6).
- **Q9. Capturing the null-status fixture. (R2.2.)** Following S05 D25: **you approve up to 3 GETs at task time,
  for one affected court on the newest date of the window (London today + 6), sent from the Agent's machine.** If
  the failures recur in the hour before Better's 22:00 release, the capture has to run in that hour. The dates and
  times that failed can be confirmed with this read-only command (find the log group name first with
  `aws-vault exec tennis -- aws logs describe-log-groups --log-group-name-prefix
  TennisDev-App-NotificationEngineWorker --region eu-west-2`):

  ```sh
  aws-vault exec tennis -- aws logs filter-log-events --log-group-name <worker log group> \
    --filter-pattern '{ $.message = "court check failed" }' --start-time 1798372800000 --region eu-west-2 \
    --query 'events[].[timestamp,message]' --output text
  ```

  (`1798372800000` is 2026-12-27 12:00 UTC.) The alternative is that you capture the response yourself with `curl`
  and hand the file to the Agent.
  **Answer (2026-12-28): the recommendation.** You approve up to 3 GETs at task time; the log read above is a
  USER-RUN step in the same task, and its result goes into the design (R2.2, R2.5).
- **Q10. The untracked `better-d7.json` in the repo root.** It is a saved Better 422 body from 26 Dec, left over
  from S05, and it is byte-for-byte the same JSON as the existing fixture `times-not-viewable-422.json`.
  **Recommendation: delete it**, because it adds nothing. Nothing commits it without your approval.
  **Answer (2026-12-28): delete it, early in the tasks, after the Agent confirms it duplicates the fixture** (R2.7).
  A check while designing (2026-12-28) found the two files are **not** byte-identical: `better-d7.json` is 184 bytes
  of compact JSON and the fixture 223 bytes of indented JSON, and they parse to the same value. The task therefore
  shows you both results and deletes the file only after you confirm.

## Question after gate 1 (answered)

- **Q11. The project domain. (R10.1, R10.5, R10.7, R10.8, R10.10–R10.13, R15.3, R15.7, R17.1, R17.2, R17.15,
  R17.16, R18.1, R18.6; replaces the Q6 answer.)** On 2026-12-28 the User registered `courtping.net` in Route 53,
  which created a public hosted zone in the account, and asked for it to be used for SES in S06 with this name plan:
  `courtping.net` for the prod website, `mail.courtping.net` for prod email, `dev.courtping.net` for the dev website
  and `mail.dev.courtping.net` for dev email. Options for where each stage's SES identity lives: (a) **the stage's
  Stateful stack**, so that destroying or redeploying the App stack never recreates the identity (new DKIM tokens,
  another verification wait, a reset sending reputation); this revises "no Stateful change" (R15.7, design D35);
  (b) the App stack's `EmailSending`, which changes fewer criteria but ties the identity's life to the App stack.
  **Recommendation: (a)**, with Easy DKIM, a custom MAIL FROM domain `bounce.<identity>` (SPF aligned) and a DMARC
  record `p=none` on each mail subdomain, the zone imported by a committed ID, and the website names handed to S09.
  **Answer (2026-12-28): (a), as recommended.** Dev sends `alerts@mail.dev.courtping.net` from
  `mail.dev.courtping.net`, prod `alerts@mail.courtping.net` from `mail.courtping.net` (R10.5). S06 no longer uses
  `winseyjro.uk`; the Legacy_Stack keeps it unchanged (R15.3). The zone ID is a value the User supplies before the
  infrastructure tasks (R10.11). Verification is checked after the dev deploy instead of before it (R17.16).

## Question after the first dev send (answered)

- **Q12. Sandbox recipient identities in the send grant. (R10.4, R10.14, R12.2; design D41, Risks.)** Asked and
  answered on 2026-12-28, after the first dev send in task 15.8 failed. The Notifier logged, between 21:32 and
  21:38 GMT (4 lines, messages `12264a16…` and `b799ed3f…`), `EmailSendError AccessDeniedException: User
  '…assumed-role/TennisDev-App-NotificationEngineNotifierFunctionSer-…' is not authorized to perform
  'ses:SendEmail' on resource 'arn:aws:ses:eu-west-2:711801599713:<address>'`, where the redacted resource is
  `identity/winseyjro@googlemail.com`, the verified recipient's address identity. That confirms the design's Risks
  bullet "Sandbox recipient checks": in the sandbox SES also authorises the send against the recipient's identity.
  Options: (a) **a dev-only list of Sandbox_Recipients** in the Stage_Config, each named by its identity ARN in the
  R10.4 statement, with prod's empty; (b) `identity/*` in the R10.4 statement, which needs a cdk-nag IAM5
  acknowledgement and covers every identity in the account. **Answer (2026-12-28): (a), a dev-only list**, dev
  `["winseyjro@googlemail.com"]` and prod `[]` (R10.14); S11 empties dev's after production access. Q8's answer
  stands: the list authorises sends to the named addresses and is not the recipient guard handed to S11.
  Side note: the log redaction also hid the `identity/` prefix, because its pattern allows `/` in an address's
  local part; this is harmless, as the address stays hidden.
