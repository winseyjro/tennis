# Design Document: 16-support-inbox

> **Status:** draft 3 (2027-01-01). Gate 1 was answered on 2026-12-30 with every recommended answer taken (see
> [Gate 1 answers](#gate-1-answers)). Draft 3 cuts replying as `help@` (Q9) and tightens the bucket policy (Q10).
> `requirements.md` (R1–R10, R7 withdrawn) and `tasks.md` (12 tasks) are updated for gates 2 and 3.

## Overview

The app shows `help@courtping.net` on the Account page, the public footer, Boot's unavailable page and the
unsupported sign-in error (S10 D31), but the address can't receive mail. `courtping.net` has no MX record (checked
with `dig` on 2026-12-30), so a sender's server finds nowhere to deliver and the sender gets a bounce. S10 recorded
this as a hand-off ("Hand-off: support inbox" in `.kiro/specs/10-frontend-app/design.md`), and S11 shouldn't launch
until it's fixed.

S16 builds that hand-off: SES receives mail for `help@courtping.net` in eu-west-2, stores the raw message in S3 and
invokes a forwarding Lambda, which sends it on to your personal address. You reply from your personal address, so the
sender sees it (Q1, Q9).

Everything is account-wide, so it goes in `TennisAccount`, not in a stage's stacks.

## Gate 1 answers

You took every recommended answer on 2026-12-30.

| Q | Question | Answer | What the design does |
|---|---|---|---|
| Q1 | How do you reply? S10's sketch set `Reply-To` to the original sender, so pressing Reply in Gmail would send from `winseyjro@googlemail.com` and show it to every user who writes in. | (b) Gmail's "Send mail as" `help@courtping.net` through SES SMTP. | **Superseded by Q9 on 2027-01-01.** The original answer added an IAM user, a password script and a runbook. |
| Q2 | Where does mail go? | `winseyjro@googlemail.com`. | `SUPPORT_FORWARD_TO` in `config.ts`. The address is already committed there as `BUDGET_ALERT_EMAIL`, so this exposes nothing new. |
| Q3 | Spam and virus verdicts | (b) Drop a virus `FAIL`; forward a spam `FAIL` with `[Suspected spam] ` before the subject. | R4.1 and R4.4. A false positive costs more than one spam email, and Gmail's filter still runs. |
| Q4 | How long are raw messages kept in S3? | 30 days. | A lifecycle rule on the bucket (R3.4). They hold personal data, so S10's privacy-notice hand-off must mention them. |
| Q5 | Which addresses receive? | (a) `help@` only. | One recipient on the rule (R2.1). `forwarding@` (D3) receives nothing. |
| Q6 | How is the rule set made active? CloudFormation can create one but can't activate it. | (a) An `AwsCustomResource`. | `SetActiveReceiptRuleSet` with the set's name on create, and with no name on delete, so a stack delete deactivates it first (R2.4, R2.5). |
| Q7 | Apex DMARC | (a) `_dmarc.courtping.net` `v=DMARC1; p=none` now. | R1.4. DKIM and the `bounce.courtping.net` MAIL FROM both align, so `p=none` passes and can't drop anything. S11 can tighten it. |
| Q8 | Order and branch | Its own branch from `main`, done before S11. | `spec/16-support-inbox`, branched from `main` (at `fa5b87c`) on 2027-01-01. |
| Q9 | (2027-01-01) Can it be simpler? | Receive only. You reply from your personal address. | R7, the SMTP user, the password script and the Gmail runbook are withdrawn. Users who get a reply see your personal address. Replying as `help@` can come later as its own spec; the apex identity already supports it. |
| Q10 | (2027-01-01) Is it safe to store inbound mail in S3? | Yes, with the bucket policy scoped to this rule, and 30 days kept. | R3.3 now requires `aws:SourceArn` (the Rule_Set's receipt rules) as well as `aws:SourceAccount`. Retention stays at 30 days. |

## Scope

- **`SupportInbox`**, a new construct in `TennisAccount` (D1):
  - An SES domain identity for `courtping.net` with Easy DKIM (RSA 2048), MAIL FROM `bounce.courtping.net`, and the
    DMARC record (Q7). CDK writes the records into the existing hosted zone, as `SendingDomain` does.
  - The apex MX record `10 inbound-smtp.eu-west-2.amazonaws.com`.
  - A private S3 bucket for raw messages: S3-managed encryption, public access blocked, SSL enforced, SES writes
    limited to this rule by `aws:SourceArn` (Q10), lifecycle expiry after Q4's period, `RETAIN`.
  - A receipt rule set with one rule for `help@courtping.net`: scan on, TLS required, then an S3 action (prefix
    `inbound/`) and a Lambda action (`Event` invocation). It's activated per Q6.
  - The forwarding function (a `TennisFunction`), allowed only `s3:GetObject` on `inbound/*` and `ses:SendRawEmail` on the
    apex identity, with `ses:FromAddress` = `forwarding@courtping.net` (D3).
- **Backend** (see [Module layout](#module-layout)): an entrypoint `entrypoints/mail/forward-support-email.ts`, a
  `ForwardSupportEmail` use case, and a pure `rewriteForForwarding` service that holds the header rules (D3).
  Adapters read S3 and send raw mail. `@aws-sdk/client-s3` becomes a backend dependency, at the version the other
  clients pin.
- **Config:** `SUPPORT_ADDRESS`, `FORWARDING_ADDRESS` and `SUPPORT_FORWARD_TO` in `config.ts`, passed to
  `TennisAccount` through `AccountOptions`, as `budgetAlertEmail` is.
- **Docs:** INFRASTRUCTURE.md (`TennisAccount`, DNS, the SES and IAM tables), FRONTEND.md's known-limits line, and
  SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- A ticketing system, auto-reply or shared inbox.
- Replying as `help@courtping.net` (Gmail "Send mail as" through SES SMTP), withdrawn by Q9.
- A dev copy (`help@dev.courtping.net`). There's only one rule set per region per account, and the real address is
  what needs testing.
- Any change under `frontend/`. The address the app shows stays the same.
- The prod deploy and S11's apex SPF record. S16 adds no TXT on the apex itself (D5).
- Alarms on forwarding failures, which belong with S08's alarms. Failures are logged (see Error Handling).

## Must not change

- `SendingDomain` in both stages: the `mail.` and `mail.dev.` identities, their DKIM, MAIL FROM and DMARC records, and
  their logical IDs (S06 D36).
- `EmailSending`, the Notifier and the user pool's email settings (S13).
- `CostGuardrails` and its logical IDs in `TennisAccount`.
- Every `TennisDev-*` and `TennisProd-*` stack. `cdk diff` should show changes in `TennisAccount` only.
- Any existing record in the `courtping.net` zone.
- `frontend/`, `packages/` and `legacy/`.

## References

- S10 design, "Hand-off: support inbox" and D31. This design starts from it.
- S06 D36 to D41 (`SendingDomain`, `SubdomainIdentity`, DMARC without a reporting address).
- S13 D2 and D22 (one sender address per grant, a hand-written `ses:FromAddress` condition).
- INFRASTRUCTURE.md §2 (stacks) and §5 (`TennisFunction`).
- SES Developer Guide: "Setting up Amazon SES email receiving", "Lambda action", "S3 action" (its bucket policy).

## Confirmed facts

Checked on 2026-12-30:

- `dig MX courtping.net` and `dig A courtping.net` return nothing. The zone's NS records are Route 53's.
- `_dmarc.courtping.net` has no record. `_dmarc.mail.dev.courtping.net` is `v=DMARC1; p=none`. Prod's
  `mail.courtping.net` records don't exist yet, because prod isn't deployed.
- `TennisAccount` holds only `CostGuardrails` and deploys to eu-west-2 (`lib/app.ts`).
- SES production access was granted for the account in eu-west-2 on 2026-12-30 (S13), so the forwarder can send to
  any address.
- `EmailSending` grants `ses:SendEmail` (the SESv2 action for simple content) with a `ses:FromAddress` condition.
  The Forwarder's grant copies the condition but not the action: it sends raw content, which SESv2 authorises as
  `ses:SendRawEmail`. (Found at gate 5: the first deploy had copied `ses:SendEmail` and got `AccessDeniedException`.)
- `aws-cdk-lib` has `ReceiptRuleSet` and `ReceiptRule`, and `aws-ses-actions` has `S3` and `Lambda` actions. None of
  them activates a rule set.

**To confirm in task 1** (needs your `aws-vault` session; a read-only attempt on 2026-12-30 timed out waiting for it):

- `aws ses describe-active-receipt-rule-set` and `list-receipt-rule-sets` in eu-west-2 show no rule set, active or not.
- `aws sesv2 list-email-identities` doesn't already list `courtping.net`.
- SES refuses mail at SMTP time for a recipient that no rule matches (Q5). R2.6 holds either way, since it only
  requires that nobody receives it; task 1 records which.

## Architecture

```mermaid
flowchart LR
    S[Sender] -->|MX courtping.net| SES[SES inbound eu-west-2]
    SES -->|1. store raw| B[(S3 inbound/)]
    SES -->|2. invoke, Event| F[ForwardSupportEmail]
    F -->|GetObject| B
    F -->|SendEmail raw, From forwarding@| O[SES outbound]
    O --> G[Your Gmail]
```

**Forwarding** (`ForwardSupportEmail`):

1. Read `receipt.spamVerdict`, `virusVerdict` and `mail.messageId` from the SES event. A virus `FAIL` stops here
   (Q3).
2. Get `inbound/<messageId>` from S3.
3. `rewriteForForwarding(raw, verdicts, config)` returns the new message (D3).
4. Send it with SESv2 `SendEmail`, `Content.Raw`, and `Destination.ToAddresses = [SUPPORT_FORWARD_TO]`.

**Replying:** not built (Q9). Reply in Gmail goes to the original sender through `Reply-To`, from your personal address.

## Module layout

Follows SOFTWARE_ARCHITECTURE.md §8, with the same split as the Notifier:

| Layer | File | Holds |
|---|---|---|
| application/services | `rewriteForForwarding.ts` | The pure header rewrite (D3, R5). Bytes in, bytes out; no SDK. |
| application/ports | `RawEmailStore.ts`, `RawEmailSender.ts` | `get(messageId): Promise<Uint8Array>`; `send({ from, to, raw }): Promise<void>`. |
| application/use-cases | `ForwardSupportEmail.ts` | R4: verdicts, loop check, read, rewrite, send. |
| adapters/s3 | `S3RawEmailStore.ts` | `GetObject` on `inbound/<messageId>`. |
| adapters/ses | `SesRawEmailSender.ts` | SESv2 `SendEmail` with `Content.Raw` and no configuration set. |
| composition | `forwardSupportEmail.ts` | Builds the use case from `SupportForwarderEnv`. |
| entrypoints/mail | `forward-support-email.ts`, `createForwardSupportEmailHandler.ts` | Parses the SES event (Zod) and calls the use case. |
| config | `env.ts` | `SupportForwarderEnv`: `INBOUND_BUCKET`, `FORWARD_TO`, `FORWARDING_ADDRESS`. |

## Existing tests that change

Expected; each is confirmed in its task, and no case is renamed.

- `scripts/test/workspace.test.ts`: the backend's exact runtime dependencies gain `@aws-sdk/client-s3`.
- `infrastructure/test/app.test.ts`: `TennisAccount`'s resource types gain the `SupportInbox` types, and every
  `buildApp` call passes the new `AccountOptions` fields. The budget's logical ID is unchanged.
- `infrastructure/test/snapshot.test.ts`: the `TennisAccount` snapshot is updated once. The six stage snapshots don't
  change.
- `infrastructure/test/bundles.test.ts`: adds the forwarder's bundle.
- `backend/test/unit/architecture/entrypoint-layout.test.ts` and `layer-folders.test.ts`: the new `entrypoints/mail`
  entry and `adapters/s3` folder.
- `backend/test/unit/config/env.test.ts`: `SupportForwarderEnv`.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | Everything goes in `TennisAccount`. | Only one receipt rule set can be active per region per account, and dev and prod share the account (S10 hand-off). The apex isn't a stage's domain. |
| D2 | The apex identity is separate from both stage identities. | `mail.` and `mail.dev.` keep their own reputation and DMARC policies (S06 D6). Prod's `mail.courtping.net` must not depend on the apex. |
| D3 | Header rules: `From: "<original name> via CourtPing" <forwarding@courtping.net>`, `Reply-To:` the original `Reply-To` or else `From`. `To` and `Cc` are kept. `Return-Path`, `Sender`, `DKIM-Signature` and `Message-ID` are removed, and SES sets new ones. `X-CourtPing-Forwarded: 1` is added, and a message that already has it is dropped. `forwarding@` receives nothing (Q5). | SES only sends from verified identities, and an original DKIM signature breaks once headers change. The forwarded copy isn't from `help@`, so it can't be mistaken for your own mail if `help@` is later added as a "Send mail as" address. The marker header stops a forwarding loop. |
| D4 | S3-managed encryption, not KMS. | SES writes to SSE-S3 buckets without a key policy, and a customer key costs $1 a month, a fifth of the budget. The data is still encrypted at rest. |
| D8 | The bucket's SES statement is conditioned on `aws:SourceArn` and `aws:SourceAccount` (Q10). | Only this account's rule can write, so another SES rule or account can't fill the bucket. The CDK `S3` action adds a weaker `aws:Referer` statement by itself; task 7 checks for that and uses a hand-written statement if needed. The rule set has a fixed name, so the bucket policy can name the rule ARN without a dependency cycle. |
| D5 | MAIL FROM `bounce.courtping.net`, with its own MX and SPF, and no TXT on the apex. | SPF then aligns without touching the apex TXT record, which S11 and Google Search Console will share (S10 D39). |
| D6 | Withdrawn (Q9). | The SMTP user and its key are no longer built. |
| D7 | The forwarder logs the SES `messageId`, the verdicts and the outcome, never addresses, subjects or bodies. | Log retention is a month, and logs shouldn't hold users' personal data. S3 already has the message. |

## Error Handling

- **S3 read or SES send fails.** The handler throws. SES invokes with `Event`, so Lambda retries twice. After that,
  the raw message is still in S3 for Q4's period and the failure is in the log. An on-failure destination and alarm
  wait for S08.
- **Message too large.** SES receiving and SESv2 sending both allow up to 40 MB, so anything SES accepts can be sent
  on. The function gets 512 MB of memory and a 30-second timeout.
- **Unparseable message.** The original bytes are forwarded with only the header block rewritten. Nothing is decoded.

## Testing Strategy

- `rewriteForForwarding`: unit tests for each D3 rule, folded and encoded headers, a missing display name, a `Reply-To`
  that's already set, the spam prefix (Q3), and loop detection. Property tests show that the body bytes never change,
  `From` is always `forwarding@`, and no original `DKIM-Signature` or `Return-Path` remains.
- `ForwardSupportEmail`: with in-memory ports, a virus `FAIL` sends nothing, the S3 key comes from `messageId`, the
  destination is the configured address, and errors are passed on to the caller.
- Entrypoint: a recorded SES receipt event (fixture) parses, and a malformed event is rejected.
- `SupportInbox` construct tests (`aws-cdk-lib/assertions`): the MX value, identity and DMARC records, the rule's
  recipient and actions, the bucket's encryption, public access block, SSL policy, lifecycle and SES put statement (D8),
  the Forwarder's IAM policy (exact actions, resources and the `ses:FromAddress` condition), and the activation
  custom resource (Q6). Snapshot and
  logical-ID tests show that `CostGuardrails` is unchanged.
- `npm run verify` and cdk-nag. Each suppression gets a reason, for example `AwsSolutions-S1` (no access logs on a
  bucket only SES writes to), following `WebHosting`'s pattern.

## Cost

About **$0 a month**. SES receiving costs $0.10 per 1,000 messages plus $0.09 per 1,000 incoming 256 KB chunks, and
sending costs $0.10 per 1,000. S3 storage is a few MB. Lambda stays inside the free tier. The DNS records and custom
resource are free. No KMS key (D4), and no WorkMail, which S10 ruled out at about $4 a user a month. It
stays well under £5.

## Deploy and evidence (gate 5)

1. Task 1's checks.
2. You run `aws-vault exec tennis -- npx cdk diff TennisAccount` in `infrastructure/`. Only new `SupportInbox`
   resources should appear, and every other stack should show no change.
3. You run `aws-vault exec tennis -- npx cdk deploy TennisAccount`, then wait until `courtping.net` shows DKIM
   `SUCCESS` and the rule set is active.
4. Send a test message from an outside address to `help@courtping.net`. It should arrive in Gmail from `<name> via
   CourtPing`, and pressing Reply should address the outside sender.
5. Mail to `nobody@courtping.net` shouldn't arrive anywhere (Q5).
6. Paste the Forwarded_Copy's `Authentication-Results` lines and the Lambda log line for each message into the task.
