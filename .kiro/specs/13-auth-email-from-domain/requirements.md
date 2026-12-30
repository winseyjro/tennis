# Requirements Document

## Introduction

S13 (`13-auth-email-from-domain`) moves the user pool's emails onto each stage's own SES domain identity and takes
the account's SES out of the sandbox in eu-west-2. Before production access is requested, the Notifier gains the
controls S06 and S11 required: permanent SES rejections are recorded instead of retried, each user gets at most 20
alert emails in 24 hours, and dev only emails an allow-list. Alert emails say CourtPing instead of "Tennis Court
Notifier" and gain a link to change or pause alerts, and the account gets S08's $6 budget alert.

The scope comes from [design.md](./design.md) (draft 2, gate 1 answered on 2026-12-30). R7 and R8 depend on your
answers to design Q8 and Q7, and are written with the recommended answers. R5 follows your answer to Q9: (b), a cap
of 20 (2026-12-30). Criterion IDs are written
`R<n>.<m>`. S13 adds no access pattern. The Notifier becomes a second reader of AP-11, and writes AP-08 items with
`deliveryStatus` `failed` for the first time.

## Glossary

- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec` and never deploys
  `TennisProd-*`.
- **Stage_Config**: a `StageConfig` entry in `infrastructure/lib/config.ts`.
- **User_Pool**: the `UserAuth/UserPool` resource in a Stateful stack.
- **Sending_Identity**: the `SendingDomain/Identity` SES domain identity named by the stage's `sesIdentity`.
- **Auth_Sender**: the Stage_Config's `authSenderAddress`.
- **Notifier**: the `engine/notifier` Lambda, its handler and the `NotifyUser` use case.
- **Ses_Sender**: `SesEmailSender` in `backend/src/adapters/ses/`.
- **Permanent_Rejection**: a SendEmail error whose `name` is `MessageRejected`.
- **Allow_List**: the Stage_Config's `allowedRecipients`.
- **Recent_Window**: the 24 hours (86,400,000 ms) before `clock.now()`.
- **Daily_Cap**: `DAILY_EMAIL_CAP`, 20.
- **Site_Url**: `https://` followed by the Stage_Config's `siteDomain`.
- **Account_Stack**: the `TennisAccount` stack (`AccountStack`).
- **Production_Access**: the account's SES `ProductionAccessEnabled` in eu-west-2.
- **Verify_Command**: `npm run verify`.

## Requirements

### Requirement 1: The user pool sends from the stage's domain

**User Story:** As a user, I want my sign-up and password codes to come from CourtPing's own domain, so I can trust
them and find them.

#### Acceptance Criteria

1. WHERE the Auth_Sender isn't null, THE User_Pool SHALL have `EmailConfiguration` with `EmailSendingAccount`
   `DEVELOPER`, `From` `CourtPing <` + Auth_Sender + `>`, and `SourceArn`
   `arn:aws:ses:eu-west-2:711801599713:identity/` + the stage's `sesIdentity`.
2. WHERE the Auth_Sender isn't null, THE User_Pool's `EmailConfiguration` SHALL have no `ReplyToEmailAddress` and no
   `ConfigurationSet`.
3. WHERE the Auth_Sender is null, THE User_Pool SHALL have `EmailConfiguration` exactly
   `{ EmailSendingAccount: "COGNITO_DEFAULT" }`.
4. IF the Auth_Sender's domain differs from the stage's `sesIdentity`, THEN synthesis SHALL fail.
5. THE User_Pool resource SHALL depend on the Sending_Identity resource in the same Stateful stack.
6. THE User_Pool and SPA client logical IDs SHALL be unchanged in both Stateful stacks, and every setting S07 marks
   "fixed at creation" SHALL be unchanged.
7. THE User_Pool SHALL keep `mfaSecondFactor` `{ otp: true, sms: false, email: false }` and no Lambda triggers.

### Requirement 2: Verification email text

