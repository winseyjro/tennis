# Requirements Document
## Introduction
S19 (`19-save-email-and-booking-window`) does two things. **Part A** sends an "alerts saved" email after every later
preference save that changes a user's choices, listing the courts free now. **Part B** makes the worker ask Better
only for the dates a guest can book, and corrects the copy that says new slots appear "at 10pm for the next day".
The scope and the answers to Q1–Q7 come from [design.md](./design.md) (draft 1, recommended answers). Criterion IDs
are written `R<n>.<m>`. Part B's requirements assume H2 (design "Overview"); the dev worker's logs confirm it (design, findings
table), and task 1's live captures confirm the release minute (R8.3).
## Glossary
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec` and never deploys
  `TennisProd-*`.
- **Subscriber**: a person with a UserPreferences item.
- **Save**: one `PUT /me/preferences`, which writes the item and so produces one stream record.
- **Changed_Choices**: a save whose new `active` flag, courts (as a set) or watched `(day, hour)` pairs differ from the
  previous save's (`Preferences.sameChoicesAs` false). A change to email or name alone isn't one.
- **Saved_Email**: the email `composeSaved` builds, sent for `kind: "saved"`.
- **Welcome_Email**: S14's email, for `kind: "welcome"`. Unchanged.
- **Alert_Email**: the slot-opened email (`kind` absent). Unchanged.
- **Current_Slots**: the wanted open slots in the week (`wantedOpenSlots`) that haven't started (S14 D9).
- **Guest_Window**: the dates Better's public API returns for a request with no login: `today` to `today + 5` during
  the day, and `today + 6` from the 22:00 release (H2).
- **Extra_Date**: `today + daysAhead + 1`, fetched only from `extraDayFrom`.
- **Unreleased_Date**: a date for which Better answers 422 with a non-empty `errors.date` list.
- **Capture**: a guest request to Better's `v2/times` or `dates` endpoint made with the headers `BetterApiClient` sends,
  recorded with its London time, HTTP status and the count of entries by `action_to_show.status`.
- **Landing_FAQ**: the `faq` entries in `frontend/src/content/landing.ts`.
- **Verify_Command**: `npm run verify`.
## Requirements
### Requirement 1: The trigger for the saved email
**User Story:** As a subscriber who changes my courts or times, I want an email with what's free now, so I don't have to
open the site to find out.
#### Acceptance Criteria
1. WHEN the subscription-sync handler syncs a MODIFY record whose NewImage has `active` true, whose OldImage decodes, and
   whose choices are Changed_Choices, and the record's `ApproximateCreationDateTime` is under 15 minutes before now,
   THE handler SHALL queue one `UserNotificationQueue` message `{ "userId": …, "kind": "saved" }`.
2. WHEN a record is an INSERT with `active` true and under 15 minutes old, THE handler SHALL queue the Welcome_Email
   message as S14 specifies and no Saved_Email message.
3. THE handler SHALL queue nothing for a MODIFY whose choices are unchanged, whose NewImage has `active` false (a
   pause), whose OldImage is missing or unreadable, or that is 15 minutes old or older or has no creation time; for a
   REMOVE; or for a record whose decode or sync failed.
4. WHEN the enqueue fails, THE handler SHALL log `warn` "saved email not queued" with the user ID and the error's name
   and message, and SHALL NOT report the record as a batch item failure.
5. THE handler's "subscriptions synced" line, its row changes and its failure behaviour SHALL be unchanged.
6. A change to only the email address or name SHALL NOT be Changed_Choices.
### Requirement 2: The message
#### Acceptance Criteria
1. THE `UserNotificationMessage` schema SHALL accept `{ userId }`, `{ userId, kind: "welcome" }` and
   `{ userId, kind: "saved" }`, and SHALL reject any other `kind` and any extra field.
2. THE queue adapter SHALL send Alert_Email message bodies and Welcome_Email message bodies byte for byte as before.
3. WHEN SQS rejects the entry, THE adapter SHALL throw `UserNotificationQueueError`, as for the welcome.
### Requirement 3: Sending the saved email
#### Acceptance Criteria
1. WHEN the Notifier receives `kind: "saved"`, THE Notifier SHALL run `SendSavedEmail` and not `NotifyUser` or
   `SendWelcomeEmail`.
2. THE use case SHALL read the user's current preferences (AP-05) and skip with `no-preferences` or `inactive`, then
   skip with `recipient-not-allowed` when S13's allow-list is set and lacks the address, in that order.
3. THE use case SHALL read Current_Slots and send one email listing them, or the no-courts form when there are none.
4. THE use case SHALL NOT read NotificationHistory (no `latestFor`, no `listFor`), and SHALL NOT apply the daily cap or
   AP-07. WHEN the email lists at least one slot, THE use case SHALL record one Notification (AP-08) after the send,
   `sent` with the SES message ID and the slots listed, as `SendWelcomeEmail` does. THE no-courts form SHALL record
   nothing. (Amended by S19 task 14, user decision 2027-01-02.)
5. WHEN SES refuses the address for good (`PermanentEmailRejection`), THE use case SHALL return `failed`, record a
   `failed` Notification when the email would have listed slots and nothing when it would not. WHEN the send fails for another reason, THE use case SHALL rethrow, so SQS retries.
6. THE Notifier SHALL log the result with the lines in design "Notifier handler and composition", with no email address
   or name in any line.
7. `NotifyUser`, `SendWelcomeEmail` and their existing tests SHALL pass unchanged, apart from the tests R1.3 and R5.3
   name.
### Requirement 4: The email
#### Acceptance Criteria
1. THE Saved_Email SHALL have the two forms and the subject, heading and text in design "Email text", and an HTML body
   with the same paragraphs in the alert's layout.
2. THE subject SHALL hold no user-supplied text, and the HTML SHALL escape the user's name, as the alert does.
3. THE greeting, slot lines, booking links, footer link and sign-off SHALL be the alert's.
4. THE existing golden files in `backend/test/fixtures/emails/` SHALL not change.
### Requirement 5: What Part A leaves alone
#### Acceptance Criteria
1. Part A SHALL add no table, attribute, queue, Lambda, IAM statement or environment variable, and SHALL NOT change any
   construct ID or logical ID.
2. THE NotificationHistory table SHALL hold one item for each Saved_Email that lists slots, and none for the
   no-courts form. Its tables, keys and attributes SHALL not change (amended by task 14).
3. THE existing test "not queued for a MODIFY" SHALL be replaced by the R1.1 and R1.3 cases, and no other S14 test SHALL
   change.
### Requirement 6: Evidence for the booking window
**User Story:** As the owner, I want the window and the 22:00 release checked against Better itself, so the change
rests on a measurement.
#### Acceptance Criteria
1. THE Agent SHALL make Captures of `today + 4`, `today + 5`, `today + 6` and `today + 7` for two Better courts at
   21:30, 21:55, 22:00, 22:02, 22:05, 22:15 and 22:30 London time on one evening, and of the `dates` endpoint at the
   same times, with at least 1 second between requests.
2. THE Agent SHALL record every Capture in tasks.md under task 1, including its London time, status and entry counts.
3. THE Agent SHALL conclude H1 or H2 from the Captures with the rule in task 1, and WHEN the result is H1 or neither,
   SHALL stop and ask before task 3 (design D1).
4. THE Agent SHALL record the first Capture at which `today + 6` returns any `BOOK` entry, and the time it first
   returns any entry.
5. THE Agent SHALL make no other requests to Better than these Captures.
### Requirement 7: The date list
**User Story:** As the owner, I don't want to send Better requests for a date a guest can't book.
#### Acceptance Criteria
1. THE catalogue SHALL give every Better court `daysAhead` 5 and `extraDayFrom` `"22:00"`, and SHALL leave the ClubSpark
   courts' fields unchanged.
2. `datesToCheck(court, now)` SHALL return `today` to `today + daysAhead` in London dates, and one more date, `today +
   daysAhead + 1`, when `extraDayFrom` is set and London's `HH:mm` at `now` is at or after it.
3. `CheckCourtAvailability` SHALL ask the provider for exactly `datesToCheck(court, clock.now())`, using one clock read
   per check.
4. WHILE London time is before `extraDayFrom`, THE worker SHALL send no request for `today + 6` to Better.
5. WHEN London time is at or after `extraDayFrom`, THE worker SHALL request 7 dates.
6. THE Better client's 422 rule (an Unreleased_Date is zero slots) SHALL be unchanged.
7. THE worker SHALL NOT close or write any stored slot for a date it didn't request.
8. FOR every instant and court, every date other than today requested at 22:00 to 23:59 London SHALL also be requested
   at the next 00:00 London. Today's date is dropped after midnight, and that is correct (design D3).
9. THE daytime request count SHALL fall from 70 to 60 per run (10 courts × 6 dates), shown by a test and by task 12's
   worker logs.
### Requirement 8: The schedules
#### Acceptance Criteria
1. UNDER H2, THE `Every15Minutes` and `ReleaseWindow` schedules SHALL be unchanged.
2. THE Agent SHALL record in tasks.md how many minutes after 22:00 `today + 6` first had `BOOK` entries (R6.4), so a later
   spec can judge `ReleaseWindow`.
3. UNDER H1, THE Agent SHALL NOT proceed until the User has chosen between design D1's changes and leaving the
   schedules alone.
### Requirement 9: The copy and docs are true
**User Story:** As a visitor and as the owner, I want the site and the docs to say what the system does.
#### Acceptance Criteria
1. THE Landing_FAQ entry "When do new slots appear?" SHALL say that a new day opens at 10pm and slots come free on
   cancellations, SHALL name the 15-minute checks from 7am to midnight and the extra checks after 10pm, and SHALL NOT say
   "next day's slots".
2. THE Landing_FAQ SHALL hold the new entry "How far ahead does CourtPing look?", with the answer exactly
   `CourtPing looks up to 5 days ahead.` (user decision, 2027-01-02, replacing the longer text in design "Landing FAQ
   text", which also named the 6th day and the members' extra days).
3. EACH changed FAQ entry SHALL keep a `source` that names a file holding the fact, and a `checked` date that is the date
   of task 1's Captures.
4. THE words "next day's slots", "the following day" (about the 22:00 release), "up to 6 days ahead", "6 days" (as the
   window) and "10 courts × 7 dates" SHALL appear in no document or source comment without the H2 wording, in SPEC.md,
   ARCHITECTURE.md, README.md and every file under `docs/architecture/`.
5. SPEC.md FR1 and FR3, and ARCHITECTURE.md's booking-window lines, SHALL state the guest window and the saved email.
6. THE comment above `Court.daysAhead` and the comment in `BetterApiClient.fetchTimes` about the 422 SHALL describe the
   window as this spec defines it.
7. THE `docs/reference/` files and the historical text of earlier specs (including S14's "Emails on later saves" out of
   scope) SHALL keep their text, with an amendment note where S19 reverses a decision.
### Requirement 10: Cost and load
#### Acceptance Criteria
1. Part A SHALL add no more than one SES email per qualifying save and no other billed resource.
2. Part B SHALL not raise the number of requests to Better in any run.
3. THE Agent SHALL state in tasks.md that no change raises monthly cost beyond £5, with the arithmetic.
### Requirement 11: Verification and deploy
#### Acceptance Criteria
1. THE Verify_Command SHALL pass before the dev deploy, and a `cdk diff` of `TennisDev-App` SHALL show only Lambda code
   changes (new `S3Key`s).
2. THE Agent SHALL NOT deploy `TennisProd-*`, and SHALL NOT deploy without building first.
3. THE dev evidence SHALL show: a save with changed choices delivers one Saved_Email; an unchanged save, a pause and
   an INSERT deliver none (the INSERT delivers the welcome); NotificationHistory holds one item per saved email that listed slots and none for the no-courts form; the
   worker logs show 6 dates before 22:00 and 7 from 22:00.
4. THE Agent SHALL add an S19 entry to SPEC_IMPLEMENTATION_PLAN.md §3 and §4.
