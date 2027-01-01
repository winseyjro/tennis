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

- [-] 1. Starting point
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

- [ ] 2. Config and `AccountOptions`
  - [~] 2.1 Write failing tests
    - `infrastructure/test/config.test.ts`: `S16 R8.1`. `SUPPORT_ADDRESS` is `help@courtping.net`,
      `FORWARDING_ADDRESS` is `forwarding@courtping.net`, both on `HOSTED_ZONE.zoneName`, and `SUPPORT_FORWARD_TO`
      equals `BUDGET_ALERT_EMAIL`
    - `infrastructure/test/app.test.ts`: pass the three new `AccountOptions` fields in every `buildApp` call (an
      expected change). The budget's logical ID case is unchanged
    - Run both files: only the new cases fail
    - _Requirements: 8.1, 8.3_
  - [~] 2.2 Implement
    - `infrastructure/lib/config.ts`: the three constants with a "why" comment. `lib/app.ts`: `AccountOptions` gains
      `supportAddress`, `forwardingAddress` and `supportForwardTo`, passed to `AccountStack`. `bin/app.ts` passes the
      constants
    - _Requirements: 8.1_

- [ ] 3. The header rewrite
  - [~] 3.1 Write failing tests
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
  - [~] 3.2 Implement
    - `backend/src/application/services/rewriteForForwarding.ts`, as in design D3 and "Module layout". Works on
      `Uint8Array`, splits at the first blank line, and decodes only the header block (as latin1, so bytes round-trip)
    - _Requirements: 4.4, 5.1–5.7_

- [ ] 4. The use case
  - [~] 4.1 Write failing tests
    - `backend/test/unit/application/use-cases/ForwardSupportEmail.test.ts`, with in-memory `RawEmailStore` and
      `RawEmailSender` fakes and a recording logger: `S16 R4.1–R4.6`. A virus `FAIL` reads and sends nothing and logs
      `dropped-virus`; a message with the Marker_Header sends nothing and logs `dropped-loop`; otherwise one send
      from the Forwarding_Address to Forward_To only, with R5's output; a spam `FAIL` passes the prefix flag; a store
      or sender error is rethrown; every log entry's keys are exactly `messageId`, `spamVerdict`, `virusVerdict` and
      `outcome`
    - Run it: it fails because the module doesn't exist
    - _Requirements: 4.1–4.6_
  - [~] 4.2 Implement
    - `application/ports/RawEmailStore.ts`, `application/ports/RawEmailSender.ts`,
      `application/use-cases/ForwardSupportEmail.ts`
    - _Requirements: 4.1–4.6_

- [ ] 5. Adapters
  - [~] 5.1 Write failing tests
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
  - [~] 5.2 Implement
    - `npm install -w backend @aws-sdk/client-s3@3.1197.0 --save-exact`. `adapters/s3/S3RawEmailStore.ts` and
      `adapters/ses/SesRawEmailSender.ts`
    - _Requirements: 4.3, 4.5_

- [ ] 6. Environment, composition and entrypoint
  - [~] 6.1 Write failing tests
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
  - [~] 6.2 Implement
    - `config/env.ts` (`SupportForwarderEnv`), `composition/forwardSupportEmail.ts`,
      `entrypoints/mail/createForwardSupportEmailHandler.ts` and `entrypoints/mail/forward-support-email.ts`
    - Run `npm run verify`'s `layer-rules` and `unit` steps
    - _Requirements: 4.7, 6.2, 6.5_

- [ ] 7. `SupportInbox`: identity, DNS and bucket
  - [~] 7.1 Write failing tests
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
  - [~] 7.2 Implement
    - `infrastructure/lib/constructs/SupportInbox.ts`: the identity (with `Identity.publicHostedZone`, since the
      apex is the zone's own name; see S06 D37), the MX and DMARC records, and the bucket, with "why" comments (D2,
      D4, D5, D8)
    - The bucket policy's SES statement is hand-written (D8). The rule set has a fixed name so the statement can name
      the rule ARN without a dependency cycle. When task 8 adds the rule, check whether the CDK `S3` action also adds
      its `aws:Referer` statement; if it does, build that action with the L1 `CfnReceiptRule` instead, so the weaker
      statement isn't in the template. Record which you used
    - _Requirements: 1.1–1.6, 3.1–3.5_

- [ ] 8. `SupportInbox`: rule set, Forwarder and activation
  - [~] 8.1 Write failing tests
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
  - [~] 8.2 Implement
    - Complete `SupportInbox.ts` with the `ReceiptRuleSet`, its rule, the Forwarder (`TennisFunction`), the
      `AwsCustomResource` (with its own log group retained for a month) with hand-written policy statements (S13
      D22). Add `SupportInbox` to `AccountStack`
    - cdk-nag suppressions, each with its reason (for example `AwsSolutions-S1` on the Inbound_Bucket, as in
      `WebHosting`)
    - _Requirements: 2.1–2.5, 6.1–6.4, 8.2, 8.7_

- [~] 9. Checkpoint
  - Run `npm run verify` and paste its summary
  - Run `npx cdk synth --strict` in `infrastructure/` with no credentials
  - `git status --short frontend packages legacy` is empty (R8.5)
  - _Requirements: 8.4, 8.5, 9.1_

- [~] 10. Deploy (gate 5, USER-RUN)
  - You run, after reading the agent's summary of the expected diff, in `infrastructure/`:
    - `aws-vault exec tennis -- npx cdk diff` for every stack. The agent checks that `TennisAccount` adds only
      `SupportInbox` resources and every other stack's diff is empty (R9.2)
    - `aws-vault exec tennis -- npx cdk deploy TennisAccount`
  - Then `aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity courtping.net --region eu-west-2` until
    DKIM is `SUCCESS`, and `aws ses describe-active-receipt-rule-set --region eu-west-2` (R9.3)
  - _Requirements: 9.1–9.3_

- [~] 11. Evidence (USER-RUN, the agent checks)
  - From an outside address, send a test message to `help@courtping.net`. Paste the Forwarded_Copy's `From`,
    `Reply-To`, `To` and `Authentication-Results` lines, and confirm Reply addresses the outside sender and DKIM and
    SPF pass (R9.4)
  - Send a message to `nobody@courtping.net` and confirm it doesn't arrive (R9.6)
  - Paste the Forwarder's log line for each message from CloudWatch Logs (R9.7)
  - _Requirements: 9.4, 9.6, 9.7_

- [~] 12. Update docs and close out
  - INFRASTRUCTURE.md: `TennisAccount`, the DNS records, the SES identity and rule set, and the IAM (R10.1)
  - FRONTEND.md's known-limits line on `help@` (R10.2)
  - SPEC_IMPLEMENTATION_PLAN.md: S16 done with any scope changes; S10's hand-off (a) and open item (f) closed by S16, with replying as `help@`
    left out (R10.4)
  - Note in S10's "Hand-off: privacy notice" that raw support mail is kept 30 days (design Q4)
  - Check the steering and the other architecture docs need no change
  - Run `npm run verify` and paste its summary here (R10.5)
  - Run `spec-reviewer` over the S16 branch and record its verdict
  - _Requirements: 10.1, 10.2, 10.4, 10.5_
