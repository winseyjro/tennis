# Implementation Plan: 13-auth-email-from-domain

## Overview

S13 is built in TypeScript (strict), in this order:

1. Read-only pre-checks of the account (task 1, USER-RUN).
2. The user pool's email from the stage's domain (task 2).
3. The Notifier controls that must exist before production access: permanent rejections (task 3), the daily cap
   (task 4) and the dev recipient guard (task 5).
4. The CourtPing alert copy and alerts link (task 6), and the budget (task 7).
5. A checkpoint (task 8), the dev deploy and its evidence (tasks 9–10), and your `TennisAccount` deploy (task 11).
6. SES production access (tasks 12–13, USER-RUN), then the dev clean-up after approval (task 14).
7. Docs and close-out (task 15).

Conventions:

- **Test first.** Each implementation sub-task follows a sub-task that writes or updates the failing tests for it. An
  implementation sub-task edits no test, except where its own text says so.
- **Test names.** New blocks are prefixed `S13` and name the requirement, for example
  `describe("S13 R5.1 daily cap", ...)`. S07's R1.13 case in `UserAuth.test.ts` is replaced, not kept.
- **Property tests** use fast-check with `numRuns: 100` and a comment tag
  `Feature: 13-auth-email-from-domain, Property N: <title>`. Oracles are plain loops, not the use case's helpers.
- **Snapshots.** Sub-tasks that change synthesised templates or bundled code regenerate them with
  `npm test -w infrastructure -- -u`, and the sub-task lists what the snapshot diff should contain.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command and checks the evidence. The agent never runs `aws-vault exec` and never deploys `TennisProd-*` or
  `TennisAccount`.
- **Never stage or commit, and never create a branch** (design Q6). Changes are left uncommitted for you to review.
  Never stage any `tasks.meta.json`.
- **Q7–Q9.** Tasks 6 and 7 follow the recommended answers to Q7 and Q8. If you choose otherwise, drop or change
  those tasks before starting them. Task 4 follows your answer to Q9: (b), a cap of 20 (2026-12-30).

## Tasks

