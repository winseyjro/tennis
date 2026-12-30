# Design Document: 13-auth-email-from-domain

> **Status:** draft 2, gate 1 answered (2026-12-30); see [Gate 1 answers](#gate-1-answers). Choosing Q1 (c) brought
> in the S11 work that has to land before SES production access, and that raised three new questions (Q7–Q9).
> `requirements.md` and `tasks.md` are written with the proposed answers to Q7–Q9. Draft 3 (2026-12-30, your
> request): alert emails say CourtPing instead of "Tennis Court Notifier" (D18, D19). Q9 answered (2026-12-30): (b),
> a cap of 20 a day (D13). Built, deployed to dev and closed out on 2026-12-30 (tasks.md task 15).

## Overview

Today every Cognito email (the sign-up code, the code for a changed email address and the forgot-password code) comes
from `no-reply@verificationemail.com`, because `UserAuth` sets `UserPoolEmail.withCognito()` (S07 R1.13,
INFRASTRUCTURE.md §6.2). That sender is limited to 50 emails a day for the account, and the From address isn't ours.
The account is also still in the SES sandbox in eu-west-2, so the Notifier can only email verified addresses.

After S13:

1. **Cognito sends through our SES identity.** Each stage's pool uses `UserPoolEmail.withSES(...)` with the stage's
   existing SES domain identity, which S06's `SendingDomain` created and verified with Easy DKIM, a MAIL FROM domain
   and DMARC. Emails come from `CourtPing <no-reply@mail.courtping.net>` in prod and
   `CourtPing <no-reply@mail.dev.courtping.net>` in dev, with CourtPing wording.
2. **The account has SES production access in eu-west-2.** You request it once the controls below are deployed to dev.
   After approval, anyone who signs up gets their code, and dev's `sandboxRecipients` is emptied.
3. **The Notifier has the controls S06 and S11 asked for before production access:**
   - a permanent SES rejection (`MessageRejected`) is recorded as a `failed` notification instead of being retried
     5 times into the DLQ;
   - each user gets at most 20 alert emails in any 24 hours;
   - dev only emails an allow-list of addresses (the S06 Q8 guard).
4. **Alert emails say CourtPing.** They come from `CourtPing <alerts@mail.courtping.net>` (dev:
   `CourtPing <alerts@mail.dev.courtping.net>`), are signed "The CourtPing team" instead of "Tennis Court Notifier"
   (D18, D19), and link to the alerts page so users can change or pause them (Q8).
5. **The account has the $6 monthly budget alert**, moved forward from S08 (Q7).

The user pool is updated in place. No account, `sub` or logical ID changes.

## Gate 1 answers

| Q | Question | Your answer | What the design does |
|---|---|---|---|
| Q1 | Sending mode, given the SES sandbox | (c) "Let's move SES into production with this change" | `DEVELOPER` in both stages (D1), and S13 requests production access (D11). The S11 work that has to come first moves into S13: the dev recipient guard (D14), the daily cap (D13) and the permanent-rejection rule (D12). |
| Q2 | From address | Confirmed | `no-reply@<sesIdentity>`, display name `CourtPing`, no reply-to (D2, D4). |
| Q3 | Bounce reporting for Cognito mail | No | No configuration set on the pool's emails (D5). |
| Q4 | `null` switch back to the Cognito sender | Fine | `authSenderAddress: string \| null` (D8). |
| Q5 | Email text | "Some basic clear copy" | The copy in D6. |
| Q6 | Branch | "Don't need to branch yet, just spec it out" | Spec documents only, on the current branch, uncommitted. No task creates a branch. |

## Scope

- **Cognito email.** `UserAuth` sends with `UserPoolEmail.withSES({ fromEmail, fromName, sesVerifiedDomain })` and
  has CourtPing verification text. `StageConfig.authSenderAddress`. The pool depends on `SendingDomain`.
- **Permanent rejections.** `SesEmailSender` turns `MessageRejected` into a new `PermanentEmailRejection`;
  `NotifyUser` records a `failed` notification and returns a new `failed` outcome; the handler logs it and doesn't
  retry.
- **Daily cap.** `NotifyUser` skips with reason `daily-cap` when the user already has 20 `sent` notifications in the
  last 24 hours.
- **Dev recipient guard.** `StageConfig.allowedRecipients`, the Notifier's `ALLOWED_RECIPIENTS` variable, and a
  `recipient-not-allowed` skip.
- **Alert email copy.** The sign-off in both bodies says CourtPing (D18), and the Notifier sends with the display
  name `CourtPing` (D19).
- **Alerts link (Q8).** The Notifier's `SITE_URL` variable and one footer line in `EmailComposer`.
- **Budget (Q7).** `CostGuardrails` in `AccountStack`: the INFRASTRUCTURE.md §6.8 `CfnBudget`.
- **SES account (USER-RUN).** Account-level suppression for bounces and complaints, the production access request,
  and, after approval, an empty dev `sandboxRecipients`.
- **Dev deploys** of `TennisDev-Stateful` and `TennisDev-App`, and your deploy of `TennisAccount`.
- **Docs:** INFRASTRUCTURE.md §6.2, §6.4, §6.5, §6.8, §7, §11; DATA_MODEL.md (AP-11's new reader, `failed`
  notifications); SPEC_IMPLEMENTATION_PLAN.md (S13, and what moves out of S08 and S11); S06 R10.14 and S07 R1.13
  marked as amended by S13.

## Out of scope

- **Bounce and complaint reporting for Cognito mail** (Q3).
- **HTML email templates, a custom message Lambda trigger, or link-style verification.** S07 R1.16 forbids triggers.
- **Email MFA or email OTP sign-in.** `mfaSecondFactor` stays `{ otp: true, sms: false, email: false }`.
- **Frontend changes.** `ConfirmScreen.tsx` names no sender, so it stays correct. The alerts link points at the
  existing `/alerts` route. S13 edits nothing under `frontend/`, where your S10 work is in progress.
- **A one-click unsubscribe (`List-Unsubscribe`) header.** Gmail and Yahoo require it from senders of 5,000 or more
  emails a day; this app sends tens.
- **The prod deploy, prod's `opsEmail`, and DMARC tightening** (`p=reject`, apex SPF). These stay in S11.
- **S08's alarms**, including an alarm on SES reputation. Only the budget moves forward (Q7).
- **Handling bounce events automatically** (for example, pausing a user who bounces). Bounces still email the ops
  topic, as in S06.
- **Inbound mail** on `courtping.net`.

## Must not change

- **The user pool and SPA client.** Their logical IDs (locked by `UserAuth.test.ts` and `app.test.ts`, S07 R1.17)
  and every "fixed at creation" setting. `cdk diff` must show the pool as modified (`[~]`), never replaced.
- **`SendingDomain`**: the identity, its DKIM tokens, MAIL FROM and DMARC records, and their logical IDs (S06 D36).
- **`EmailSending`**: `senderAddress` (`alerts@...`), the configuration set and its event destination. The `grantSend`
  statement changes only when dev's sandbox recipient ARN is removed after approval (R9.5).
- **Matching and dedupe.** For a user who is allowed and under the cap, the Notifier sends the same emails as today.
  The only content changes are the sign-off (D18), the footer link (D15) and the From display name (D19). AP-07's
  "same set as the latest notification" rule is unchanged.
- **NotificationHistory**: table, keys and item shape. A `failed` item has no `sesMessageId`, which DATA_MODEL.md §3.4
  already allows.
- **Everything under `frontend/` and `legacy/`**, and the legacy stack `TennisNotifierStack`.
- **Prod stacks.** Nothing is deployed to `TennisProd-*`.

## References

- INFRASTRUCTURE.md §6.2 (UserAuth), §6.4 (NotificationEngine), §6.5 (SES identity, sandbox, production access),
  §6.8 (CostGuardrails), §7 (IAM), §11 (cost and the "£5 flag: open sign-up and email").
- DATA_MODEL.md AP-07, AP-08, AP-11; §3.4 NotificationHistory.
- S06 design D8 (Q8 dev guard), D18 (redacted send errors), D41 (`sandboxRecipients`); S06 R6.8, R10.14.
- S07 design Out of scope ("Cognito email through SES") and Risks; S07 R1.13, R1.16, R1.17.
- SPEC.md Story 4 (pause notifications) and FR3 (From address must be SES-verified).
- AWS: [Email settings for Amazon Cognito user pools](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html),
  [EmailConfigurationType](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_EmailConfigurationType.html),
  [Request production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html).

## Confirmed facts

Checked on 2026-12-30 against the AWS docs above, `aws-cdk-lib` 2.279.0 in `node_modules`, and the code.

| Fact | Source |
|---|---|
| A pool in Europe (London) can send with an SES identity in eu-west-2, so there's no cross-region setup. | Cognito email settings, Regions table |
| With `DEVELOPER`, Cognito creates the service-linked role `AWSServiceRoleForAmazonCognitoIdpEmailService` (trusted by `email.cognito-idp.amazonaws.com`, allows `ses:SendEmail` and `ses:SendRawEmail`) on the first update, using the caller's credentials (here the CloudFormation execution role), which need `iam:CreateServiceLinkedRole`. No SES identity policy is needed. `AWSServiceRoleForAmazonCognitoIdp` is a different role, for Pinpoint and app client secrets. | Cognito email settings, Step 3; [Using service-linked roles for Amazon Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/using-service-linked-roles.html) |
| With `DEVELOPER`, the account's SES sandbox applies to Cognito's emails. | Cognito email settings, Step 2 |
| A From address in a verified domain can be set only through the API (CloudFormation counts), not the console. | EmailConfigurationType `SourceArn` |
| `withSES` builds `SourceArn` as `arn:aws:ses:<stack region>:<account>:identity/<sesVerifiedDomain ?? fromEmail>`, formats `fromName` as `Name <address>`, and throws at synthesis if `fromEmail`'s domain differs from `sesVerifiedDomain`. | `aws-cognito/lib/user-pool-email.js` |
| Sign-up and forgot-password codes share the verification template and expire at different times (24 hours, 1 hour). | Cognito message table |
| put-preferences refuses a caller whose `email_verified` isn't true, so every Notifier recipient's address has been verified by Cognito. | `createPutPreferencesHandler.ts` |
| The Notifier already has `dynamodb:Query` and `dynamodb:PutItem` on NotificationHistory, so AP-11 needs no new grant. | `NotificationEngine.ts` |
| `Notification` allows `deliveryStatus` `failed` with `messageId` undefined. | `Notification.ts`, DATA_MODEL.md §3.4 |
| Every send failure, `MessageRejected` included, currently becomes `EmailSendError` and is retried into `UserNotificationDlq`. | `SesEmailSender.ts`, INFRASTRUCTURE.md §6.4 |
| The alert email's footer has no link: "Book quickly before they're gone! / Best regards, Tennis Court Notifier". "Tennis Court Notifier" appears only in that sign-off, once in each body; the subject and HTML heading ("🎾 N tennis courts available!") don't name the app. The Notifier sends from the bare address, so inboxes show "alerts". | `EmailComposer.ts`, `SesEmailSender.ts`, `backend/test/fixtures/emails/` |
| SES has separate condition keys for the From address (`ses:FromAddress`) and its display name (`ses:FromDisplayName`), so a display name shouldn't affect the grant's `ses:FromAddress` condition. Confirmed on 2026-12-30 by task 14.3's dev alert, which SES sent with the `"CourtPing"` display name under the `ses:FromAddress` condition (task 10 skipped this check). | [SES IAM condition keys](https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html) |
| The SPA has an `/alerts` route. | `frontend/src/app/routes.tsx` |
| `AccountStack` (`TennisAccount`, prod env) exists and is empty; S08 planned the budget there, deployed by you. | `app.ts`, INFRASTRUCTURE.md §6.8 |
| Only `dev.courtping.net` is live. `courtping.net` serves nothing until S11. | INFRASTRUCTURE.md §6.6 |

**Confirmed during the run** (originally "Not yet confirmed", task 1 pre-checks, USER-RUN):

- The account's SES state (task 1): sandbox, 200 a day at 1 a second, `EnforcementStatus` `HEALTHY`, suppression on
  for `BOUNCE` and `COMPLAINT`, no earlier production access request. Production access was then granted on
  2026-12-30 (task 13: case 179865530000469, 50,000 a day at 14 a second).
- `AWSServiceRoleForAmazonCognitoIdpEmailService` didn't exist before S13; task 9's Stateful deploy created it
  (`CreateDate` 2026-12-30T18:10:20Z, task 10). The CDK execution role in eu-west-2 has `AdministratorAccess` (task 1).
- `AWS::Budgets::Budget` deploys from eu-west-2 (task 1, from the eu-west-2 CloudFormation resource specification),
  and task 11 deployed it there.

**Still not confirmed** (handed to S11):

- Whether Cognito refuses a `DEVELOPER` configuration whose identity isn't verified yet. It matters only for prod's
  first deploy in S11, which can use `authSenderAddress: null` first (D8).

## Architecture

```mermaid
flowchart LR
    U["User (SPA)"] -->|"SignUp / ForgotPassword /<br/>UpdateUserAttributes"| P["UserAuth/UserPool<br/>EmailSendingAccount DEVELOPER"]
    P -->|"service-linked role<br/>ses:SendEmail"| I["SendingDomain/Identity<br/>mail.courtping.net or<br/>mail.dev.courtping.net"]
    Q["UserNotificationQueue"] --> N["Notifier<br/>guard → match → dedupe → cap"]
    N -->|"ses:SendEmail, From alerts@...<br/>configuration set"| I
    N -->|"sent / failed (AP-08)"| H[("NotificationHistory")]
    I --> M["User's mailbox"]
```

Both senders share the identity's reputation and the account's SES quota. The Notifier keeps its own address and
configuration set; Cognito's mail has none (D5).

### Notifier order after S13

1. AP-05: read preferences. Skip `no-preferences` or `inactive` as today.
2. **Guard (dev only):** if `ALLOWED_RECIPIENTS` is set and doesn't contain the preferences' email (compared in lower
   case), skip `recipient-not-allowed`. This comes before the slot reads, so a blocked user costs one read.
3. AP-06: read slots and match. Skip `no-matching-slots` as today.
4. AP-07: skip `already-notified` when the latest notification covers the same set. A `failed` notification counts,
   so a rejected address isn't tried again until its set changes (D12).
5. **Cap:** AP-11 `listFor(userId, { limit: DAILY_EMAIL_CAP })` (20). If all 20 are `sent` and within 24 hours of now,
   skip `daily-cap`.
   This read happens only for a user who would otherwise be sent an email.
6. Send. On `PermanentEmailRejection`, record a `failed` notification (AP-08) and return `failed`. Any other send
   error is thrown and retried as today.
7. On success, record `sent` (AP-08) as today.

## Components and Interfaces

### `StageConfig` (`config.ts`)

```ts
/**
 * From address of the user pool's emails (sign-up, email change, forgot password). Must be in the sesIdentity domain.
 * null sends with the Cognito default sender instead, as before S13 (D8).
 */
readonly authSenderAddress: string | null;
/**
 * The only addresses the Notifier may email, in lower case; null means anyone (S06 Q8, S13 D14). Dev keeps it after
 * SES production access, so a stranger's dev account never gets alerts.
 */
readonly allowedRecipients: readonly string[] | null;
```

| Stage | `authSenderAddress` | `allowedRecipients` | `sandboxRecipients` |
|---|---|---|---|
| prod | `no-reply@mail.courtping.net` | `null` | `[]` |
| dev | `no-reply@mail.dev.courtping.net` | `["winseyjro@googlemail.com"]` | `["winseyjro@googlemail.com"]`, then `[]` after approval (R9.5) |

A new exported constant for the account stack (Q7): `BUDGET_ALERT_EMAIL = "winseyjro@googlemail.com"`. `bin/app.ts`,
the only reader of `config.ts`, passes it as a third argument to `buildApp(app, stages, { budgetAlertEmail })`,
which passes it to `AccountStack` as a prop.

### `UserAuth` (`UserAuth.ts`)

```ts
email:
  authSenderAddress === null
    ? UserPoolEmail.withCognito()
    : UserPoolEmail.withSES({
        fromEmail: authSenderAddress,
        fromName: "CourtPing",
        // The identity is the stage's mail subdomain, not the address, so SourceArn names the domain (D3).
        sesVerifiedDomain: sesIdentity,
      }),
userVerification: {
  emailStyle: VerificationEmailStyle.CODE,
  emailSubject: VERIFICATION_SUBJECT,
  emailBody: VERIFICATION_BODY,
},
```

Synthesised `EmailConfiguration` for dev:

```json
{
  "EmailSendingAccount": "DEVELOPER",
  "From": "CourtPing <no-reply@mail.dev.courtping.net>",
  "SourceArn": "arn:aws:ses:eu-west-2:711801599713:identity/mail.dev.courtping.net"
}
```

`StatefulStack` adds `userAuth.userPool.node.addDependency(sendingDomain)` (D7). Only the pool gets it; the SPA
client already depends on the pool.

### `EmailSender` port and `SesEmailSender`

```ts
// application/ports/EmailSender.ts
/** SES refused this email for good: retrying the same email won't succeed (S13 D12). */
export class PermanentEmailRejection extends Error {
  override readonly name: string = "PermanentEmailRejection";
}
```

`SesEmailSender.send` throws `PermanentEmailRejection(describeSesError(error))` when the SDK error's `name` is
`MessageRejected`, and `EmailSendError` for anything else, as today. Neither has a `cause` (S06 D18). The class lives
in the port so `NotifyUser` can catch it without importing an adapter.

### `NotifyUser`

```ts
export type SkipReason =
  | "no-preferences" | "inactive" | "no-matching-slots" | "already-notified"
  | "recipient-not-allowed" | "daily-cap";

export type NotifyUserResult =
  | { userId; outcome: "sent"; slotCount; messageId; recorded }
  | { userId; outcome: "skipped"; reason: SkipReason; slotCount }
  | { userId; outcome: "failed"; reason: "rejected"; slotCount; error: string; recorded };

export interface NotifyUserLimits {
  /** Lower-case addresses, or null for no guard (D14). */
  readonly allowedRecipients: ReadonlySet<string> | null;
}

/** At most this many alert emails per user in any DAILY_CAP_WINDOW_MS (S13 D13). */
export const DAILY_EMAIL_CAP: number = 20;
export const DAILY_CAP_WINDOW_MS: number = 24 * 60 * 60 * 1000;
```

`NotifyUser` takes `limits` as a seventh constructor argument. `error` is the rejection's redacted message.

### Notifier handler

A `failed` result logs `warn` `"notification rejected"` with `userId`, `slotCount` and `error`, and the record
succeeds. If `recorded` is false it also logs the existing `"notification not recorded"` warning. The new skip
reasons log as `"notification skipped"`, as the others do.

### Notifier environment (`env.ts`, `NotificationEngine.ts`)

| Variable | Value | Parsed as |
|---|---|---|
| `ALLOWED_RECIPIENTS` | `allowedRecipients.join(",")`, set only when the list isn't null | optional; comma-separated, each a `z.email()`, at least one; lower-cased into a `Set` |
| `SITE_URL` (Q8) | `https://<siteDomain>` | `z.url()` with `https` protocol and no trailing slash |

`NotificationEngine` gets two props, `allowedRecipients` and `siteUrl`, from `AppStack`'s config, so the construct
doesn't import `config.ts`.

### `EmailComposer` (D18, Q8)

The constructor takes `siteUrl`. The footers become:

Text:

```
Book quickly before they're gone!

Change or pause these alerts: <siteUrl>/alerts

The CourtPing team
```

HTML:

```html
<div class="footer">
  <p><strong>Book quickly before they&#39;re gone!</strong></p>
  <p><a href="<siteUrl>/alerts">Change or pause these alerts</a></p>
  <p>The CourtPing team</p>
</div>
```

The URL is HTML-escaped. The subject, heading, greeting, summary and slot list don't change.

### `SesEmailSender` From display name (D19)

`SesEmailSenderConfig` gains `senderName`. `FromEmailAddress` becomes `"CourtPing" <alerts@...>`, with the name in
double quotes. `SENDER_ADDRESS` stays the bare address, because it's also the grant's `ses:FromAddress` value.
`composition/notifyUser.ts` passes `SENDER_NAME = "CourtPing"`, a constant beside `SEND_INTERVAL_MS`.

### `CostGuardrails` (`AccountStack`, Q7)

As INFRASTRUCTURE.md §6.8: one `CfnBudget`, `budgetType: "COST"`, `timeUnit: "MONTHLY"`,
`budgetLimit: { amount: 6, unit: "USD" }`, with three notifications (actual over 50%, actual over 80%, forecast over
100%, all `PERCENTAGE`), each with an `EMAIL` subscriber, `BUDGET_ALERT_EMAIL`. No budget actions. Construct ID
`CostGuardrails`, budget ID `Budget`. You deploy `TennisAccount`.

## Email text (D6)

Cognito verification email, used for sign-up, email change and forgot password:

- **Subject:** `Your CourtPing verification code`
- **Body:** `Your CourtPing verification code is {####}. Enter it in CourtPing to continue. If you didn't ask for this
  code, you can ignore this email.`

One paragraph, because Cognito sends the message as HTML and would collapse line breaks.

## SES production access request (D11)

You run this in task 12 after the dev deploy evidence is recorded. The website is `dev.courtping.net` because prod
isn't live until S11. Edit the text if anything in it isn't true when you send it.

```sh
aws-vault exec tennis -- aws sesv2 put-account-details --region eu-west-2 \
  --production-access-enabled --mail-type TRANSACTIONAL \
  --website-url https://dev.courtping.net --contact-language EN \
  --use-case-description "$(cat <<'EOF'
CourtPing is a small personal project that emails people when London public tennis courts they have chosen become
bookable. It is in testing at https://dev.courtping.net; the production site will be https://courtping.net.

All email is transactional and goes only to people who signed up on the site and verified their address with a code
(Amazon Cognito). There is no marketing email and no purchased or imported list.

Two kinds of email:
1. Account emails sent by Amazon Cognito: sign-up verification, email-change and password-reset codes, from
   no-reply@mail.courtping.net.
2. Court availability alerts from alerts@mail.courtping.net, sent only to users who saved alert preferences, at most
   20 per user in 24 hours. Every alert links to the page where the user can change or pause their alerts.

Expected volume: under 100 emails a day, for tens of users.

Bounces and complaints: alert emails use a configuration set that publishes bounce and complaint events to an SNS
topic that emails the operator. The account-level suppression list is on for bounces and complaints. An address
that SES rejects is recorded as failed and not retried. The sending domains use Easy DKIM (2048-bit), a custom MAIL
FROM domain and DMARC.
EOF
)"
```

AWS replies by email and in the Support Center case, usually within 24 hours and allows up to 96 hours. It may ask
for more detail; you answer in the case.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | **(Q1)** `EmailSendingAccount` `DEVELOPER` through `UserPoolEmail.withSES`, in both stages. | Removes the 50-a-day limit and uses only CDK L2 props. |
| D2 | **(Q2)** A separate `authSenderAddress`, `no-reply@<sesIdentity>`, display name `CourtPing`. | Users can tell account mail from alerts, and the Notifier's `ses:FromAddress` condition stays as it is. |
| D3 | `sesVerifiedDomain: config.sesIdentity`; no `sesRegion`. | The identity is the domain, so `SourceArn` must name it, and the stack region is eu-west-2. CDK's synth check catches a From address outside the domain. |
| D4 | **(Q2)** No reply-to address. | Nothing receives mail on `courtping.net`. |
| D5 | **(Q3)** No configuration set on the pool's emails. | You chose not to report them. The Notifier's set is in the App stack, so referencing it from the Stateful stack would create a cycle anyway. Bounces still reach the account suppression list (R9.2). |
| D6 | **(Q5)** The text in [Email text](#email-text-d6), with no expiry stated. | One template serves codes with different lifetimes. |
| D7 | The pool depends on `SendingDomain`. | Prod's first deploy creates both, and the identity must exist before the pool names it. |
| D8 | **(Q4)** `authSenderAddress` is nullable; `null` keeps `withCognito()`. | A one-line rollback, and a way through prod's first deploy if Cognito won't accept an unverified identity. |
| D9 | The pool is updated in place, with the same logical IDs. | `EmailConfiguration` and the verification template are updatable; task 9's `cdk diff` showed the pool `[~]`, and the deploy updated it in place. |
| D10 | Cognito's emails aren't covered by the dev guard. | Cognito sends them, not the Notifier. After approval, anyone can sign up on dev and get a code, as with the default sender today. Dev alerts still only reach the allow-list. |
| D11 | **(Q1)** You request production access (USER-RUN) only after the Notifier controls are deployed to dev, with the text in [SES production access request](#ses-production-access-request-d11). | The controls are what the request describes, and S06/S11 required them first. The agent never runs `aws-vault`. |
| D12 | `MessageRejected` is the only permanent rejection. It's recorded as `failed` (no `sesMessageId`), the SQS record succeeds, and AP-07 then stops a retry of the same set. | It's SES's per-message refusal. Account-wide errors (`AccountSuspendedException`, `SendingPausedException`, `MailFromDomainNotVerifiedException`, throttling, `AccessDeniedException`) can't be fixed by dropping one user's email, so they keep the retry and DLQ path, which S08's DLQ alarm will report. An address on the suppression list isn't refused: SES accepts the email and reports a bounce. |
| D13 | `DAILY_EMAIL_CAP` 20 in a rolling 24 hours (Q9 (b), 2026-12-30), counting only `sent`, read with AP-11 (`listFor`, limit `DAILY_EMAIL_CAP`) after the dedupe check. A capped user isn't recorded, so they're sent the next set once the window allows. | Bounds abuse per account. One Query, only for users about to be emailed. A `failed` item takes one of the page's 20 places, so while it is among the newest 20 the cap doesn't stop a send. The worst case is 2 × cap − 1 = 39 emails in 24 hours: 19 sent, a rejection, then 20 more. That errs on the side of sending, and rejections are rare. |
| D14 | The dev guard is in the Notifier code (`recipient-not-allowed` skip), driven by `allowedRecipients` in config. | The skip is logged clearly and never reaches SES, so it isn't confused with a rejection. An IAM `ses:Recipients` condition would also work, but a refused send would then look like an account-wide `AccessDeniedException` and go to the DLQ. |
| D15 | **(Q8)** A "Change or pause these alerts" footer link to `<siteUrl>/alerts`. | SPEC.md Story 4. It also lets the production access request say how users stop alerts. |
| D16 | **(Q7)** S08's $6 budget moves into S13; you deploy `TennisAccount`. | Production access removes the sandbox bound on email cost, and S08 isn't built yet. |
| D17 | Dev's `sandboxRecipients` is emptied after approval (amends S06 R10.14, which gave this to S11). | Out of the sandbox, SES no longer checks the recipient's identity, so the ARN isn't needed. |
| D18 | The alert sign-off is "The CourtPing team" in both bodies, replacing "Best regards, Tennis Court Notifier". Nothing else in the wording changes. | Your request: the app is CourtPing everywhere else (the site, the From names). Keeping the rest of the copy keeps the golden-file diff small. |
| D19 | Alert emails are sent as `"CourtPing" <senderAddress>`. `senderAddress` and the IAM condition are unchanged. | The inbox shows CourtPing for alerts as well as codes. The fallback was to drop the display name if SES refused it under the `ses:FromAddress` condition. Not needed: SES accepted the display name on task 14.3's dev alert (task 10 skipped the check). |

## Error Handling

| Failure | Where it shows | Effect | Response |
|---|---|---|---|
| `MessageRejected` from SES | `SesEmailSender` → `NotifyUser` | `failed` notification recorded, `warn` log, no retry | None needed. The next different slot set tries again. |
| Other SES error (throttling, paused, suspended, access denied) | `EmailSendError` | Retried, then `UserNotificationDlq`, as today | Ops investigation |
| Recording the `failed` notification throws | AP-08 | The SQS record fails and is retried, so the email is attempted again | As for any port error today |
| User over the cap | `NotifyUser` | `daily-cap` skip, nothing recorded | None |
| Dev user not on the allow-list | `NotifyUser` | `recipient-not-allowed` skip | Add the address to `allowedRecipients` if wanted |
| `ALLOWED_RECIPIENTS` or `SITE_URL` malformed | Notifier cold start | Every invocation fails, naming the variable | Config tests prevent it |
| SES identity not verified (fresh stage) | CloudFormation update of the pool, if Cognito checks | Stack update fails and rolls back | Deploy with `authSenderAddress: null`, then set it once verified (D8) |
| Service-linked role can't be created | CloudFormation update of the pool | Update fails and rolls back; the pool keeps `COGNITO_DEFAULT` | Task 1 pre-check |
| Production access denied or more detail requested | Support Center case | Account stays in the sandbox; dev sign-ups reach only verified addresses | You reply in the case. If it's finally refused, set dev's `authSenderAddress` to `null` until it's resolved (R9.6). |
| SES sending paused for the account | Cognito and Notifier sends fail | Users can't get codes; alerts go to the DLQ | Set `authSenderAddress: null` and redeploy the Stateful stack (D8) |

## Testing Strategy

Test first, as in every spec. Every new test names its S13 requirement.

- **Infrastructure:**
  - `UserAuth.test.ts`: R1.13 replaced by the S13 cases for a non-null and a `null` `authSenderAddress`, the
    verification template, and the logical-ID locks unchanged.
  - `config.test.ts`: the new fields' values and rules.
  - `NotificationEngine.test.ts`: `ALLOWED_RECIPIENTS` in dev and absent in prod, `SITE_URL` in both, and no new
    IAM action.
  - A new `CostGuardrails.test.ts` and an `app.test.ts` check that `TennisAccount` holds exactly one budget.
  - `app.test.ts`: the pool's `DependsOn` the identity.
  - `nag.test.ts` passes with no new acknowledgements.
- **Backend:**
  - `SesEmailSender.test.ts`: `MessageRejected` becomes `PermanentEmailRejection`, other errors don't, and messages
    stay redacted.
  - `NotifyUser.test.ts`: each new outcome and the order of the checks, using the in-memory fakes.
  - `createNotifierHandler` tests: the `failed` log line and that the record isn't reported as failed.
  - `EmailComposer.test.ts`: the footer link in both bodies, escaped; the CourtPing sign-off; no "Tennis Court
    Notifier" anywhere in subject or bodies.
  - `EmailComposer.golden.test.ts`: the five golden cases regenerated; the diff is only the footer lines.
  - `SesEmailSender.test.ts`: `FromEmailAddress` is `"CourtPing" <address>`.
  - `env.test.ts`: the two new variables.
  - Property tests in `NotifyUser.property.test.ts`: the cap (Property 1) and the guard (Property 2).
- **Snapshots** are regenerated. The Stateful entries change only in the pool's email and verification properties and
  `DependsOn`; the App entries in the Notifier's environment and `S3Key`.

## Correctness Properties

### Property 1: The cap is never exceeded within a window

For any history of `sent` and `failed` notifications and any clock time, if the newest 20 notifications are all
`sent` and within 24 hours, `NotifyUser` doesn't send; otherwise the cap doesn't stop the send.

### Property 2: The guard never lets an unlisted address through

For any non-null allow-list and any preferences email, `NotifyUser` reads no slots and sends nothing unless the email,
in lower case, is in the list.

### Property 3: A rejection is recorded once and not retried for the same set

For any slot set, after a `MessageRejected` send, a second `execute` for the same user and set returns
`already-notified` and makes no send.

## Cost

**Normal month: about $0.01.** SES charges $0.10 per 1,000 emails, and codes and alerts for 10 users are a few
hundred a month. The cap's Query runs only before a send (a few hundred read units a month). Budgets without actions
and the service-linked role are free.

**£5 flag: production access removes the sandbox bound on email cost.** S06 estimated about $150 a month in SES
alone under open-sign-up abuse after production access (INFRASTRUCTURE.md §11). S13 changes that estimate:

- The daily cap bounds alerts to 20 per account per day (39 in the worst case with a rejection, D13), but the
  number of accounts is bounded only by sign-ups, which now go through SES rather than Cognito's 50 a day. A script can also call `SignUp` or
  `ResendConfirmationCode` for addresses it doesn't own, which sends codes to strangers and costs reputation as
  well as money.
- The worst case is still about $150 a month at a typical starting production quota of 50,000 emails a day. The
  bound is the SES quota that AWS sets on approval.
- The permanent-rejection rule removes the sandbox retry cost (5 attempts per rejected email) that S06 estimated at
  $45–$65 a month.
- **Backstops:** the $6 budget alert (Q7), and SES's own enforcement, which pauses sending when bounce or complaint
  rates get too high. A WAF web ACL on the user pool would rate-limit `SignUp`, but costs at least $5 a month, so it
  isn't proposed.

## Deploy and evidence (gate 5)

Every AWS command is USER-RUN with `aws-vault exec tennis --`. Build, run `verify`, then `cdk synth --strict` before
any deploy.

1. `cdk diff TennisDev-Stateful`: the pool shows `[~]` with only email, verification and `DependsOn` changes.
   `cdk diff TennisDev-App`: only the Notifier's environment, the code of the functions that bundle
   `backend/src/config/env.ts`, and, after R9.5, the Notifier's policy. `env.ts` is bundled into every function that
   calls `loadEnv`, so eight functions' code changes (tasks 8 and 9; R10.2 reworded in task 15).
2. Deploy `TennisDev-Stateful`, then `TennisDev-App`.
3. `describe-user-pool`: `EmailConfiguration` matches the JSON above. `get-role` finds
   `AWSServiceRoleForAmazonCognitoIdpEmailService`.
4. Sign up on `https://dev.courtping.net` with the verified address. Record the From line, the subject and the
   `Authentication-Results` header (`dkim=pass` for `mail.dev.courtping.net`, `spf=pass` for
   `bounce.mail.dev.courtping.net`, `dmarc=pass`). Then do a forgot-password with the same account.
5. The next alert to the verified address shows `CourtPing` as the sender and "The CourtPing team" as the sign-off,
   and its footer link opens `/alerts`.
6. Guard: a second dev user made with the admin CLI (`admin-create-user` with `email_verified=true`, an address
   you choose that isn't on the list) saves preferences; the Notifier logs `recipient-not-allowed` for it and SES
   records no send.
7. After approval (task 13): `get-account` shows `ProductionAccessEnabled` true and the new quota; dev's grant no
   longer names the recipient identity; a sign-up with an unverified address you can read gets its code.

## Questions for gate 1 (new, from the answers)

`requirements.md` and `tasks.md` assume the **Recommended** option for Q7 and Q8, and your answer for Q9.

- **Q7. A budget alert before production access.** Production access removes the sandbox's cap on email cost, and
  S08's $6 budget isn't built yet.
  (a) **Recommended:** move the budget into S13 (D16). Alerts go to `winseyjro@googlemail.com`, and you deploy
  `TennisAccount` once.
  (b) No budget until S08, as S09 Q7 accepted.

- **Q8. A "Change or pause these alerts" link in alert emails.**
  (a) **Recommended:** add it, linking to `/alerts` (D15). It also supports the production access request.
  (b) Leave the alert emails as they are, and take that sentence out of the request.

- **Q9. The daily cap.** (a) **Recommended:** 10 alert emails per user in any 24 hours (D13). (b) Another number.
  **Answer (2026-12-30, you):** (b), 20 alert emails per user in any 24 hours, counting only `sent`. D13 records the
  worst case: 39 in 24 hours when a `failed` item is among the newest 20.