**User Story:** As a user, I want the code email to say what it is and who it's from.

#### Acceptance Criteria

1. THE User_Pool SHALL send verification messages in the `CONFIRM_WITH_CODE` style.
2. THE User_Pool's verification email subject SHALL be `Your CourtPing verification code`.
3. THE User_Pool's verification email body SHALL be `Your CourtPing verification code is {####}. Enter it in
   CourtPing to continue. If you didn't ask for this code, you can ignore this email.`
4. THE verification body SHALL state no expiry time.

### Requirement 3: Stage configuration

#### Acceptance Criteria

1. THE prod Stage_Config SHALL have `authSenderAddress` `no-reply@mail.courtping.net` and `allowedRecipients` null.
2. THE dev Stage_Config SHALL have `authSenderAddress` `no-reply@mail.dev.courtping.net` and `allowedRecipients`
   `["winseyjro@googlemail.com"]`.
3. WHERE a Stage_Config's `authSenderAddress` isn't null, THE address SHALL end in `@` + that stage's `sesIdentity`
   and SHALL differ from its `senderAddress`.
4. WHERE a Stage_Config's `allowedRecipients` isn't null, THE list SHALL be non-empty, with each entry a lower-case
   email address and no repeats.
5. THE prod Stage_Config's `allowedRecipients` SHALL be null.
6. THE config module SHALL export `BUDGET_ALERT_EMAIL` `winseyjro@googlemail.com`; `bin/app.ts` SHALL pass it to
   `buildApp`, which SHALL pass it to the Account_Stack through props, so `config.ts` keeps `bin/app.ts` as its only
   reader.

### Requirement 4: Permanent SES rejections are recorded, not retried

**User Story:** As the operator, I want an address SES refuses to stop being retried, so one bad address doesn't
fill the DLQ or cost five attempts.

#### Acceptance Criteria

1. WHEN SendEmail fails with a Permanent_Rejection, THE Ses_Sender SHALL throw `PermanentEmailRejection` whose message
   is the redacted `<name>: <message>` (S06 D18) and which has no `cause`.
2. WHEN SendEmail fails with any other error, THE Ses_Sender SHALL throw `EmailSendError`, as before S13.
3. WHEN the send throws `PermanentEmailRejection`, THE Notifier SHALL record a notification with `deliveryStatus`
   `failed`, no message ID, `sentAt` `clock.now()` and the matched slot IDs, and SHALL return outcome `failed` with
   reason `rejected`, the slot count, the error message and whether the record was stored.
4. WHEN the Notifier returns outcome `failed`, THE handler SHALL log `warn` `notification rejected` with `userId`,
   `slotCount` and `error`, and SHALL NOT report the SQS record as a batch item failure.
5. WHEN the send throws any error other than `PermanentEmailRejection`, THE Notifier SHALL record nothing and rethrow,
   so SQS retries the record, as before S13.
6. WHEN the latest notification is `failed` and covers the same slot set, THE Notifier SHALL skip with
   `already-notified` and SHALL NOT send.
7. IF recording the `failed` notification throws, THEN THE Notifier SHALL rethrow, so SQS retries the record.

### Requirement 5: Daily cap per user

**User Story:** As the operator, I want each account limited to 20 alert emails a day, so an abusive or noisy account
can't run up sending.

#### Acceptance Criteria

1. WHEN the Notifier would send and the user's 20 newest notifications (AP-11, limit 20) are all `sent` with `sentAt`
   inside the Recent_Window, THE Notifier SHALL skip with `daily-cap`, record nothing and send nothing.
2. WHEN fewer than 20 of those notifications are `sent` inside the Recent_Window, THE Notifier SHALL NOT skip for
   the cap.
3. THE Notifier SHALL read AP-11 only after the AP-07 dedupe check passes, so skipped users cost no extra read.
4. THE Notifier SHALL use no IAM action on NotificationHistory beyond `dynamodb:Query` and `dynamodb:PutItem`.

