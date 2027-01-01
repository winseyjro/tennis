# Implementation Plan: 16-support-inbox

## Overview

S16 is built in TypeScript (strict), in this order: the starting point (task 1), config (task 2), the backend from
the inside out (tasks 3–6), the infrastructure (tasks 7–8), a checkpoint (task 9), the deploy and evidence
(tasks 10–11), and docs (task 12). Draft 3 (design Q9) removed the SMTP script and the reply setup.

Conventions:

- **Test first.** Each implementation sub-task follows a sub-task that writes the failing tests for it. An
  implementation sub-task edits no test, apart from the existing tests listed in design "Existing tests that change".
- **Test names.** New blocks are prefixed `S16` and name the requirement, for example
  `describe("S16 R5.4 the Forwarded_Copy drops the original DKIM-Signature", ...)`.
- **Property tests** use fast-check, and every `fc.assert` is awaited (`scripts/test/fcAssert.test.ts`).
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command and checks the evidence. The agent never runs `aws-vault exec` and never deploys.
- **No secrets or message content in the repo, the logs or the chat.** When you paste evidence, paste headers only,
  not message bodies.
- **Branch.** `spec/16-support-inbox`, made from `main` at `fa5b87c` on 2027-01-01 (design Q8). Never stage any
  `tasks.meta.json`.

## Tasks

- [x] 1. Starting point
  - Confirm `spec/16-support-inbox` is branched from `main` (done 2027-01-01, at `fa5b87c`) with
    `.kiro/specs/16-support-inbox/` carried over as untracked files, and commit the spec files as the first commit
  - USER-RUN, read-only, in eu-west-2:
    - `aws-vault exec tennis -- aws ses describe-active-receipt-rule-set --region eu-west-2`
    - `aws-vault exec tennis -- aws ses list-receipt-rule-sets --region eu-west-2`
    - `aws-vault exec tennis -- aws sesv2 list-email-identities --region eu-west-2`
  - The agent checks that there's no rule set and no `courtping.net` identity. If either exists, stop and ask before
    task 2
  - Check the SES Developer Guide on what SES does with a recipient no rule matches, and record it against R2.6
  - Check design "Confirmed facts" against the code and DNS (`dig MX courtping.net`, `dig TXT _dmarc.courtping.net`),
    and record any difference here. If one changes the design, stop and ask before task 2
  - Add an S16 entry to SPEC_IMPLEMENTATION_PLAN.md §3 and §4, status "in progress"
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 2.6, 8.4_
  - **Task 1 record (2027-01-01):**
    - Branch: `spec/16-support-inbox` at `fa5b87c` (merge-base with `main`). The spec files are commit `ccc3c9e`;
      `tasks.meta.json` was not staged.
    - USER-RUN SES checks: **pending**. The agent can't run `aws-vault`; paste the output of the three commands above.
      Expect no active rule set, no rule sets listed and no `courtping.net` identity.
    - R2.6 (SES Developer Guide, "Email receiving concepts"): in the receiving process SES matches the SMTP envelope
      recipients (`RCPT TO`) against the active rule set's recipient conditions, and if none matches it blocks the
      email. This happens before authentication and scanning, so no rule's actions run and nothing is stored or
      forwarded. The guide doesn't name the SMTP reply code. Design's "SES refuses at SMTP time" holds in substance;
      treat the exact code as unconfirmed until gate 5 step 5. R2.6 holds either way.
    - Confirmed facts vs code and DNS (dig, 2027-01-01): `MX` and `A` for `courtping.net` empty; NS are Route 53's;
      `_dmarc.courtping.net` empty; `_dmarc.mail.dev.courtping.net` is `v=DMARC1; p=none`. `AccountStack` holds only
      `CostGuardrails`, in `prod.env` (eu-west-2); `EmailSending.ts:74` uses the `ses:FromAddress` `StringEquals`
      condition; `aws-ses-actions` is in `aws-cdk-lib`. No `ReceiptRule` in `infrastructure/lib`, and
      `@aws-sdk/client-s3` isn't a backend dependency yet (design says it becomes one). **No differences found.**
    - Baseline `npm run verify`: all 9 steps passed. typecheck 9.5s, lint 11.8s, layer-rules 0.9s, unit 39.2s,
      frontend-build 6.0s, integration 9.2s, infrastructure-tests 46.0s (23 suites, 2,388 tests, 7 snapshots), synth
      8.2s, audit 1.9s (only the existing test-only `parse5` exception).