- [x] 1. Pre-checks (USER-RUN, read-only)
  - Run and paste:
    - `aws-vault exec tennis -- aws sesv2 get-account --region eu-west-2`: record `ProductionAccessEnabled`,
      `SendQuota`, `EnforcementStatus`, `SuppressionAttributes` and any `Details` of an earlier request
    - `aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity mail.dev.courtping.net --region eu-west-2`:
      `VerifiedForSendingStatus` true, DKIM `SUCCESS`, MAIL FROM `SUCCESS`
    - `aws-vault exec tennis -- aws iam get-role --role-name AWSServiceRoleForAmazonCognitoIdpEmailService`: exists
      or `NoSuchEntity`
    - `aws-vault exec tennis -- aws iam list-attached-role-policies --role-name cdk-hnb659fds-cfn-exec-role-711801599713-eu-west-2`:
      `AdministratorAccess`, which includes `iam:CreateServiceLinkedRole`
  - The agent records the results in this task and stops if the identity isn't verified, the enforcement status isn't
    `HEALTHY`, or the execution role lacks the permission
  - Check the AWS docs for whether `AWS::Budgets::Budget` can be deployed from eu-west-2 (S08's "(verify)") and
    record the answer with its source
  - _Requirements: 1.1, 8.1, 9.2_
  - **Result (2026-12-30, all stop conditions pass):**
    - `sesv2 get-account` (eu-west-2): `EnforcementStatus` `HEALTHY`, `ProductionAccessEnabled` false (sandbox),
      `SendingEnabled` true. `SendQuota`: `Max24HourSend` 200, `MaxSendRate` 1, `SentLast24Hours` 1. Cognito's
      emails will share this 200-a-day, 1-a-second quota with the Notifier until approval.
      `SuppressionAttributes.SuppressedReasons` `[BOUNCE, COMPLAINT]`, so R9.2 already holds and task 12's
      `put-account-suppression-attributes` step isn't needed. `ValidationAttributes`: condition threshold `DISABLED`,
      confidence verdict threshold `MANAGED`. No `Details` field, so there is no earlier production access request.
      Also shown: `PricingAttributes.CurrentPlan` `ESSENTIALS`, `SharedPoolDeliveryMode` `REGIONAL`,
      `DedicatedIpAutoWarmupEnabled` true.
    - `sesv2 get-email-identity mail.dev.courtping.net`: `IdentityType` `DOMAIN`, `VerifiedForSendingStatus` true,
      `VerificationStatus` `SUCCESS` (last checked 2026-12-30T15:03:24Z). DKIM: signing enabled, `SUCCESS`,
      `AWS_SES`, `RSA_2048_BIT`. MAIL FROM `bounce.mail.dev.courtping.net`, `SUCCESS`, `USE_DEFAULT_VALUE` on MX
      failure. `Policies` `{}`, which matches "no SES identity policy is needed" (design, Confirmed facts). Owned by
      `TennisDev-Stateful`, logical ID `SendingDomainIdentity93CB5B91`.
    - `iam get-role AWSServiceRoleForAmazonCognitoIdp`: `NoSuchEntity`. Cognito will create it on the first
      `DEVELOPER` update of the dev pool (task 9), and task 10 checks it exists (R10.3).
      **Corrected 2026-12-30:** this checked the wrong role. `AWSServiceRoleForAmazonCognitoIdp` is for Pinpoint
      and app client secrets. The role Cognito creates to send through SES is
      `AWSServiceRoleForAmazonCognitoIdpEmailService`, trusted by `email.cognito-idp.amazonaws.com`
      ([Using service-linked roles for Amazon Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/using-service-linked-roles.html)).
      Task 10 found it with a `CreateDate` during task 9's Stateful deploy.
    - `iam list-attached-role-policies cdk-hnb659fds-cfn-exec-role-711801599713-eu-west-2`: `AdministratorAccess`
      (`arn:aws:iam::aws:policy/AdministratorAccess`), which allows `iam:CreateServiceLinkedRole`.
    - **`AWS::Budgets::Budget` from eu-west-2 (S08's "(verify)"): yes, it deploys.** The CloudFormation resource
      specification for Europe (London), which AWS says is the way to check a resource type's availability in a
      region, lists `AWS::Budgets::Budget` and `AWS::Budgets::BudgetsAction` (spec version 275.0.0, fetched
      2026-12-30). Sources: [CloudFormation resource specification](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/cfn-resource-specification.html)
      (eu-west-2 file: `https://d1742qcu2c1ncx.cloudfront.net/latest/gzip/CloudFormationResourceSpecification.json`),
      [AWS::Budgets::Budget](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-budgets-budget.html).
      The Budgets API itself has only the global endpoint `budgets.amazonaws.com` in us-east-1
      ([Billing and Cost Management endpoints](https://docs.aws.amazon.com/general/latest/gr/billing.html)), and
      CloudFormation calls it for the stack, so the budget is account-wide whichever region the stack is in.
      `TennisAccount` therefore stays on `prod.env` (eu-west-2) and needs no us-east-1 stack or bootstrap. No design
      change. Task 15 closes the "(verify)" in INFRASTRUCTURE.md §6.8 and the matching "Not yet confirmed" item in
      design.md.

- [x] 2. The user pool sends from the stage's domain
  - [x] 2.1 Write failing tests
    - `infrastructure/test/config.test.ts`: `S13 R3.1–R3.5` cases for `authSenderAddress` and `allowedRecipients` in
      both stages and their rules (R3.4's rules on dev's list; prod's is null)
    - `infrastructure/test/UserAuth.test.ts`: replace the R1.13 case with `S13 R1.1–R1.3` (one case per
      `authSenderAddress` value, using a test config with `null`), `S13 R1.4` (a From outside `sesIdentity` fails
      synthesis), `S13 R1.7`, and `S13 R2.1–R2.4` (`VerificationMessageTemplate.DefaultEmailOption`
      `CONFIRM_WITH_CODE`, `EmailMessage`, `EmailSubject`, and the body contains none of `hour`, `minute`, `day` or `expire`)
    - `infrastructure/test/app.test.ts`: `S13 R1.5` (the pool's `DependsOn` includes the identity's logical ID in both
      Stateful stacks); the existing logical-ID locks pass unchanged (R1.6)
    - Run `npx jest --selectProjects infrastructure infrastructure/test/config.test.ts infrastructure/test/UserAuth.test.ts infrastructure/test/app.test.ts`:
      only the new cases fail
    - _Requirements: 1.1–1.7, 2.1–2.4, 3.1–3.5_
    - **Note:** run the command from `infrastructure/` as
      `npx jest test/config.test.ts test/UserAuth.test.ts test/app.test.ts`. The root `--selectProjects infrastructure`
      form finds no tests.
  - [x] 2.2 Add the config fields, the SES email configuration and the dependency
    - `config.ts`: `authSenderAddress` and `allowedRecipients` on `StageConfig` with the design's doc comments, and
      the values in design "StageConfig". `allowedRecipients` isn't read yet (task 5)
    - `UserAuth.ts`: `email` and `userVerification` as in design "UserAuth", with the subject and body as named
      constants and a "why" comment on `sesVerifiedDomain`. Update the class comment's reference to R1.13
    - `StatefulStack.ts`: `userAuth.userPool.node.addDependency(sendingDomain)`, with a comment citing D7 (only the
      pool, so the SPA client gains no `DependsOn`)
    - Update every test helper that builds a `StageConfig` literal so it compiles (list them in the task notes)
    - Regenerate snapshots: the Stateful entries change only in the pool's `EmailConfiguration`,
      `EmailVerificationMessage`, `EmailVerificationSubject`, `VerificationMessageTemplate` and `DependsOn`; the App
      entries don't change
    - _Requirements: 1.1–1.7, 2.1–2.4, 3.1–3.5, 11.3_
    - **Notes:**
      - StageConfig test helpers updated: `app.test.ts` `VARIANT_STAGES`; `DataTables.test.ts` S09 spread;
        `EmailSending.test.ts` both `CONFIGS` entries; `Monitoring.test.ts` `SENDING`; `NotificationEngine.test.ts`
        `CONFIG`; `PreferencesApi.test.ts` S06 spread; `bundles.test.ts` `CONFIG`; `UserAuth.test.ts` base config.
      - The pool's `DependsOn` lists all seven `SendingDomain` resources (the identity, DMARC, the three DKIM tokens
        and the two MAIL FROM records), because the dependency is on the construct; this is accepted.

- [x] 3. Permanent SES rejections are recorded, not retried
  - [x] 3.1 Write failing tests
    - `backend/test/unit/adapters/ses/SesEmailSender.test.ts`: `S13 R4.1` (an SDK error named `MessageRejected`
      becomes `PermanentEmailRejection` with a redacted message and no `cause`), `S13 R4.2` (`ThrottlingException`,
      `AccessDeniedException`, `AccountSuspendedException`, `SendingPausedException` and a non-Error stay
      `EmailSendError`)
    - `backend/test/unit/application/use-cases/NotifyUser.test.ts`: `S13 R4.3` (a `failed` notification is recorded
      with no message ID and the matched slot IDs, and the outcome is `failed`), `S13 R4.5` (any other send error
      records nothing and is rethrown), `S13 R4.6` (a latest `failed` notification with the same set skips
      `already-notified`), `S13 R4.7` (a failing record is rethrown)
    - `backend/test/unit/application/use-cases/NotifyUser.property.test.ts`: Property 3
    - `backend/test/unit/entrypoints/engine/createNotifierHandler.test.ts`: `S13 R4.4` (the `warn` line's fields and
      no batch item failure; the "not recorded" warning when `recorded` is false)
    - Run the four files: only the new cases fail
    - _Requirements: 4.1–4.7_
    - **Notes:**
      - Command, from the repo root, paths before the flag:
        `npx jest backend/test/unit/adapters/ses/SesEmailSender backend/test/unit/application/use-cases/NotifyUser backend/test/unit/entrypoints/engine/createNotifierHandler.test.ts --selectProjects unit`.
        `--selectProjects` takes every argument after it as a project name, so the
        `--selectProjects unit <paths>` form ignores the paths and runs the whole unit project.
      - Also changed, so 3.2 needs no test edit: `SesEmailSender.property.test.ts` (S06 Property 3) now expects
        `PermanentEmailRejection` when the generated error name is `MessageRejected`, and the first `R8.3` case in
        `SesEmailSender.test.ts` uses an `AccessDeniedException` that names the recipient instead of
        `MessageRejected`, which R4.1 now covers.
      - Result: 10 cases fail, all new or changed: R4.1 (2), R4.3 (2), R4.4 (3), R4.7 (1), Property 3 and the
        S06 property. R4.2 (5), R4.5 (3) and R4.6 (2) pass already, because they pin behaviour from before S13.
        With only a stub `PermanentEmailRejection` class added to a temporary copy of HEAD, the same 10 fail on
        behaviour (an `EmailSendError` comes back, the use case rethrows, the handler reports the record). With a
        prototype of the design in that copy, all 69 cases in the six files pass and `tsc -p backend` is clean.
      - `tsc --noEmit -p backend` fails until 3.2 adds the export (TS2305 in the five test files). Jest still runs,
        because ts-jest only transpiles.
      - R4.4 pins the "notification not recorded" line for a `failed` result as `{ userId }` only, since a failed
        notification has no SES message ID.
  - [x] 3.2 Implement the rejection path
    - `application/ports/EmailSender.ts`: `PermanentEmailRejection`, and the port doc comment says which error means
      what
    - `SesEmailSender.ts`: classify by the SDK error's `name`, as in design D12, keeping `describeSesError`
    - `NotifyUser.ts`: the `failed` outcome type and the catch around the send, as in design "NotifyUser"
    - `createNotifierHandler.ts`: log the `failed` outcome as in design "Notifier handler"
    - Regenerate snapshots: App entries change only in `S3Key`
    - _Requirements: 4.1–4.7_

- [x] 4. Daily cap per user (Q9)
  - [x] 4.1 Write failing tests
    - `NotifyUser.test.ts`: `S13 R5.1` (20 `sent` inside 24 hours skips `daily-cap`, records and sends nothing),
      `S13 R5.2` (the 20th newest at exactly 24 hours, one `failed` among the 20, and 19 notifications each don't
      skip), `S13 R5.3` (an `already-notified` or `no-matching-slots` skip makes no AP-11 call; use a recording fake)
    - `NotifyUser.property.test.ts`: Property 1
    - `infrastructure/test/NotificationEngine.test.ts`: `S13 R5.4` (the Notifier's NotificationHistory statement
      still has exactly `dynamodb:Query` and `dynamodb:PutItem`)
    - Run the three files: only the new cases fail (R5.4 passes already and stays as a guard)
    - _Requirements: 5.1–5.4_
  - [x] 4.2 Implement the cap
    - `NotifyUser.ts`: `DAILY_EMAIL_CAP` (20), `DAILY_CAP_WINDOW_MS` and the check after AP-07 (page limit
      `DAILY_EMAIL_CAP`), with a comment citing D13 and why a `failed` item among the newest 20 lets up to
      2 × cap − 1 = 39 emails out in 24 hours
    - `NotifyUser`'s doc comment lists AP-11
    - Decision (2026-12-30, you): Q9 (b), a cap of 20 in a rolling 24 hours, counting only `sent`; the docs state the
      39-email worst case. 4.1's tests were updated from 10 to 20 with this change.
    - _Requirements: 5.1–5.4_

- [x] 5. Dev recipient guard
  - [x] 5.1 Write failing tests
    - `backend/test/unit/config/env.test.ts`: `S13 R6.3` (`ALLOWED_RECIPIENTS` unset is valid; empty, a bad entry,
      or an empty entry between commas fails naming the variable without its value; entries are lower-cased into a
      set)
    - `NotifyUser.test.ts`: `S13 R6.4` (an unlisted email skips `recipient-not-allowed` with no slot read; the email's
      case doesn't matter), `S13 R6.5` (a null guard sends as today)
    - `NotifyUser.property.test.ts`: Property 2
    - `backend/test/unit/composition/notifyUser.test.ts`: the env's list reaches the use case
    - `infrastructure/test/NotificationEngine.test.ts` or `app.test.ts`: `S13 R6.1` (dev's Notifier has
      `ALLOWED_RECIPIENTS` `winseyjro@googlemail.com`), `S13 R6.2` (prod's has none)
    - Run the files: only the new cases fail
    - _Requirements: 6.1–6.5_
  - [x] 5.2 Implement the guard
    - `env.ts`: optional `ALLOWED_RECIPIENTS` on `NotifierEnv`, as in design "Notifier environment"
    - `NotifyUser.ts`: `NotifyUserLimits` as the seventh constructor argument and the check after AP-05; update the
      existing test constructions to pass `{ allowedRecipients: null }` (this sub-task may edit those lines only)
    - `composition/notifyUser.ts`: pass the parsed set
    - `NotificationEngine.ts` and `AppStack.ts`: the `allowedRecipients` prop and the variable, set only when the list
      isn't null
    - Regenerate snapshots: dev's App entry gains `ALLOWED_RECIPIENTS`; prod's changes only in `S3Key`
    - _Requirements: 6.1–6.6, 11.1_

- [x] 6. Alert emails say CourtPing and link to the alerts page
  - [x] 6.1 Write failing tests
    - `EmailComposer.test.ts`: `S13 R7.2`, `S13 R7.3` (the link text and escaped URL), `S13 R7.4` (the CourtPing
      sign-off in both bodies), `S13 R7.5` (no `Tennis Court Notifier` in any of the five golden cases' subject or
      bodies), `S13 R7.7` (everything else unchanged)
    - `SesEmailSender.test.ts`: `S13 R7.6` (`FromEmailAddress` is `"CourtPing" <alerts@...>`)
    - Golden files in `backend/test/fixtures/emails/`: leave them for 6.2, so `EmailComposer.golden.test.ts` fails
      until then
    - `env.test.ts`: `S13 R7.1` (`SITE_URL` required, `https` only, no trailing slash, value not quoted in errors)
    - `NotificationEngine.test.ts` or `app.test.ts`: `S13 R7.1` (`SITE_URL` `https://dev.courtping.net` in dev and
      `https://courtping.net` in prod)
    - Run the files: only the new cases fail
    - _Requirements: 7.1–7.7_
    - **Notes:**
      - New tests construct `new EmailComposer(catalogue, siteUrl)` and pass `senderName` in `SesEmailSenderConfig`.
        R7.5 and R7.7 rebuild the five golden cases inside `EmailComposer.test.ts`, because the golden test's cases
        aren't exported. R7.7 is pinned with literals copied from the pre-S13 `one-slot` files, so it passes now and
        guards the unchanged parts.
      - Fixtures and harnesses also updated, so 6.2 edits no test logic: `env.test.ts` `S06_EVERY_VARIABLE`, the
        `NotifierEnv` own-variable record and R6.3's `NOTIFIER_OWN` gain `SITE_URL`; `notifyUser.test.ts` `ENV` and
        `NAMES` gain `SITE_URL`, and its R8.4 case expects `senderName: "CourtPing"`; `SesEmailSender.test.ts`'s
        `sender()` passes `senderName` and R8.1 expects the quoted From; the S06 property in
        `SesEmailSender.property.test.ts` generates a plain `senderName` (letters, digits, spaces) and expects
        `"<name>" <address>`; `NotificationEngine.test.ts` `buildEngine` and `bundles.test.ts` pass
        `siteUrl: https://<siteDomain>`, and the S06 R11.1 exact-environment case expects `SITE_URL`;
        `app.test.ts`'s `notifierVariables` moved up a level so R6 and R7.1 share it.
      - Result: backend, 34 cases fail on behaviour (R7.2–R7.6, the env and composition cases, R8.1, R8.4, the S06
        property); infrastructure, 5 (R7.1 ×4 and S06 R11.1). The golden test passes until 6.2 changes the
        composer. With a temporary prototype of the design in the source files (since reverted), every new and
        updated backend case passed and `tsc -p backend` was clean; only the golden files, and R21.4 and S03
        Property 17 (until 6.2 passes a URL to the existing `new EmailComposer(...)` calls), failed.
      - `tsc` errors until 6.2: TS2554 in `EmailComposer.test.ts` (two constructions), TS2353/TS2339 for
        `senderName` in `SesEmailSender.test.ts` and `SesEmailSender.property.test.ts`, TS2353 for `siteUrl` in
        `NotificationEngine.test.ts` and `bundles.test.ts`. Jest still runs, because ts-jest only transpiles.
  - [x] 6.2 Implement the link
    - `EmailComposer.ts`: the `siteUrl` constructor argument and the footers in design "EmailComposer"; update every
      `new EmailComposer(...)` in tests and fixtures to pass a URL (this sub-task may edit those lines only)
    - Regenerate the golden files with `UPDATE_GOLDEN=1` and list their diff: only the footer lines of each text and
      HTML body; no `.subject.txt` changes
    - `SesEmailSender.ts`: `senderName` on the config and the quoted display name; `composition/notifyUser.ts`:
      `SENDER_NAME = "CourtPing"`
    - Update the comments in `EmailComposer.ts` that call the layout the legacy notifier's, where they no longer hold
    - `env.ts`, `composition/notifyUser.ts`, `NotificationEngine.ts`, `AppStack.ts`: `SITE_URL` from
      `https://` + `siteDomain`
    - `backend/test/integration/notificationPath.test.ts` passes with the new variable
    - Regenerate snapshots: both App entries gain `SITE_URL`
    - _Requirements: 7.1–7.7, 11.1_

- [x] 7. Budget alert (Q7)
  - [x] 7.1 Write failing tests
    - New `infrastructure/test/CostGuardrails.test.ts`: `S13 R8.1–R8.3`, every property as a template assertion
    - `app.test.ts`: `TennisAccount` holds exactly one resource, the budget, and its logical ID is locked once
      captured
    - `nag.test.ts`: `TennisAccount` passes with no acknowledgement
    - Run the files: only the new cases fail
    - _Requirements: 8.1–8.3, 3.6_
    - **Notes:**
      - Signatures the tests use: `new CostGuardrails(scope, "CostGuardrails", { budgetAlertEmail })` exported from
        `lib/constructs/CostGuardrails.ts`, with the `CfnBudget` at construct ID `Budget`; `buildApp(app, stages,
        { budgetAlertEmail })` with the third argument required; `BUDGET_ALERT_EMAIL` exported from `config.ts`, and
        `bin/app.ts` calling `buildApp(new App(), stages, { budgetAlertEmail: BUDGET_ALERT_EMAIL })`. The address is
        `winseyjro@googlemail.com`, from R3.6 and design "StageConfig".
      - `CostGuardrails.test.ts` pins the `Budget` object's keys as exactly `BudgetType`, `TimeUnit` and
        `BudgetLimit`, so no `BudgetName`, `CostFilters` or `FilterExpression`. Notifications are compared in any order.
      - Logical-ID lock: `BUDGET_LOGICAL_ID` in `app.test.ts` is
        `expect.stringMatching(/^CostGuardrailsBudget[0-9A-F]{8}$/)`. 7.2 replaces only that value with the captured
        string and records it here. That is the one test edit 7.2 may make. The predicted value, from a throwaway
        synthesis of `TennisAccount/CostGuardrails/Budget`, is `CostGuardrailsBudget58D809DD`.
      - Also changed, so 7.2 needs no other test edit: every `buildApp` call passes `{ budgetAlertEmail }`
        (`nag.test.ts` ×4, `DataTables.test.ts` ×2, `NotificationEngine.test.ts`, `snapshot.test.ts` with
        `BUDGET_ALERT_EMAIL`; `app.test.ts` through a third `STAGE_SETS` entry, `budget@account-variant.test` for the
        variant set). `app.test.ts` `RESOURCE_TYPES.account` gains `AWS::Budgets::Budget`. `config.test.ts` gains the
        `S13 R3.6` value case, and `app.test.ts` gains an AST check that `bin/app.ts` passes `BUDGET_ALERT_EMAIL`.
      - Result: 10 cases fail, all new or changed. `CostGuardrails.test.ts` can't find its module. `app.test.ts` has 8
        failures: R8.4 TennisAccount resource types ×2, the S13 lock ×2, the subscriber ×2, R3.6 oracle (config.ts
        set) and the `bin/app.ts` scan. `config.test.ts` R3.6 gets `undefined`. `nag.test.ts` S13 finds no budget in
        TennisAccount. `DataTables`, `NotificationEngine` and `snapshot` pass. With a temporary prototype of 7.2
        (since reverted), all 878 cases in the six non-snapshot files passed, `tsc -p infrastructure` was clean, and
        only the `TennisAccount` snapshot differed.
      - `tsc` errors until 7.2: TS2307 (`CostGuardrails` module), TS2305 (`BUDGET_ALERT_EMAIL`) in six test files,
        and TS2554 (third `buildApp` argument) at each call. Jest still runs, because ts-jest only transpiles.
  - [x] 7.2 Add `CostGuardrails`
    - `infrastructure/lib/constructs/CostGuardrails.ts` as in design "CostGuardrails", using `CfnBudget` (L1:
      aws-cdk-lib has no L2 budget)
    - `AccountStack.ts`: a `budgetAlertEmail` prop and `new CostGuardrails(this, "CostGuardrails", ...)`; update the
      class comment
    - `config.ts`: `BUDGET_ALERT_EMAIL`. `bin/app.ts` passes it to `buildApp`; `lib/app.ts` passes it to
      `AccountStack`
    - Regenerate snapshots: a new `TennisAccount` entry; no other entry changes
    - _Requirements: 8.1–8.3, 3.6_
    - **Notes:**
      - Budget logical ID captured at the first synthesis: **`CostGuardrailsBudget58D809DD`**, as predicted in 7.1.
        `BUDGET_LOGICAL_ID` in `app.test.ts` is now that string, the one test edit (as S07 did for the user pool).
        The comment above it still describes the temporary pattern; task 15 can reword it.
      - `buildApp`'s third argument is an exported `AccountOptions` interface (`{ budgetAlertEmail }`);
        `AccountStack` takes `budgetAlertEmail` on `AccountStackProps`. `TennisAccount` stays on `prod.env`
        (eu-west-2), with a comment in `lib/app.ts` and `CostGuardrails.ts` citing task 1's finding.
      - Snapshot diff: only `TennisAccount` changed, gaining `CostGuardrailsBudget58D809DD` (57 added lines, no
        other entry touched).
      - Cost: none. Budgets without actions are free with no limit on how many, and their email notifications are
        free; only action-enabled budgets past the first two cost $0.10 a day
        ([AWS Budgets pricing](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/),
        [ACCT.10](https://docs.aws.amazon.com/prescriptive-guidance/latest/aws-startup-security-baseline/acct-10.html)).
        The design's "Cost" section already says budgets without actions are free.
      - Results: `npm test -w infrastructure` 23 suites, 2340 tests, 7 snapshots pass; `npm run test:unit` 147
        suites, 2478 tests pass; `tsc --noEmit -p infrastructure` and `-p backend` clean; `npm run lint` clean.

- [x] 8. Checkpoint
  - Run `npm run verify` and `npx cdk synth --strict` in `infrastructure/` (no credentials needed) and paste both
    summaries
  - Review the whole snapshot diff against tasks 2–7's lists, and confirm no file under `frontend/` or `legacy/`
    changed (`git status --short frontend legacy` shows only your S10 changes that were there before S13)
  - _Requirements: 10.1, 11.3–11.5_
  - **Result (all checks pass):**
    - `npm run verify` (root `package.json`, `tsx scripts/verify.ts`), run from the repo root:
      ```
      Verify summary:
        PASS  typecheck               10.2s
        PASS  lint                    11.7s
        PASS  layer-rules              1.0s
        PASS  unit                    35.3s
        PASS  frontend-build           6.5s
        PASS  integration              7.9s
        PASS  infrastructure-tests    43.0s
        PASS  synth                    8.7s
        PASS  audit                    2.2s
      All 9 steps passed.
      ```
      Jest totals: unit and frontend 213 suites, 3352 tests (coverage, all files 100% statements, 99.7% branches);
      frontend-build 3 suites, 43 tests; integration 9 suites, 126 tests; infrastructure 23 suites, 2340 tests,
      7 snapshots. The audit step allows only the existing parse5 exception (GHSA-wp8c-jm64-5g84, test-only).
    - `npx cdk synth --strict` in `infrastructure/`, run with the same credential-free environment as verify's synth
      step (no profile, no credentials files, IMDS off). Exit code 0, no context lookups, no warnings:
      ```
      Successfully synthesized to /Users/jameswinsey/Documents/tennis_app/infrastructure/cdk.out
      Supply a stack id (TennisProd-Stateful, TennisProd-Edge, TennisProd-App, TennisDev-Stateful, TennisDev-Edge, TennisDev-App, TennisAccount) to display its template.
      ```
    - Snapshot diff (`git diff infrastructure/test/__snapshots__/`, 108 insertions, 26 deletions) matches tasks 2–7:
      - **Stateful, dev and prod:** only `UserAuthUserPool8E40F092`, in `EmailConfiguration` (`DEVELOPER`,
        `CourtPing <no-reply@mail[.dev].courtping.net>`, the identity's `SourceArn`), `EmailVerificationMessage`,
        `EmailVerificationSubject`, `VerificationMessageTemplate.EmailMessage`/`EmailSubject`, and a new `DependsOn`
        listing the seven `SendingDomain` resources. `SmsMessage`, `DeletionPolicy` and `DeletionProtection` are
        unchanged. The SPA client has no `DependsOn`.
      - **App, dev and prod:** the Notifier's env gains `SITE_URL` (`https://dev.courtping.net`,
        `https://courtping.net`), and dev's alone gains `ALLOWED_RECIPIENTS` `winseyjro@googlemail.com`. `S3Key`
        changes for eight functions, the same eight hashes in both stages: `NotificationEngineNotifierFunction9221AF80`,
        `NotificationEngineOrchestratorFunction83206A75`, `NotificationEngineStreamHandlerFunctionBC2EBAD3`,
        `NotificationEngineSubscriptionSyncFunction7C108AC1`, `NotificationEngineWorkerFunction868CD230`,
        `PreferencesApiGetPreferencesFunction2CA4399D`, `PreferencesApiListNotificationsFunctionFB7340B8`,
        `PreferencesApiPutPreferencesFunctionC23D04E1`. These are exactly the eight whose composition module imports
        `backend/src/config/env.ts`; ListCourts doesn't import it and its `S3Key` is unchanged. The new module-level
        zod schemas in `env.ts` (`AllowedRecipients`, `SiteUrl`) are method calls esbuild can't drop, so every bundle
        that includes `env.ts` changes. No other App property changes (no IAM, alarm or queue change).
      - **TennisAccount:** gains only `CostGuardrailsBudget58D809DD` (the R8.1–R8.2 budget).
      - **Edge, dev and prod:** unchanged.
    - `git status --short frontend legacy`: empty output. `git diff --name-only HEAD -- frontend legacy` is also empty,
      and there are no untracked files there. S10's changes are committed (HEAD `bbf829b`), so nothing under
      `frontend/` or `legacy/` differs from HEAD (R11.4).
    - **Conflict with R10.2:** R10.2 says the `TennisDev-App` diff "SHALL change only the Notifier's environment, code
      and, after R9.5, its policy", and design "Deploy and evidence" step 1 says the same. The accepted diff also
      changes the code of the seven other functions that bundle `env.ts`. Task 9 now lists them. requirements.md and
      design.md are unchanged pending your decision on rewording R10.2.

- [x] 9. Dev deploy (gate 5, USER-RUN)
  - You run, after reading the agent's summary of the expected diffs:
    - `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` in `infrastructure/`. The agent checks
      the pool is `[~]`, not `[-/+]`, and that the App diff is only the Notifier's environment (`SITE_URL` and
      `ALLOWED_RECIPIENTS` added) and the code (`S3Key`) of the eight functions that bundle
      `backend/src/config/env.ts`: Notifier, Orchestrator, StreamHandler, SubscriptionSync, Worker, GetPreferences,
      ListNotifications and PutPreferences (task 8). This is wider than R10.2's wording, which names only the
      Notifier's code; the seven other code changes are accepted (task 8)
    - `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful`, then `TennisDev-App`
  - If the Stateful deploy fails on the pool's email configuration, set dev's `authSenderAddress` to `null`, deploy
    again to recover, and record the error for the design's Error Handling table before going on
  - _Requirements: 10.1, 10.2_
  - **Result (2026-12-30, gate 5 passes):**
    - `cdk diff TennisDev-Stateful TennisDev-App` must be run from `infrastructure/`. From the repo root it fails with
      "--app is required".
      - **TennisDev-Stateful:** only `[~] AWS::Cognito::UserPool UserAuthUserPool8E40F092`, updated in place, not
        `[-/+]`. `EmailConfiguration.EmailSendingAccount` goes from `COGNITO_DEFAULT` to `DEVELOPER`, and `From` and
        `SourceArn` are added. `EmailVerificationMessage`, `EmailVerificationSubject` and
        `VerificationMessageTemplate.EmailMessage`/`EmailSubject` carry the CourtPing text. `DependsOn` gains the
        seven `SendingDomain` resources (`SendingDomainIdentity93CB5B91`, `SendingDomainDmarc44EBED00`, the three DKIM
        tokens, the MAIL FROM MX and TXT records). The "thiscode" in the terminal output is a line wrap; the source
        and template say "this code".
      - **TennisDev-Edge** (included as a dependency): no differences.
      - **TennisDev-App:** `S3Key` changes for exactly the eight expected functions (Orchestrator, Worker,
        StreamHandler, SubscriptionSync, Notifier, GetPreferences, PutPreferences, ListNotifications), and the
        Notifier's `Environment.Variables` gain `ALLOWED_RECIPIENTS` and `SITE_URL`. No IAM, alarm or queue change;
        ListCourts is unchanged.
      - "Number of stacks with differences: 2", matching task 8's list.
    - `cdk deploy TennisDev-Stateful`: succeeded in 16.44s. Outputs: UserPool `eu-west-2_hHAKjxxDr`, SPA client
      `1leqn50rieaqguluotski84j2a`. The pool's email configuration didn't fail, so the `authSenderAddress: null`
      fallback wasn't needed.
    - `cdk deploy TennisDev-App`: succeeded in 21.76s. Stateful and Edge showed "(no changes)"; all eight function
      assets were published.
    - Gate 5: the pool was `[~]`, and the App diff is the one accepted in task 8. That is wider than R10.2's wording,
      which task 15 rewords.

- [x] 10. Dev evidence (USER-RUN, the agent checks)
  - `aws cognito-idp describe-user-pool` for the dev pool: `EmailConfiguration` matches R1.1; `aws iam get-role`
    finds `AWSServiceRoleForAmazonCognitoIdpEmailService` (R10.3)
  - Sign up on `https://dev.courtping.net` with `winseyjro@googlemail.com` (a new account, or delete and recreate the
    test account), then forgot-password. Paste the From line, subject and `Authentication-Results` header of each
    email (R10.4)
  - Wait for an alert to the verified address (a slot must open inside the user's saved times; saving preferences
    sends no alert, only S14's one-off welcome email on a first save); paste its From line and footer
    (R10.5). If the send is refused with `AccessDeniedException` naming `ses:FromAddress`, remove the display name
    (design D19), redeploy `TennisDev-App` and record it
  - Guard: create a second dev user with `admin-create-user` (`email_verified=true`, an address of your choice not on
    the list, no message sent with `--message-action SUPPRESS`), set a password with `admin-set-user-password`, get a
    token with the dev admin flow, and save preferences that match open slots. Paste the Notifier's
    `recipient-not-allowed` log line, and confirm SES shows no send to that address (R10.6). Delete the user after
  - _Requirements: 10.3–10.6_
  - **Prepared: USER-RUN commands** (2026-12-30), from the repository root in one zsh session, so the variables carry
    from group to group. Style and auth flow as S10 20.3 (`read -rs` for the password, `admin-create-user`,
    `admin-set-user-password --permanent`, `admin-initiate-auth` `ADMIN_USER_PASSWORD_AUTH` with jq-built
    parameters). Every AWS CLI command has `--no-cli-pager`. Table and log-group names are looked up from the stacks
    instead of typed. R10.5 and R10.6 share one controlled reopening (S06 D32): the verified account and the guard
    user both subscribe to the same open slot, you mark it closed, and `trigger:dev` makes the worker write it back
    open, which queues both users. Opening a slot is the only thing that queues a user; saving preferences alone
    sends nothing (S06 design, evidence step 8).
    - **Setup.** Expected: the API URL `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com` (INFRASTRUCTURE.md
      §6.3, S10 20.3), then `TennisDev-Stateful-DataTablesCourtAvailabilityDAB38167-1CWB5H68PYLM3`,
      `…CourtSubscriptionC9E73F90-U50L5AW3WW0V`, `…NotificationHistory5A18C1D8-L860K2KUJHII`,
      `…UserPreferencesE5A02176-1RJ7G1A2P49S6` (S07 15.3) and `TennisDev-App-NotificationEngineNotifierLogsFEC42BA7-IrgjrHeYU7e9`
      (S06 15.4). A different name isn't an error, but paste it.
      ```sh
      POOL=eu-west-2_hHAKjxxDr CLIENT=1leqn50rieaqguluotski84j2a V='winseyjro@googlemail.com' G='courtping-guard-check@example.com'
      API=$(curl -fsS https://dev.courtping.net/config.json | jq -r .apiUrl); echo "$API"
      read -r CA_TABLE CS_TABLE NH_TABLE UP_TABLE <<< "$(aws-vault exec tennis -- aws cloudformation describe-stack-resources \
        --stack-name TennisDev-Stateful --region eu-west-2 --no-cli-pager --output text --query "[
          StackResources[?LogicalResourceId=='DataTablesCourtAvailabilityDAB38167'].PhysicalResourceId|[0],
          StackResources[?LogicalResourceId=='DataTablesCourtSubscriptionC9E73F90'].PhysicalResourceId|[0],
          StackResources[?LogicalResourceId=='DataTablesNotificationHistory5A18C1D8'].PhysicalResourceId|[0],
          StackResources[?LogicalResourceId=='DataTablesUserPreferencesE5A02176'].PhysicalResourceId|[0]]")"
      NOTIFIER_LOGS=$(aws-vault exec tennis -- aws cloudformation describe-stack-resource --stack-name TennisDev-App \
        --logical-resource-id NotificationEngineNotifierLogsFEC42BA7 --query StackResourceDetail.PhysicalResourceId \
        --output text --region eu-west-2 --no-cli-pager)
      printf '%s\n' "$CA_TABLE" "$CS_TABLE" "$NH_TABLE" "$UP_TABLE" "$NOTIFIER_LOGS"
      ```
    - **R10.3.** Expected: `EmailConfiguration` exactly `EmailSendingAccount` `DEVELOPER`, `From`
      `CourtPing <no-reply@mail.dev.courtping.net>`, `SourceArn`
      `arn:aws:ses:eu-west-2:711801599713:identity/mail.dev.courtping.net`, with no `ReplyToEmailAddress` or
      `ConfigurationSet` (R1.1, R1.2); R2's subject and body; and the role, created around task 9's deploy
      (2026-12-30). Task 1 checked the Pinpoint role by mistake (see its correction). Paste both outputs.
      ```sh
      aws-vault exec tennis -- aws cognito-idp describe-user-pool --user-pool-id "$POOL" --region eu-west-2 --no-cli-pager \
        --query 'UserPool.{EmailConfiguration:EmailConfiguration,EmailVerificationSubject:EmailVerificationSubject,VerificationMessageTemplate:VerificationMessageTemplate}'
      aws-vault exec tennis -- aws iam get-role --role-name AWSServiceRoleForAmazonCognitoIdpEmailService --no-cli-pager \
        --query 'Role.{RoleName:RoleName,Path:Path,CreateDate:CreateDate,TrustedBy:AssumeRolePolicyDocument.Statement[].Principal.Service}'
      ```
    - **R10.4.** First check whether the pool already holds an account for your address (S06 15.8 made one, sub
      `b6e2d224-…`; this file doesn't record whether it was deleted). An empty table means go straight to the sign-up.
      ```sh
      aws-vault exec tennis -- aws cognito-idp list-users --user-pool-id "$POOL" --filter "email = \"$V\"" --region eu-west-2 \
        --no-cli-pager --output table --query 'Users[].{sub:Attributes[?Name==`sub`]|[0].Value,status:UserStatus,created:UserCreateDate}'
      ```
      Only if a row is listed and you choose to recreate the account (this deletes it and its saved alerts; its old
      NotificationHistory items stay under the old sub and expire after 90 days). `delete-item` prints the deleted
      `userId`, or `None` if it had no preferences; `admin-delete-user` prints nothing on success.
      ```sh
      OLD_SUB='<sub from the table>'
      aws-vault exec tennis -- aws dynamodb delete-item --table-name "$UP_TABLE" --key "$(jq -nc --arg u "$OLD_SUB" '{userId:{S:$u}}')" \
        --return-values ALL_OLD --query 'Attributes.userId.S' --output text --region eu-west-2 --no-cli-pager
      aws-vault exec tennis -- aws cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$OLD_SUB" --region eu-west-2 --no-cli-pager
      ```
      Then in a browser: sign up on `https://dev.courtping.net` with `winseyjro@googlemail.com` and enter the code;
      sign out and use "Forgot password" for the same address, and reset it. For each of the two emails, in Gmail open
      ⋮ → "Show original" and paste the `From:`, `Subject:` and `Authentication-Results:` lines. Expected: From
      `CourtPing <no-reply@mail.dev.courtping.net>`, subject `Your CourtPing verification code`, and
      `dkim=pass` (`header.i=@mail.dev.courtping.net`), `spf=pass` (`bounce.mail.dev.courtping.net`) and `dmarc=pass`.
      Then record the new account's sub (paste it):
      ```sh
      V_SUB=$(aws-vault exec tennis -- aws cognito-idp list-users --user-pool-id "$POOL" --filter "email = \"$V\"" \
        --query 'Users[0].Attributes[?Name==`sub`]|[0].Value' --output text --region eu-west-2 --no-cli-pager); echo "$V_SUB"
      ```
    - **R10.5 and R10.6, part 1: pick an open slot (read-only).** The Notifier matches only the next 7 London dates
      (`DAYS_NOTIFIED`), so the scan takes tomorrow to today + 6. Pick a line whose court is one of
      `highbury-tennis`, `tennis-court-outdoor` or `tufnell-park-tennis` (the catalogue, S10 20.3), and copy its three
      values into the `SLOT_` line. The day is the date's weekday with 0 = Sunday and the window is that one hour,
      which is how S06 15.8 matched a 14:00 slot (day 6, 14–15).
      ```sh
      FROM=$(TZ=Europe/London date -v+1d +%F) TO=$(TZ=Europe/London date -v+6d +%F)
      aws-vault exec tennis -- aws dynamodb scan --table-name "$CA_TABLE" --max-items 20 \
        --filter-expression 'available = :t AND #d BETWEEN :from AND :to' --expression-attribute-names '{"#d":"date"}' \
        --expression-attribute-values "$(jq -nc --arg f "$FROM" --arg t "$TO" '{":t":{BOOL:true},":from":{S:$f},":to":{S:$t}}')" \
        --query 'Items[].[courtId.S,date.S,startTime.S]' --output text --region eu-west-2 --no-cli-pager | sort
      SLOT_COURT='<courtId>' SLOT_DATE='<YYYY-MM-DD>' SLOT_TIME='<HH:mm>'
      DAY=$(date -j -f %F "$SLOT_DATE" +%w); HOUR=$((10#${SLOT_TIME%%:*}))
      BODY=$(jq -nc --arg c "$SLOT_COURT" --argjson d "$DAY" --argjson h "$HOUR" \
        '{courts:[$c],dayTimeWindows:[{day:$d,hourStart:$h,hourEnd:($h+1)}],active:true}'); echo "$BODY"
      ```
    - **Part 2: subscribe both users.** In the SPA, signed in as `winseyjro@googlemail.com`, save alerts for
      `$SLOT_COURT` on that weekday covering that hour (active). Then create the guard user, which gets no email
      (`--message-action SUPPRESS`), and save `$BODY` for it. Type the throwaway password at the prompt. Expected:
      `FORCE_CHANGE_PASSWORD`, nothing from `admin-set-user-password`, a sub, a token length over 1,000, and `200`
      after a body echoing `courtping-guard-check@example.com` and `$BODY`. After 60 seconds both users have
      CourtSubscription rows (the guard user exactly 1).
      ```sh
      read -rs 'GPW?Throwaway password for the guard user (12+ chars, upper, lower, digit, symbol): '; echo
      aws-vault exec tennis -- aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$G" \
        --user-attributes Name=email,Value="$G" Name=email_verified,Value=true --message-action SUPPRESS \
        --query 'User.UserStatus' --output text --region eu-west-2 --no-cli-pager
      aws-vault exec tennis -- aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$G" \
        --password "$GPW" --permanent --region eu-west-2 --no-cli-pager
      G_SUB=$(aws-vault exec tennis -- aws cognito-idp admin-get-user --user-pool-id "$POOL" --username "$G" \
        --query 'UserAttributes[?Name==`sub`]|[0].Value' --output text --region eu-west-2 --no-cli-pager); echo "$G_SUB"
      G_ID_TOKEN=$(aws-vault exec tennis -- aws cognito-idp admin-initiate-auth --user-pool-id "$POOL" --client-id "$CLIENT" \
        --auth-flow ADMIN_USER_PASSWORD_AUTH --auth-parameters "$(jq -nc --arg u "$G" --arg p "$GPW" '{USERNAME:$u,PASSWORD:$p}')" \
        --query 'AuthenticationResult.IdToken' --output text --region eu-west-2 --no-cli-pager); echo "ID token ${#G_ID_TOKEN} chars"
      curl -sS -w '\n%{http_code}\n' -X PUT -H "Authorization: $G_ID_TOKEN" -H 'content-type: application/json' \
        --data "$BODY" "$API/me/preferences"
      sleep 60
      for s in "$V_SUB" "$G_SUB"; do
        echo -n "$s rows: "
        aws-vault exec tennis -- aws dynamodb query --table-name "$CS_TABLE" --index-name SubscriptionsByUser \
          --key-condition-expression 'userId = :u' --expression-attribute-values "$(jq -nc --arg u "$s" '{":u":{S:$u}}')" \
          --select COUNT --query Count --output text --region eu-west-2 --no-cli-pager
      done
      ```
    - **Part 3: the controlled reopening.** Records SES's 24-hour send count, marks the slot closed (closing is
      filtered out of the stream, so nothing is sent), then runs the poll. The condition makes `update-item` fail with
      `ConditionalCheckFailedException` instead of creating a stray item if the slot has closed or a value is mistyped;
      if so, pick another line in part 1 and redo parts 2–3. If the slot is booked at the provider before the poll,
      the worker leaves it closed and nothing is queued: pick another. `trigger:dev` exits 1 if any failure queue is
      non-empty (S06 15.9); paste its output either way.
      ```sh
      aws-vault exec tennis -- aws sesv2 get-account --query 'SendQuota.SentLast24Hours' --region eu-west-2 --no-cli-pager
      START_MS=$(( $(date +%s) * 1000 ))
      aws-vault exec tennis -- aws dynamodb update-item --table-name "$CA_TABLE" \
        --key "$(jq -nc --arg k "${SLOT_COURT}#${SLOT_DATE}" --arg t "$SLOT_TIME" '{courtDate:{S:$k},startTime:{S:$t}}')" \
        --update-expression 'SET available = :f' --condition-expression 'available = :t' \
        --expression-attribute-values '{":f":{"BOOL":false},":t":{"BOOL":true}}' --region eu-west-2 --no-cli-pager
      aws-vault exec tennis -- npm run trigger:dev -- --wait 90
      ```
    - **Part 4: R10.5 evidence.** Expected: a `user notified` line for `$V_SUB` with an `sesMessageId`, one
      NotificationHistory item for it with `status` `sent` and that ID, and one email. In Gmail's "Show original" paste
      the `From:` line (expected `CourtPing <alerts@mail.dev.courtping.net>`; Gmail may show the name unquoted) and the
      footer from the text part: `Book quickly before they're gone!`, `Change or pause these alerts:
      https://dev.courtping.net/alerts` and `The CourtPing team`. Click the HTML link and say whether it opened the
      alerts page. If no lines show, wait a minute and rerun the first command. **Stop** if you see
      `notification failed` with `AccessDeniedException` naming `ses:FromAddress`: paste it, and the agent prepares
      the D19 change (drop the display name) for you to redeploy `TennisDev-App`.
      ```sh
      aws-vault exec tennis -- aws logs filter-log-events --log-group-name "$NOTIFIER_LOGS" --start-time "$START_MS" \
        --filter-pattern '{ $.message = "user notified" || $.message = "notification skipped" || $.message = "notification rejected" || $.message = "notification failed" || $.message = "notification not recorded" }' \
        --query 'events[].message' --output text --region eu-west-2 --no-cli-pager
      aws-vault exec tennis -- aws dynamodb query --table-name "$NH_TABLE" --key-condition-expression 'userId = :u' \
        --expression-attribute-values "$(jq -nc --arg u "$V_SUB" '{":u":{S:$u}}')" --region eu-west-2 --no-cli-pager \
        --query 'Items[].{sentAt:sentAt.S,status:deliveryStatus.S,slotCount:slotCount.N,sesMessageId:sesMessageId.S}'
      ```
    - **Part 5: R10.6 evidence.** Expected: exactly one Notifier line for `$G_SUB`, `notification skipped` with
      `reason` `recipient-not-allowed` and `slotCount` 0 (the guard runs before the slot read), and no `user notified`,
      `notification rejected` or `notification failed` line for it; NotificationHistory `Count` 0 for it; and
      `SentLast24Hours` up on part 3's value by the number of `user notified` lines in part 4 (normally 1). The SES
      count is account-wide and may lag a few minutes, so the log and the empty history are the main evidence. Even
      if the guard failed, the sandbox would refuse the unverified `example.com` address, which would show as
      `notification rejected` and a `failed` item. Paste all three outputs.
      ```sh
      aws-vault exec tennis -- aws logs filter-log-events --log-group-name "$NOTIFIER_LOGS" --start-time "$START_MS" \
        --filter-pattern "$(printf '{ $.userId = "%s" }' "$G_SUB")" --query 'events[].message' --output text \
        --region eu-west-2 --no-cli-pager
      aws-vault exec tennis -- aws dynamodb query --table-name "$NH_TABLE" --key-condition-expression 'userId = :u' \
        --expression-attribute-values "$(jq -nc --arg u "$G_SUB" '{":u":{S:$u}}')" --select COUNT --query Count \
        --output text --region eu-west-2 --no-cli-pager
      aws-vault exec tennis -- aws sesv2 get-account --query 'SendQuota.SentLast24Hours' --region eu-west-2 --no-cli-pager
      ```
    - **Clean-up.** Deletes the guard user and its preferences; the SubscriptionSync REMOVE then deletes its row, so
      the last command prints `0` (S07 15.9). Expected: `delete-item` prints `$G_SUB`, `admin-delete-user` prints
      nothing. Keep the `winseyjro@googlemail.com` account: task 14.3 sends it another alert (R11.2). Pause its
      alerts in the SPA if you don't want alerts until then. The reopened slot needs nothing, since the worker
      rewrote it. Paste the three outputs.
      ```sh
      aws-vault exec tennis -- aws dynamodb delete-item --table-name "$UP_TABLE" --key "$(jq -nc --arg u "$G_SUB" '{userId:{S:$u}}')" \
        --return-values ALL_OLD --query 'Attributes.userId.S' --output text --region eu-west-2 --no-cli-pager
      aws-vault exec tennis -- aws cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$G" --region eu-west-2 --no-cli-pager
      sleep 60
      aws-vault exec tennis -- aws dynamodb query --table-name "$CS_TABLE" --index-name SubscriptionsByUser \
        --key-condition-expression 'userId = :u' --expression-attribute-values "$(jq -nc --arg u "$G_SUB" '{":u":{S:$u}}')" \
        --select COUNT --query Count --output text --region eu-west-2 --no-cli-pager
      unset GPW G_ID_TOKEN
      ```
  - **Result (2026-12-30):**
    - **Setup:** the API URL is `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com` (from `config.json`). The
      lookups returned the expected names: CourtAvailability
      `TennisDev-Stateful-DataTablesCourtAvailabilityDAB38167-1CWB5H68PYLM3`, CourtSubscription
      `…CourtSubscriptionC9E73F90-U50L5AW3WW0V`, NotificationHistory `…NotificationHistory5A18C1D8-L860K2KUJHII`,
      UserPreferences `…UserPreferencesE5A02176-1RJ7G1A2P49S6`, and the Notifier log group
      `TennisDev-App-NotificationEngineNotifierLogsFEC42BA7-IrgjrHeYU7e9`.
    - **R10.3 passes.**
      - `describe-user-pool`: `EmailConfiguration` is
        `{SourceArn: arn:aws:ses:eu-west-2:711801599713:identity/mail.dev.courtping.net, EmailSendingAccount: DEVELOPER, From: "CourtPing <no-reply@mail.dev.courtping.net>"}`
        (R1.1, R1.2). `EmailVerificationSubject` and `VerificationMessageTemplate.EmailSubject`/`EmailMessage` carry
        the R2 text, and `DefaultEmailOption` is `CONFIRM_WITH_CODE`. The missing spaces in the pasted output were
        terminal line wrap.
      - `iam get-role AWSServiceRoleForAmazonCognitoIdp`: `NoSuchEntity`. That is the wrong role, as in task 1:
        Cognito's SES role is `AWSServiceRoleForAmazonCognitoIdpEmailService`, trusted by
        `email.cognito-idp.amazonaws.com` and allowed `ses:SendEmail` and `ses:SendRawEmail`.
        `AWSServiceRoleForAmazonCognitoIdp` is for Pinpoint and app client secrets
        ([Using service-linked roles for Amazon Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/using-service-linked-roles.html)).
        This task, R10.3 and the design now name the right role.
      - `iam get-role AWSServiceRoleForAmazonCognitoIdpEmailService`: exists, `Path`
        `/aws-service-role/email.cognito-idp.amazonaws.com/`, `CreateDate` `2026-12-30T18:10:20+00:00` (created by
        task 9's Stateful deploy), `TrustedBy` `email.cognito-idp.amazonaws.com`.
    - **R10.4, partial.** You tested forgot-password on dev and the reset email arrived through SES. Its `From:`,
      `Subject:` and `Authentication-Results:` headers weren't pasted, and the sign-up email wasn't redone. The
      sign-up code uses the same pool `EmailConfiguration`.
    - **R10.5 and R10.6 not run:** you chose to move on (2026-12-30). Not verified on dev: the alert's
      `"CourtPing" <alerts@...>` From display name (D19's `ses:FromAddress` risk), the alert footer link, and the
      recipient guard. The unit and construct tests cover them (tasks 5 and 6). Task 14.3's alert to the verified
      address, after approval, is the first live check of the display name and footer; the D19 fallback applies there
      if SES refuses the display name.

- [x] 11. Deploy the budget (USER-RUN)
  - You run `aws-vault exec tennis -- npx cdk diff TennisAccount`, then `cdk deploy TennisAccount`
  - Confirm the budget in `aws budgets describe-budgets --account-id 711801599713` and that the three notifications
    exist; record the output
  - _Requirements: 8.4_
  - **Result (2026-12-30, R8.4 met):**
    - You deployed `TennisAccount`. The `cdk diff` and deploy output weren't pasted; the checks below were.
    - `describe-budgets`: one budget, `CostGuardrailsBudget58D809DD-eu-west-2-1798656364489-zkh9kPznnBe7`. The name
      is generated by CloudFormation, because the template sets no `BudgetName` (task 7.1). `BudgetType` `COST`,
      `TimeUnit` `MONTHLY`, `BudgetLimit` 6.0 USD (R8.1).
    - `describe-notifications-for-budget`: three notifications, `ACTUAL` `GREATER_THAN` 50.0, `ACTUAL`
      `GREATER_THAN` 80.0 and `FORECASTED` `GREATER_THAN` 100.0. This matches R8.2 and the design.
    - Subscribers not checked: `describe-notifications-for-budget` doesn't list them. To confirm the `EMAIL`
      subscriber `winseyjro@googlemail.com` (R8.2), run `aws budgets describe-subscribers-for-notification` for each
      notification, or check for the alert emails AWS should have sent when the notifications went into `ALARM`
      (below).
    - **Spend over the alert thresholds (open item, closed 2026-12-30).** Straight after the deploy, all three
      notifications show `NotificationState` `ALARM` and `InAlarmCount` 1. So the account's actual spend for
      December 2026 is already over 80% of $6 (over $4.80), and the forecast for the month is over $6. The budget is
      working as designed, so this isn't a failure of R8.
      - You ran `aws ce get-cost-and-usage` for 2026-12-01 to 2026-12-31, grouped by `SERVICE`. Amounts over $0.01:
        Amazon Registrar $17, Tax $3.55, Amazon Route 53 $0.50, Amazon DynamoDB $0.13, Amazon S3 $0.10, Amazon SES
        $0.01 (total $21.29).
      - **Cause:** the one-off yearly registration of `courtping.net` ($17) and its 20% VAT ($3.40 of the $3.55
        tax). Running costs (Route 53, DynamoDB, S3 and SES) are about $0.75 month to date, well under the £5 flag.
      - **Expected:** the alarms clear in January and fire again each December when the domain renews.
      - **For task 15:** note this in the cost notes and in the revised £5 flag in INFRASTRUCTURE.md, so a December
        alarm from the renewal isn't read as a running-cost problem.

- [x] 12. Prepare the account and request production access (USER-RUN)
  - If task 1 showed the suppression list without both reasons, run
    `aws-vault exec tennis -- aws sesv2 put-account-suppression-attributes --suppressed-reasons BOUNCE COMPLAINT --region eu-west-2`
    and paste `get-account`'s `SuppressionAttributes` (R9.2)
  - Read the use-case text in design.md "SES production access request" and edit anything that isn't true. Then run
    the command and paste its output (R9.1, R9.3)
  - _Requirements: 9.1–9.3_
  - **Result (2026-12-30):**
    - **R9.2:** the suppression step was skipped, because task 1 showed `SuppressedReasons` `[BOUNCE, COMPLAINT]`
      already set.
    - **R9.1 and R9.3:** you requested production access in the SES console (Account dashboard → Request production
      access), not with the `put-account-details` command in design.md. The submitted text wasn't pasted.
      - Before you submitted, the agent reviewed the use-case text in design.md "SES production access request"
        against the deployed state and found it accurate.
      - By your decision (2026-12-30), the request deliberately doesn't mention S14's welcome email, which stays a
        separate spec. If S14 ships, the account's use case will be slightly broader than the request described.
        S14's close-out should consider whether that matters (noted in S14 `tasks.md` task 13).
    - **Not captured:** the case ID and the pending status. Task 13 can capture them with
      `aws-vault exec tennis -- aws sesv2 get-account --region eu-west-2 --no-cli-pager --query '{ProductionAccessEnabled:ProductionAccessEnabled,Details:Details}'`
      (`Details.ReviewDetails.Status` and `Details.ReviewDetails.CaseId`).

- [x] 13. Record AWS's reply (USER-RUN)
  - When AWS replies, paste the decision, the date and the new `SendQuota` from `get-account` (R9.4)
  - If AWS asks for more detail, answer in the Support Center case and record what was asked
  - If it's finally refused, set dev's `authSenderAddress` to `null`, deploy `TennisDev-Stateful`, record the refusal
    as an S11 hand-off, and skip task 14 (R9.6)
  - _Requirements: 9.4, 9.6_
  - **Result (2026-12-30, R9.4 met):**
    - `sesv2 get-account` (eu-west-2): `ProductionAccessEnabled` true, `Details.ReviewDetails.Status` `GRANTED`,
      `CaseId` `179865530000469` (task 12 didn't capture the case ID; this is it). The decision was seen on
      2026-12-30, the same day as the request.
    - `SendQuota`: `Max24HourSend` 50000.0, `MaxSendRate` 14.0, `SentLast24Hours` 3.0. Before approval it was 200 a
      day at 1 a second (task 1).
    - Against design "Cost": the 50,000 a day matches its assumed "typical starting production quota of 50,000 emails
      a day", so the worst case stays about $150 a month (50,000 × 30 × $0.10 per 1,000) and the £5 flag stands as
      written. The design assumes no send rate; 14 a second doesn't change the monthly bound.
    - `Details`: `MailType` `TRANSACTIONAL`, `ContactLanguage` `EN`, `WebsiteURL` `https://courtping.net`. You
      entered the production URL in the console, not the design's `https://dev.courtping.net` (design "SES production
      access request", chosen because prod isn't live until S11). AWS granted access anyway, so nothing follows from
      it in S13.
    - AWS asked for no more detail, and R9.6 (refusal) doesn't apply. Task 14 goes ahead.

- [x] 14. After approval: empty dev's sandbox recipients
  - [x] 14.1 Write failing tests
    - `config.test.ts`: dev's `sandboxRecipients` is `[]` (replaces the S06 R10.14 case, noting S13 D17)
    - `EmailSending.test.ts` or `app.test.ts`: dev's send grant names only the identity and the configuration set
    - _Requirements: 9.5_
  - [x] 14.2 Empty the list
    - `config.ts`: dev's `sandboxRecipients: []`, and update the comment that says S11 does it
    - Regenerate snapshots: dev's App entry changes only in the Notifier's policy
    - Run `npm run verify`
    - _Requirements: 9.5_
  - [x] 14.3 Deploy and check (USER-RUN)
    - `cdk diff TennisDev-App` (policy only), then `cdk deploy TennisDev-App`
    - An alert to the verified address still sends (R11.2)
    - Also paste that alert's `From:` line (`CourtPing` display name) and footer link (`/alerts`), because R10.5 was
      skipped in task 10; if SES refuses the display name, apply D19
    - Sign up on dev with an address you can read that isn't SES-verified; paste that its code arrived (R10.7), then
      delete the account
    - _Requirements: 9.5, 10.7, 11.2_
    - **Result (2026-12-30, R11.2 met; R10.5 partly recorded; R10.7 not run):**
      - **Deploy not confirmed:** the `cdk diff` and `cdk deploy TennisDev-App` output for 14.2's policy change
        wasn't pasted. If the App wasn't redeployed, the deployed Notifier policy still lists
        `identity/winseyjro@googlemail.com`. That ARN is unused out of the sandbox, so it's harmless, but it differs
        from the repo until the next `cdk deploy TennisDev-App` removes it.
      - **First attempt sent nothing, as designed.** You flipped `tennis-court-outdoor` 2026-12-31 10:00 (19:08:24Z)
        and 11:00 (19:12:04Z) to available. Both times the stream handler logged `slot opened`, then
        `subscribers queued` with `keysQueried: 1, usersQueued: 0`, and every queue and DLQ stayed at 0. Your
        preferences (sub `86a2c2e4-e0e1-704c-cfc3-c753b59685fb`, saved 2026-12-30T18:30:32Z, after the 18:09 alert)
        cover Tue 19–21 and Thu 12–17 at `highbury-tennis`, `tufnell-park-tennis` and `tennis-court-outdoor`, so
        10:00 and 11:00 match nobody. The 21 CourtSubscription rows (3 courts × (2 + 5) hours) match the
        preferences exactly, so subscription sync is correct.
      - **R11.2 met:** a slot opened inside the Thursday 12:00–17:00 window, and the alert arrived ("it works"). The
        Notifier sends with SES out of the sandbox, and dev's recipient guard lets the verified address through.
      - **R10.5, partly recorded:** the `From:` line and footer weren't pasted, so the `CourtPing` display name and
        `/alerts` link aren't recorded verbatim. SES didn't refuse the send, so D19's fallback wasn't needed. The
        `ses:FromAddress` condition accepted the display name, which closes that item in design "Confirmed facts"
        (reworded to cite this task, not task 10).
      - **R10.7 not run:** sign-up with an address that isn't SES-verified wasn't tested, so it isn't verified on
        dev. Out of the sandbox, Cognito's SES sending has no recipient restriction, so it should work.
      - **Earlier alert, not S13's:** the 18:09 alert that day came from the bare `alerts@mail.dev.courtping.net`
        with the old "Tennis Court Notifier" sign-off. The pre-S13 Notifier sent it, before task 9's App deploy
        (about 18:12).

- [x] 15. Update docs and close out
  - INFRASTRUCTURE.md §6.2, §6.4, §6.5, §6.8, §7 and §11 as R12.1 lists, including the revised £5 flag from design
    "Cost" and the measured evidence from tasks 10, 11 and 14
  - DATA_MODEL.md: the Notifier as an AP-11 reader, and when it writes `failed` items (R12.2)
  - SPEC_IMPLEMENTATION_PLAN.md: S13 done with scope changes; S11 without production access, the dev guard, the cap
    and the rejection rule; S08 without the budget (R12.3)
  - S06 `requirements.md` R10.14 and S07 `requirements.md` R1.13: a note that S13 amends them (R12.4)
  - SPEC.md FR3 (R12.5)
  - Fold the design's decisions into the architecture docs, and check the steering needs no change
  - Run `npm run verify` and paste its summary here (R12.6)
  - Run `spec-reviewer` over the S13 changes and record its verdict
  - _Requirements: 12.1–12.6_
  - **Result (2026-12-30):**
    - **INFRASTRUCTURE.md (R12.1):** status header; §1 Email and Cost guardrails rows; §2 the S13 `StageConfig`
      fields, `BUDGET_ALERT_EMAIL` and dev's empty `sandboxRecipients`; §4 `CostGuardrails` in `AccountStack`; §6.2
      `email` and `userVerification` rows and "As built (S13)" (the `EmailConfiguration`, D2 to D8,
      `AWSServiceRoleForAmazonCognitoIdpEmailService` with its `CreateDate`, the dev check and its gap); §6.4 the
      failure-path bullet and "As built (S13)" (the two variables, the guard, the cap with the 39-email worst case,
      the rejection rule, the alert email changes, the dev check and its gaps); §6.5 Cognito as a second sender, the
      suppression list and production access (granted, case 179865530000469, 50,000 a day at 14 a second, console
      request with `https://courtping.net`, S14's welcome email left out); §6.8 "(verify)" closed and "As built
      (S13)" (logical ID, generated name, the day-one `ALARM` with the December 2026 figures, and the yearly December
      alarm); §7 the notifier row and "As built (S13)"; §9 the Budget row; §10 the `TennisAccount` deploy row, a
      "Where to run what" note (`cdk diff`/`deploy` and the infrastructure Jest command from `infrastructure/`,
      `--no-cli-pager`), and "Deploy notes (S13)" with every gap; §11 the Cognito, SES, Budgets and Total rows, the
      domain registration note, the S06 flag's status, "Auth email and SES production access (S13)", the revised £5
      flag from design "Cost" with the measured quota and spend, and the "Things that would break" bullets; §12
      items 9 and 14 settled; §13 sources; §14 item 1.
    - **DATA_MODEL.md (R12.2):** status; §2 rows AP-08 and AP-11 (the notifier as a second AP-11 caller); §3.4 the
      notifier as an AP-11 reader, `deliveryStatus` `failed` and no `sesMessageId` on it; §4 the notifier's outcome
      table (`recipient-not-allowed`, `daily-cap`, `notification rejected`), the guard after AP-05, the cap after
      AP-07, when a `failed` item is written (only for `MessageRejected`, before any retry; never for other errors or
      a suppressed address), the AP-08 diagram, and AP-11's second reader.
    - **SOFTWARE_ARCHITECTURE.md** (the design's decisions folded in): status; §5.1 the `NotifyUser` row, its S13
      behaviour, the composition and `EmailComposer`'s footer; §5.2 `PermanentEmailRejection`; §6.1 the notifier's
      env; §7 the handler's `failed` outcome and the log table; §8 `SesEmailSender`'s display name and
      classification. **FRONTEND.md:** S10's email-link hand-off notes the `/alerts` link.
    - **SPEC_IMPLEMENTATION_PLAN.md (R12.3):** §1 a note that S13 built the budget; S06's S11 hand-off notes that
      S13 did (b) to (d); S08 without the budget (Implements, Scope, Must not change, Key criteria, Deploy); S11
      without production access, plus "Moved out (S13)" and "Hand-offs from S13" rows; S13 marked **Done, with known
      gaps**, with a Scope changes row (scope from S08 and S11, the cap of 20, the CourtPing copy, the R10.2
      rewording, the narrowed dependency, the role name, the console request, the budget region and alarms, the
      evidence gaps a to f, `spec-reviewer`, existing tests that change, hand-offs); §4 the S13 size row.
    - **R12.4:** S06 `requirements.md` R10.14 and S07 `requirements.md` R1.13 each end with an "Amended by S13" note.
    - **R12.5:** root `SPEC.md` FR3 gained two lines: account emails from `no-reply@mail.courtping.net`, and alerts
      capped at 20 per user in any 24 hours. Nothing else in `SPEC.md` changed. Root `ARCHITECTURE.md` is unchanged:
      it describes the legacy system, and S07 D4's precedent leaves it for S00's rewrite (README.md already says so).
    - **README.md** (workspace rule): repository status, the tree (`config.ts` fields, `CostGuardrails.ts`), the
      deploy section (`cdk` commands from `infrastructure/`, `--no-cli-pager`, the `TennisAccount` commands, the
      budget and its December alerts), the Notifications section (allow-list instead of the sandbox, the cap, the
      rejection rule, the CourtPing senders, the `notification rejected` log filter), and Costs (the revised £5 flag
      and December 2026's measured spend).
    - **S13 spec files:** requirements.md R10.2 and design.md "Deploy and evidence" step 1 reworded as agreed
      ("only the Notifier's environment, the code of the functions that bundle `backend/src/config/env.ts`, and,
      after R9.5, the Notifier's policy"); design.md D19 (the display name was accepted on 14.3's alert), D9 (task
      9's diff, not task 10), the "Not yet confirmed" list (now "Confirmed during the run", with the one item left
      for S11) and the status line. `infrastructure/test/app.test.ts`: the comment above `BUDGET_LOGICAL_ID` no longer
      describes the temporary pattern (comment only).
    - **Steering:** `.kiro/steering/product.md` needs no change. S13 keeps every resource in eu-west-2 (the budget
      included, which the region rule allows), uses the `aws-vault exec tennis --` prefix in every documented
      command, adds tests for the new logic, and flags the email cost against £5 (§11's revised flag).
    - **`npm run verify` (R12.6)**, from the repo root, after the doc edits:
      ```
      Verify summary:
        PASS  typecheck                9.3s
        PASS  lint                    12.2s
        PASS  layer-rules              0.9s
        PASS  unit                    40.6s
        PASS  frontend-build           5.4s
        PASS  integration              8.3s
        PASS  infrastructure-tests    45.1s
        PASS  synth                   10.8s
        PASS  audit                    3.3s
      All 9 steps passed.
      ```
      Jest totals, from an identical run a few minutes earlier on the same code (that run was cut off by a tool
      timeout in its synth step, after every test step had passed; the background run's buffer kept only the
      summary): unit and frontend 213 suites, 3,352 tests, coverage `100 | 99.7 | 100 | 100`; frontend-build 3
      suites, 43 tests; integration 9 suites, 126 tests; infrastructure 23 suites, 2,348 tests, 7 snapshots. The
      audit step allows only the existing parse5 exception (GHSA-wp8c-jm64-5g84).
    - **`spec-reviewer`: not run.** It is the Kiro agent planned in S00 (AGENTIC_WORKFLOW.md §4: read-only, replies
      `PASS` or `NEEDS_CHANGES`), and S00 hasn't built it: there is no `.kiro/agents/` in the repository or in
      `~/.kiro/agents/`, and no npm script or repo script by that name. As in S03 and S04, the exit criterion falls
      back to your review of the uncommitted diff. No verdict is recorded.