### Requirement 6: Dev recipient guard

**User Story:** As the operator, I want dev alerts to reach only the addresses I list, even after production access.

#### Acceptance Criteria

1. WHERE the Allow_List isn't null, THE Notifier SHALL have `ALLOWED_RECIPIENTS` set to the list joined with `,`.
2. WHERE the Allow_List is null, THE Notifier SHALL have no `ALLOWED_RECIPIENTS` variable.
3. IF `ALLOWED_RECIPIENTS` is set and empty or holds an entry that isn't an email address, THEN THE Notifier SHALL
   fail at cold start naming the variable and not its value.
4. WHILE `ALLOWED_RECIPIENTS` is set, WHEN the preferences' email in lower case isn't in it, THE Notifier SHALL skip
   with `recipient-not-allowed`, after the AP-05 read and before any slot read.
5. WHILE `ALLOWED_RECIPIENTS` is unset, THE Notifier SHALL apply no recipient guard.
6. THE guard SHALL NOT apply to the User_Pool's emails.

### Requirement 7: Alert emails say CourtPing and link to the alerts page

**User Story:** As a user, I want alerts to come from CourtPing and tell me how to change or pause them (SPEC.md
Story 4).

#### Acceptance Criteria

1. THE Notifier SHALL have `SITE_URL` set to the stage's Site_Url, and SHALL fail at cold start if it isn't an
   `https` URL without a trailing slash.
2. THE alert email's text body SHALL have, between the "Book quickly before they're gone!" line and the sign-off, the
   line `Change or pause these alerts: ` + Site_Url + `/alerts`, with a blank line before and after it.
3. THE alert email's HTML footer SHALL have, between the "Book quickly" paragraph and the sign-off paragraph, a
   paragraph linking to Site_Url + `/alerts` with the text `Change or pause these alerts`, with the URL HTML-escaped.
4. THE alert email's text body SHALL end with the line `The CourtPing team`, and its HTML footer SHALL end with a
   paragraph `The CourtPing team`, replacing "Best regards," and "Tennis Court Notifier" in both.
5. THE alert email's subject and bodies SHALL NOT contain `Tennis Court Notifier`.
6. THE Ses_Sender SHALL send with `FromEmailAddress` `"CourtPing" <` + `SENDER_ADDRESS` + `>`, and `SENDER_ADDRESS`
   SHALL stay the bare `senderAddress`.
7. THE alert email's subject, heading, greeting, summary, slot list and "Book quickly before they're gone!" line
   SHALL be unchanged.

### Requirement 8: Budget alert (Q7)

**User Story:** As the owner, I want an email before the account's monthly spend passes about £5.

#### Acceptance Criteria

1. THE Account_Stack SHALL hold exactly one `AWS::Budgets::Budget`: `BudgetType` `COST`, `TimeUnit` `MONTHLY`,
   `BudgetLimit` 6 `USD`, with no cost filters.
2. THE budget SHALL have three notifications, `ACTUAL` `GREATER_THAN` 50 and 80 `PERCENTAGE` and `FORECASTED`
   `GREATER_THAN` 100 `PERCENTAGE`, each with one `EMAIL` subscriber, `BUDGET_ALERT_EMAIL`.
3. THE Account_Stack SHALL hold no budget action and no other resource type.
4. THE User SHALL deploy `TennisAccount`; THE Agent SHALL NOT deploy it.

### Requirement 9: SES production access

**User Story:** As the owner, I want SES out of the sandbox, so anyone who signs up gets their code and their alerts.

#### Acceptance Criteria

1. THE User SHALL request Production_Access only after R4–R7 are deployed to dev and the R10 evidence is recorded.
2. BEFORE the request, THE account-level suppression list in eu-west-2 SHALL suppress `BOUNCE` and `COMPLAINT`.
3. THE request SHALL use mail type `TRANSACTIONAL`, website `https://dev.courtping.net`, and the use-case text in
   design.md, edited by the User where it isn't true.