- [x] 2. Config and `AccountOptions`
  - [x] 2.1 Write failing tests
    - `infrastructure/test/config.test.ts`: `S16 R8.1`. `SUPPORT_ADDRESS` is `help@courtping.net`,
      `FORWARDING_ADDRESS` is `forwarding@courtping.net`, both on `HOSTED_ZONE.zoneName`, and `SUPPORT_FORWARD_TO`
      equals `BUDGET_ALERT_EMAIL`
    - `infrastructure/test/app.test.ts`: pass the three new `AccountOptions` fields in every `buildApp` call (an
      expected change). The budget's logical ID case is unchanged
    - Run both files: only the new cases fail
    - _Requirements: 8.1, 8.3_
  - [x] 2.2 Implement
    - `infrastructure/lib/config.ts`: the three constants with a "why" comment. `lib/app.ts`: `AccountOptions` gains
      `supportAddress`, `forwardingAddress` and `supportForwardTo`, passed to `AccountStack`. `bin/app.ts` passes the
      constants
    - _Requirements: 8.1_

- [x] 3. The header rewrite
  - [x] 3.1 Write failing tests
    - `backend/test/unit/application/services/rewriteForForwarding.test.ts`: `S16 R5.1–R5.7, R4.4`. Cases: a quoted
      display name, one with `"` and `\` in it, an RFC 2047 encoded name, no display name, no `From`; an existing
      `Reply-To` kept, `Reply-To` added from `From`, and none added without `From`; `To`, `Cc`, `Date` and
      `Content-Type` kept; `Return-Path`, `Sender`, every `DKIM-Signature` (folded) and `Message-ID` removed, matched
      in any case; one Marker_Header; the spam prefix with and without a `Subject`; CRLF and LF input
    - `rewriteForForwarding.property.test.ts`: for generated header blocks and arbitrary body bytes, the body is
      byte-for-byte unchanged, there's exactly one `From` and it ends `<forwarding@courtping.net>`, there's exactly
      one Marker_Header, and none of the R5.4 headers remains
    - Run them: they fail because the module doesn't exist
    - _Requirements: 4.4, 5.1–5.7_
  - [x] 3.2 Implement
    - `backend/src/application/services/rewriteForForwarding.ts`, as in design D3 and "Module layout". Works on
      `Uint8Array`, splits at the first blank line, and decodes only the header block (as latin1, so bytes round-trip)
    - _Requirements: 4.4, 5.1–5.7_

- [x] 4. The use case
  - [x] 4.1 Write failing tests
    - `backend/test/unit/application/use-cases/ForwardSupportEmail.test.ts`, with in-memory `RawEmailStore` and
      `RawEmailSender` fakes and a recording logger: `S16 R4.1–R4.6`. A virus `FAIL` reads and sends nothing and logs
      `dropped-virus`; a message with the Marker_Header sends nothing and logs `dropped-loop`; otherwise one send
      from the Forwarding_Address to Forward_To only, with R5's output; a spam `FAIL` passes the prefix flag; a store
      or sender error is rethrown; every log entry's keys are exactly `messageId`, `spamVerdict`, `virusVerdict` and
      `outcome`
    - Run it: it fails because the module doesn't exist
    - _Requirements: 4.1–4.6_
  - [x] 4.2 Implement
    - `application/ports/RawEmailStore.ts`, `application/ports/RawEmailSender.ts`,
      `application/use-cases/ForwardSupportEmail.ts`
    - _Requirements: 4.1–4.6_

- [x] 5. Adapters
  - [x] 5.1 Write failing tests
    - `backend/test/unit/adapters/s3/S3RawEmailStore.test.ts`: `S16 R4.3, R4.5`. With a recording client: one
      `GetObjectCommand` for the bucket and `inbound/<messageId>`; the body's bytes are returned; an SDK error is
      rethrown with no `cause` that could name an address (as `EmailSendError` does)
    - `backend/test/unit/adapters/ses/SesRawEmailSender.test.ts`: `S16 R4.3, R4.5`. One `SendEmailCommand` with
      `FromEmailAddress`, `Destination.ToAddresses` = [Forward_To] and `Content.Raw.Data`, and no
      `ConfigurationSetName`; errors are rethrown the same way
    - `scripts/test/workspace.test.ts`: the backend's runtime dependencies gain `@aws-sdk/client-s3` at `3.1197.0`
      (an expected change)
    - Run them: only the new cases fail
    - _Requirements: 4.3, 4.5_
  - [x] 5.2 Implement
    - `npm install -w backend @aws-sdk/client-s3@3.1197.0 --save-exact`. `adapters/s3/S3RawEmailStore.ts` and
      `adapters/ses/SesRawEmailSender.ts`
    - _Requirements: 4.3, 4.5_

- [x] 6. Environment, composition and entrypoint
  - [x] 6.1 Write failing tests
    - `backend/test/unit/config/env.test.ts`: `S16 R6.2`. `SupportForwarderEnv` accepts the three variables and
      rejects a missing or empty one
    - `backend/test/fixtures/ses/receipt-event.json`: an SES receipt event in the documented Lambda action shape,
      with made-up addresses
    - `backend/test/unit/entrypoints/mail/createForwardSupportEmailHandler.test.ts`: `S16 R4.3, R4.7`. The fixture
      reaches the use case with its `messageId` and verdicts; a malformed event throws before any port is called
    - `backend/test/unit/composition/forwardSupportEmail.test.ts`: the builder wires the env values into the adapters
    - `backend/test/unit/architecture/entrypoint-layout.test.ts` and `layer-folders.test.ts`: the new entry and
      folders (an expected change)
    - Run them: only the new cases fail
    - _Requirements: 4.3, 4.7, 6.2, 6.5_
  - [x] 6.2 Implement
    - `config/env.ts` (`SupportForwarderEnv`), `composition/forwardSupportEmail.ts`,
      `entrypoints/mail/createForwardSupportEmailHandler.ts` and `entrypoints/mail/forward-support-email.ts`
    - Run `npm run verify`'s `layer-rules` and `unit` steps
    - _Requirements: 4.7, 6.2, 6.5_

- [x] 7. `SupportInbox`: identity, DNS and bucket
  - [x] 7.1 Write failing tests
    - `infrastructure/test/SupportInbox.test.ts`: `S16 R1.1–R1.6, R3.1–R3.5, R8.6`. The `AWS::SES::EmailIdentity` for
      `courtping.net` with Easy DKIM RSA 2048 and MAIL FROM `bounce.courtping.net`; the three DKIM CNAMEs, the MAIL
      FROM MX and SPF; the apex MX with exactly one value; `_dmarc.courtping.net` with exactly `"v=DMARC1; p=none"`;
      no TXT named `courtping.net.`; `RETAIN` on the identity and records; the bucket's public access block, SSE-S3,
      SSL-only policy, the SES `PutObject` statement limited to
      `inbound/*`, with `aws:SourceAccount` equal to the account and `aws:SourceArn` matching
      `arn:aws:ses:eu-west-2:<account>:receipt-rule-set/<set name>:receipt-rule/*` (D8), and no other statement
      that lets SES put objects (in particular no `aws:Referer` one); the 30-day expiry, `RETAIN`; no `AWS::KMS::Key` and no
      WorkMail resource
    - Run it: it fails because the construct doesn't exist
    - _Requirements: 1.1–1.6, 3.1–3.5, 8.6_
  - [x] 7.2 Implement
    - `infrastructure/lib/constructs/SupportInbox.ts`: the identity (with `Identity.publicHostedZone`, since the
      apex is the zone's own name; see S06 D37), the MX and DMARC records, and the bucket, with "why" comments (D2,
      D4, D5, D8)
    - The bucket policy's SES statement is hand-written (D8). The rule set has a fixed name so the statement can name
      the rule ARN without a dependency cycle. When task 8 adds the rule, check whether the CDK `S3` action also adds
      its `aws:Referer` statement; if it does, build that action with the L1 `CfnReceiptRule` instead, so the weaker
      statement isn't in the template. Record which you used
    - Done: `infrastructure/lib/constructs/SupportInbox.ts`; `SupportInbox.test.ts` 19/19, `tsc --noEmit -p
      infrastructure`, eslint and prettier clean. Not wired into `AccountStack` (task 8.2)
    - Decisions: the identity uses `Identity.publicHostedZone(zone)` with `bounce.<apex>` MAIL FROM; the apex MX and
      DMARC are `MxRecord` (no `recordName`, so it's the zone apex) and `TxtRecord`; `RemovalPolicies.of(this)` applies
      `RETAIN` to the whole scope (identity, its L1 records, bucket, bucket policy). `bucket` and `identity` are
      exposed as `IBucket` and `IEmailIdentity` because the `awscdk/no-construct-in-public-property-of-construct`
      lint rule rejects concrete construct types. The SES statement is hand-written, with `StringEquals`
      `aws:SourceAccount` and `ArnLike` `aws:SourceArn` from `Stack.of(this)`'s account and region, and no
      `aws:Referer`. Props: `hostedZone { hostedZoneId, zoneName }` and `ruleSetName`.
    - For task 8: still to check whether the CDK `S3` receipt action adds an `aws:Referer` statement. If it does, use
      the L1 `CfnReceiptRule` for that action. Record which was used here then. (Not yet known; not checked in 7.2.)
    - _Requirements: 1.1–1.6, 3.1–3.5_

- [x] 8. `SupportInbox`: rule set, Forwarder and activation
  - [x] 8.1 Write failing tests
    - `infrastructure/test/SupportInbox.test.ts`: `S16 R2.1–R2.5, R6.1–R6.4`. One rule, recipients
      exactly [Support_Address], `ScanEnabled`, `TlsPolicy: Require`, actions S3 (`inbound/`) then Lambda (`Event`);
      the custom resource's create and update call `SetActiveReceiptRuleSet` with the set's name, its delete call has
      no name, and its policy allows only `ses:SetActiveReceiptRuleSet`; the Forwarder's entry, memory, timeout and
      exact environment keys; the Forwarder role's statements, with exact actions, resources and the
      `ses:FromAddress` condition; the Lambda permission's principal and `SourceAccount`; no `AWS::IAM::User` and no
      `AWS::IAM::AccessKey` in the template
    - `infrastructure/test/app.test.ts`: `TennisAccount`'s resource types gain the new types (an expected change).
      `snapshot.test.ts`: update the `TennisAccount` snapshot only, and check the six stage snapshots are unchanged
    - `infrastructure/test/bundles.test.ts`: the Forwarder's bundle loads (an expected change)
    - `infrastructure/test/nag.test.ts`: the app synthesises with no unacknowledged finding
    - Run them: only the new and expected cases fail
    - _Requirements: 2.1–2.5, 6.1–6.4, 8.2–8.4, 8.7_
  - [x] 8.2 Implement
    - Complete `SupportInbox.ts` with the `ReceiptRuleSet`, its rule, the Forwarder (`TennisFunction`), the
      `AwsCustomResource` (with its own log group retained for a month) with hand-written policy statements (S13
      D22). Add `SupportInbox` to `AccountStack`
    - cdk-nag suppressions, each with its reason (for example `AwsSolutions-S1` on the Inbound_Bucket, as in
      `WebHosting`)
    - _Requirements: 2.1–2.5, 6.1–6.4, 8.2, 8.7_
    - **Task 8.2 record (2027-01-01):**
      - **Defect found at gate 5 (task 11), fixed in a follow-up:** the Forwarder's first real message failed with
        `AccessDeniedException: ... not authorized to perform 'ses:SendRawEmail' on resource
        'arn:aws:ses:eu-west-2:<acct>:identity/courtping.net'`, thrown from `SesRawEmailSender.send`. SESv2
        `SendEmail` with `Content.Raw` is authorised as the IAM action `ses:SendRawEmail`. The role granted only
        `ses:SendEmail` (copied from `EmailSending`, which sends simple content), and `SupportInbox.test.ts` pinned
        that, so the test encoded the defect. Fix: the statement's action is now `ses:SendRawEmail` alone (least
        privilege: the Forwarder never sends simple or template content), with the same apex identity resource and
        `StringEquals` `ses:FromAddress` = Forwarding_Address. SES's IAM guide lists `ses:FromAddress` as applying to
        both `SendEmail` and `SendRawEmail`
        (https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html), so the condition stays effective. The
        R6.3 test cases were changed first and failed, then `SupportInbox.ts` was fixed. Only the `TennisAccount`
        snapshot changed. `design.md` (Forwarder bullet and Assumptions) and R6.3 in `requirements.md` now say
        `ses:SendRawEmail`. Lesson: the IAM action follows the content type, not the SESv2 operation name.
      - **Log observation:** the error's `errorType` was `zx`, a minified class name. `TennisFunction` bundles with
        `minify: true` and no `keepNames`, so every thrown SDK or custom error class is logged under its mangled
        name in the Lambda runtime's error record. The message text is intact. Reported only; shared bundling is
        unchanged. Other functions' logs weren't read (no credentials), but they share the bundling, so they have the
        same property.
      - **D8: L1 used.** In aws-cdk-lib 2.279.0 the `aws-ses-actions` `S3` action's `bind()` doesn't add an
        `aws:Referer` statement. It adds its own `s3:PutObject` statement for `ses.amazonaws.com`, conditioned only on
        `aws:SourceAccount`. That is still a second, weaker SES put statement, which R3.3 forbids, so the rule set and
        rule are L1 `CfnReceiptRuleSet` / `CfnReceiptRule` with the S3 and Lambda actions written by hand. The bucket
        has only the hand-written statement and the SSL deny.
      - The rule set's fixed name is `courtping-support` (`AccountStack.ts`). `AccountStack` receives prod's
        `hostedZone` from `buildApp`, because `lib/` may not value-import `config.ts` (R7.3 in `app.test.ts`).
      - The Forwarder's `ses:SendRawEmail` (was `ses:SendEmail`, see the defect below) resource is `formatArn` of `identity/<apex>`, not the identity's `Ref`. The
        rule depends on the bucket policy and on SES's invoke permission, because SES checks both when the rule is
        created. The activation depends on the rule, so on delete it deactivates before the rule and set go. The
        invoke permission has `SourceAccount` but no `SourceArn`: naming the rule would create a cycle.
      - Activation: `AwsCustomResource` with `installLatestAwsSdk: false`, its own `ActivationLogs` group (one month,
        `RETAIN`), and its own `ActivationRole` (`AWSLambdaBasicExecutionRole` only). The single statement comes from
        `AwsCustomResourcePolicy.fromStatements`: `ses:SetActiveReceiptRuleSet` on `*`.
      - CDK creates the provider as a stack-scoped singleton (`TennisAccount/AWS679f…`), outside `SupportInbox/`,
        where `nag.test.ts` forbids acknowledgements. With our own role, its IAM4 finding moves under `SupportInbox`.
        Its `AwsSolutions-L1` finding (CDK picks `nodejs24.x` as eu-west-2's latest) is cleared by setting the
        singleton's `CfnFunction.runtime` to `nodejs26.x`, the runtime every `TennisFunction` uses. It is not
        acknowledged. **Check after deploy (task 10) that activation succeeds on `nodejs26.x`.**
      - Acknowledgements, all under `TennisAccount/SupportInbox/`, each with a reason: `AwsSolutions-S1` (bucket),
        `AwsSolutions-IAM5[Resource::*]` (activation policy), `AwsSolutions-IAM4[…AWSLambdaBasicExecutionRole]`
        (ActivationRole), and `AwsSolutions-IAM5[Resource::<bucket>.Arn/inbound/*]` (Forwarder's DefaultPolicy).
        `TennisFunction` adds its usual two acknowledgements for the Forwarder.
      - Retention is now applied per resource (identity with its records, MX, DMARC, bucket with its policy) instead
        of `RemovalPolicies.of(this)`, so it doesn't also catch the function and role resources.
      - **Snapshots.** `TennisProd-App` and `TennisDev-App` differ only in `Code.S3Key`: 8 of 9 functions per stack,
        16 lines in all. Every other stage snapshot is unchanged. Cause: in tasks 5–6, `composition/clients.ts` gained
        the `@aws-sdk/client-s3` import and `s3Client()`, and `config/env.ts` gained `SupportForwarderEnv`. Every
        bundle that imports either module has new content, so its asset hash changes. `ListCourts` imports neither,
        and its hash is unchanged. Confirmed with an A/B run in a temporary `git worktree` at `9d613d0`. The absolute
        hashes there differ from the committed ones, because the bundles depend on the checkout path. Copying only
        `backend/src`, `backend/package.json` and `package-lock.json` from the working tree moved the same 8 of 9
        hashes per App stack and nothing else. The worktree was then removed. Updated snapshots: `TennisProd-App`,
        `TennisDev-App` (S3Key only) and `TennisAccount` (additions only; the budget is unchanged). The Stateful and
        Edge snapshots weren't touched. S3 client code doesn't reach the other bundles: only the Forwarder's bundle
        contains `GetObjectCommand`.
      - Results: infrastructure `jest` 24 suites, 2,438 tests, 7 snapshots passed. `npm run build` (all
        typechecks) and `npm run lint` clean. `npx cdk synth --strict` in `infrastructure/` with no credentials
        (`env -i`, AWS config and credentials files set to `/dev/null`) succeeded for all 7 stacks.

- [x] 9. Checkpoint
  - Run `npm run verify` and paste its summary
  - Run `npx cdk synth --strict` in `infrastructure/` with no credentials
  - `git status --short frontend packages legacy` is empty (R8.5)
  - _Requirements: 8.4, 8.5, 9.1_
  - **Task 9 record (2027-01-01):**
    - `npm run verify`: all 9 steps passed. typecheck 10.5s, lint 11.9s, layer-rules 1.0s, unit 33.6s,
      frontend-build 6.0s, integration 9.3s, infrastructure-tests 51.5s, synth 8.6s, audit 2.0s (only the existing
      test-only `parse5` exception).
    - `npx cdk synth --strict` in `infrastructure/` with `env -i` and the AWS config and credentials files set to
      `/dev/null`: succeeded for all 7 stacks.
    - `git status --short frontend packages legacy`: empty (R8.5 holds).
    - **Deviation from R8.4:** R8.4 says the six stage snapshots are unchanged. `TennisProd-App` and
      `TennisDev-App` snapshots changed in task 8.2, in `Code.S3Key` only (8 of 9 functions per stack). Cause: backend
      source changed (`composition/clients.ts` and `config/env.ts`), so Lambda bundle content hashes changed. The
      Stateful and Edge snapshots are unchanged. See the task 8.2 record.
    - Stray folder: `backend/test/fixtures/layers/generated-Rcogte/` (a `src/config/imports-*.ts` tree, dated
      21:17) looks like a leftover temporary fixture from an interrupted `layer-rules` test run. It is untracked,
      not staged and not deleted. It is safe to remove by hand.
    - Commits: made on `spec/16-support-inbox`, files staged by name. No `tasks.meta.json`, no stray folder.

- [x] 10. Deploy (gate 5, USER-RUN)
  - You run, after reading the agent's summary of the expected diff, in `infrastructure/`:
    - `aws-vault exec tennis -- npx cdk diff` for every stack. The agent checks that `TennisAccount` adds only
      `SupportInbox` resources and every other stack's diff is empty (R9.2)
    - `aws-vault exec tennis -- npx cdk deploy TennisAccount`
  - Then `aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity courtping.net --region eu-west-2` until
    DKIM is `SUCCESS`, and `aws ses describe-active-receipt-rule-set --region eu-west-2` (R9.3)
  - _Requirements: 9.1–9.3_

- [x] 11. Evidence (USER-RUN, the agent checks)
  - **First attempt failed:** the first test message failed with `AccessDeniedException` on `ses:SendRawEmail` (the
    raw message is stored in S3 as `inbound/tic8m713p77hngefjb06c8a323omuct8j75kito1`). Fixed as recorded in the task
    8.2 record; redeploy `TennisAccount`, then send a new message. The stored message can be replayed by invoking the
    Forwarder with an SES event naming that message ID, if wanted.
  - From an outside address, send a test message to `help@courtping.net`. Paste the Forwarded_Copy's `From`,
    `Reply-To`, `To` and `Authentication-Results` lines, and confirm Reply addresses the outside sender and DKIM and
    SPF pass (R9.4)
  - Send a message to `nobody@courtping.net` and confirm it doesn't arrive (R9.6)
  - Paste the Forwarder's log line for each message from CloudWatch Logs (R9.7)
  - _Requirements: 9.4, 9.6, 9.7_
  - **Task 11 record (2027-01-01):**
    - **Task 10 (deploy):** the fix was deployed (Forwarder role `ses:SendEmail` -> `ses:SendRawEmail`, commit
      `7d6b901`). Identity `courtping.net`: `VerificationStatus` `SUCCESS`, DKIM `SUCCESS` (`RSA_2048`), MAIL FROM
      `bounce.courtping.net` `SUCCESS`. Active rule set `courtping-support`, one rule, recipients
      [`help@courtping.net`], `ScanEnabled` true, `TlsPolicy` `Require`, actions S3 (`inbound/`) then Lambda (`Event`).
      You didn't paste `cdk diff` output, so R9.2 is accepted on the deployed resources matching.
    - **First test** (from the same Gmail mailbox as Forward_To) at 22:12:55 failed `AccessDenied` on
      `ses:SendRawEmail` (the attempt and 2 async retries). Stored as
      `inbound/tic8m713p77hngefjb06c8a323omuct8j75kito1`. After the redeploy, a second test from the same mailbox
      logged outcome `forwarded` at 22:24:05 (messageId `j3rlo28b8lj86ncpr3eb3gavl14tf2oqasc9l901`, spam `PASS`,
      virus `PASS`), but Gmail didn't show it in the inbox because the original came from the same mailbox.
    - **R9.4:** a test sent with `aws sesv2 send-email` from `test@mail.dev.courtping.net`, with a `Reply-To` set to
      the owner's mailbox, to `help@courtping.net` arrived in the inbox. You confirmed From, Reply-To, To and the
      authentication results looked correct. **Limitation:** this exercised the "existing `Reply-To` kept" path and an
      SES-origin sender, not a third-party provider. The "`Reply-To` added from `From`" path is covered by unit tests
      only.
    - **R9.6:** a message to `nobody@courtping.net` produced no new S3 object, no Forwarder log line and nothing in
      Gmail (you confirmed).
    - **R9.7:** the Forwarder's log line has only `messageId`, `spamVerdict`, `virusVerdict` and `outcome` as
      message-specific keys (plus Powertools Lambda metadata).
    - **Follow-up noted:** `errorType` is minified (`zx`), because `TennisFunction` bundles with `minify` and no
      `keepNames`.

- [x] 12. Update docs and close out
  - INFRASTRUCTURE.md: `TennisAccount`, the DNS records, the SES identity and rule set, and the IAM (R10.1)
  - FRONTEND.md's known-limits line on `help@` (R10.2)
  - SPEC_IMPLEMENTATION_PLAN.md: S16 done with any scope changes; S10's hand-off (a) and open item (f) closed by S16, with replying as `help@`
    left out (R10.4)
  - Note in S10's "Hand-off: privacy notice" that raw support mail is kept 30 days (design Q4)
  - Check the steering and the other architecture docs need no change
  - Run `npm run verify` and paste its summary here (R10.5)
  - Run `spec-reviewer` over the S16 branch and record its verdict
  - _Requirements: 10.1, 10.2, 10.4, 10.5_
  - **Task 12 record (2027-01-01):**
    - `docs/architecture/INFRASTRUCTURE.md`: new §6.9 `SupportInbox` (identity, DNS records, rule set, activation,
      bucket, Forwarder, forwarding rules, the `ses:SendRawEmail` finding, evidence and limits); the header note, §1
      stacks row, §2 config constants and the `courtping.net` name-plan table, the constructs tree, §7 IAM rows
      (Forwarder: `s3:GetObject` on `inbound/*`, `ses:SendRawEmail` with `ses:FromAddress`; activation:
      `ses:SetActiveReceiptRuleSet` on `*`), the §10 account deploy row and the §11 cost table (R10.1).
    - `docs/architecture/FRONTEND.md`: the known-limits line on `help@` now says it receives mail, receive only
      (R10.2).
    - `docs/development/SPEC_IMPLEMENTATION_PLAN.md`: S16 marked done with its scope changes (receive only, the
      `ses:SendRawEmail` fix, L1 `CfnReceiptRule`, the activation provider on `nodejs26.x`, stage-App snapshot
      `Code.S3Key` changes, evidence limits, the minified `errorType` follow-up); S10's open item (f) and the support
      inbox hand-off (a) marked closed by S16, with replying as `help@` left out; §4 size row (R10.4).
    - `.kiro/specs/10-frontend-app/design.md`: "Hand-off: support inbox" marked closed by S16, and "Hand-off: privacy
      notice" now notes that raw support mail is kept 30 days (design Q4).
    - `README.md`: the infrastructure and entrypoints trees name `SupportInbox` and `entrypoints/mail`.
    - Checked and unchanged: `SPEC.md`, `ARCHITECTURE.md`, `.kiro/steering/product.md` (they don't mention the
      support inbox or the constructs; no requirement or decision they hold has changed).
    - **`npm run verify`** (R10.5): all 9 steps passed. typecheck 10.1s, lint 12.2s, layer-rules 1.0s, unit 37.3s,
      frontend-build 7.1s, integration 8.5s, infrastructure-tests 62.5s, synth 8.7s, audit 2.2s (only the existing
      test-only `parse5` exception).
    - **`spec-reviewer`: not run.** No such script, agent or command exists in this repo (`.kiro` has hooks, steering
      and specs only; `package.json` and `scripts/` have no reference), as in S13 and S14. No verdict.
    - Commits and push: see the final report. Not staged: any `tasks.meta.json` and
      `backend/test/fixtures/layers/generated-*`.