4. WHEN AWS replies, THE tasks.md SHALL record the date, the outcome and the new sending quota and rate.
5. WHEN Production_Access is enabled, THE dev Stage_Config's `sandboxRecipients` SHALL be `[]`, and THE dev Notifier's
   send grant SHALL name only the Sending_Identity and the configuration set.
6. IF Production_Access is finally refused, THEN THE dev Stage_Config's `authSenderAddress` SHALL be set to null until
   it is granted, and the refusal SHALL be recorded as a hand-off to S11.

### Requirement 10: Dev deploy and evidence (gate 5)

#### Acceptance Criteria

1. BEFORE any deploy, THE Verify_Command and `cdk synth --strict` SHALL pass.
2. THE `cdk diff` for `TennisDev-Stateful` SHALL show the User_Pool modified and not replaced, with changes only to
   its email configuration, verification messages and dependencies; THE `cdk diff` for `TennisDev-App` SHALL change
   only the Notifier's environment, the code of the functions that bundle `backend/src/config/env.ts`, and, after
   R9.5, the Notifier's policy. (Reworded in task 15, with your agreement: `env.ts` is bundled into every function
   that calls `loadEnv`, so eight functions' code changed, as task 8 found.)
3. AFTER the deploy, `describe-user-pool` SHALL show the R1.1 `EmailConfiguration`, and the
   `AWSServiceRoleForAmazonCognitoIdpEmailService` role SHALL exist.
4. AFTER the deploy, a dev sign-up and a forgot-password for the verified address SHALL each deliver an email whose
   From is `CourtPing <no-reply@mail.dev.courtping.net>`, with R2's subject, and whose `Authentication-Results` shows
   DKIM, SPF and DMARC passing.
5. AFTER the deploy, an alert to the verified address SHALL show `CourtPing` as the sender name, end with the R7.4
   sign-off and carry the R7 link.
6. AFTER the deploy, a dev user whose verified address isn't on the Allow_List SHALL produce a
   `recipient-not-allowed` log line and no SES send.
7. AFTER Production_Access, a dev sign-up with an address that isn't SES-verified SHALL receive its code.

### Requirement 11: Unchanged behaviour

#### Acceptance Criteria

1. THE Notifier SHALL CONTINUE TO send, for a user who is allowed and under the Daily_Cap, the same email as before
   S13 apart from the R7 footer, sign-off and display name.
2. THE Notifier SHALL CONTINUE TO send from `senderAddress` with the configuration set, under the existing
   `ses:FromAddress` condition.
3. THE `SendingDomain`, `EmailSending` configuration set, NotificationHistory table and every other table SHALL keep
   their logical IDs and properties.
4. THE Repository SHALL have no change under `frontend/` or `legacy/`, and nothing SHALL be deployed to
   `TennisProd-*` or `TennisNotifierStack`.
5. THE cdk-nag checks SHALL pass with no new acknowledgement.

### Requirement 12: Docs and close-out

#### Acceptance Criteria

1. THE INFRASTRUCTURE.md SHALL describe as built: the pool's email (§6.2); the Notifier's guard, cap, rejection rule,
   environment and footer (§6.4); Cognito as a second sender, the suppression list and Production_Access (§6.5); the
   budget (§6.8); and the revised email cost flag (§11).
2. THE DATA_MODEL.md SHALL list the Notifier as a reader of AP-11 and say when it writes `failed` items.
3. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S13 done with its scope changes, remove production access, the dev
   guard, the cap and the rejection rule from S11, and remove the budget from S08.
4. THE S06 requirements SHALL note that S13 amends R10.14, and THE S07 requirements that S13 amends R1.13.
5. THE SPEC.md SHALL note under FR3 that account emails come from `no-reply@mail.courtping.net` and alerts are capped
   at 20 per user per day.
6. THE Verify_Command summary SHALL be pasted into the last task.
