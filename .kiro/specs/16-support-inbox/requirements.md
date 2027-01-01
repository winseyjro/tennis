# Requirements Document

## Introduction

S16 (`16-support-inbox`) makes `help@courtping.net` receive mail. SES receives mail for the address in eu-west-2,
stores it in S3, and a Lambda forwards it to the owner's Gmail. Replying as `help@courtping.net` is out of scope (see
design Q9): the owner replies from their personal address.

The scope comes from [design.md](./design.md) (draft 3, 2027-01-01). Criterion IDs are written `R<n>.<m>`. Draft 3
withdrew R7 and two other criteria but kept every ID stable, so withdrawn criteria are marked "Withdrawn". S16 touches
no access pattern in DATA_MODEL.md.

## Glossary

- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec` and never deploys.
- **Account_Stack**: `TennisAccount`, the account-wide stack in eu-west-2.
- **Support_Inbox**: the new construct in the Account_Stack that holds everything below.
- **Apex_Domain**: `courtping.net`, the apex of the existing hosted zone `HOSTED_ZONE`.
- **Apex_Identity**: the SES domain identity for the Apex_Domain.
- **Support_Address**: `help@courtping.net`.
- **Forwarding_Address**: `forwarding@courtping.net`, the From address of every Forwarded_Copy.
- **Forward_To**: `winseyjro@googlemail.com`, where Forwarded_Copies are sent.
- **Inbound_Bucket**: the S3 bucket SES writes raw messages to, under the prefix `inbound/`.
- **Rule_Set**: the SES receipt rule set the Support_Inbox creates.
- **Forwarder**: the Lambda function that runs `ForwardSupportEmail`.
- **Raw_Message**: the bytes SES stores at `inbound/<messageId>`.
- **Forwarded_Copy**: the message the Forwarder sends to Forward_To.
- **Marker_Header**: `X-CourtPing-Forwarded: 1`.
- **Verify_Command**: `npm run verify`.

## Requirements

### Requirement 1: The Apex_Domain can receive and send mail

**User Story:** As someone who emails CourtPing for help, I want my message to be delivered, so I don't get a bounce.

#### Acceptance Criteria

1. THE Support_Inbox SHALL create the Apex_Identity with Easy DKIM (RSA 2048) and write its three DKIM CNAME records
   into the existing hosted zone.
2. THE Apex_Identity SHALL use the MAIL FROM domain `bounce.courtping.net`, with its MX and SPF records in the hosted
   zone.
3. THE Support_Inbox SHALL create an MX record on the Apex_Domain with the single value
   `10 inbound-smtp.eu-west-2.amazonaws.com`.
4. THE Support_Inbox SHALL create the TXT record `_dmarc.courtping.net` with the single value `v=DMARC1; p=none`.
5. THE Support_Inbox SHALL create no TXT record named `courtping.net` itself.
6. THE Apex_Identity and every record in R1.1–R1.4 SHALL have the removal policy `RETAIN`.

### Requirement 2: The receipt rule

#### Acceptance Criteria

1. THE Rule_Set SHALL hold exactly one rule, whose recipients are exactly [Support_Address].
2. THE rule SHALL have spam and virus scanning on and TLS required.
3. THE rule's actions SHALL be, in order, an S3 action writing to the Inbound_Bucket with the prefix `inbound/`, then a
   Lambda action invoking the Forwarder with invocation type `Event`.
4. WHEN the Account_Stack is created or updated, THE Support_Inbox SHALL make the Rule_Set the active receipt rule set
   in eu-west-2 through an `AwsCustomResource` calling `SetActiveReceiptRuleSet`.
5. WHEN the custom resource is deleted, THE Support_Inbox SHALL call `SetActiveReceiptRuleSet` with no rule set name
   before the Rule_Set is deleted.
6. WHEN mail arrives for an address on the Apex_Domain other than the Support_Address, THE system SHALL not deliver it
   to anyone.

### Requirement 3: The Inbound_Bucket

#### Acceptance Criteria

1. THE Inbound_Bucket SHALL block all public access and enforce SSL.
2. THE Inbound_Bucket SHALL use S3-managed encryption (SSE-S3), not a KMS key.
3. THE Inbound_Bucket's policy SHALL let `ses.amazonaws.com` put objects only under `inbound/`, and only when
   `aws:SourceArn` is a receipt rule of the Rule_Set in this account and region, and `aws:SourceAccount` is this
   account. No statement SHALL let SES put objects on any weaker condition.
4. THE Inbound_Bucket SHALL expire every object 30 days after it's created.
5. THE Inbound_Bucket SHALL have the removal policy `RETAIN`.

### Requirement 4: Forwarding

**User Story:** As the owner, I want each message sent to the Support_Address to arrive in my Gmail, so I can read it
and reply.

#### Acceptance Criteria

1. WHEN the SES event's virus verdict is `FAIL`, THE Forwarder SHALL send nothing and log the outcome `dropped-virus`.
2. WHEN the Raw_Message already has a Marker_Header, THE Forwarder SHALL send nothing and log the outcome
   `dropped-loop`.
3. OTHERWISE, THE Forwarder SHALL read `inbound/<messageId>` from the Inbound_Bucket and send exactly one
   Forwarded_Copy, built by R5, with SESv2 `SendEmail` (`Content.Raw`), from the Forwarding_Address, to Forward_To
   only, and log the outcome `forwarded`.
4. WHEN the SES event's spam verdict is `FAIL`, THE Forwarded_Copy's subject SHALL start with `[Suspected spam] `.
5. IF reading the Raw_Message or sending the Forwarded_Copy fails, THEN THE Forwarder SHALL throw, so Lambda retries
   the event.
6. THE Forwarder's logs SHALL hold only the SES `messageId`, the verdicts and the outcome, and no email address,
   subject or message content.
7. IF the SES event doesn't match the expected schema, THEN THE Forwarder SHALL throw without reading S3 or sending.

### Requirement 5: The Forwarded_Copy's headers

#### Acceptance Criteria

1. THE Forwarded_Copy's `From` SHALL be `<name> via CourtPing <forwarding@courtping.net>`, where `<name>` is the
   original `From` display name, or the original `From` address if it has none, or `Unknown sender` if there's no
   `From`. A quoted name SHALL be escaped, and an RFC 2047 encoded name SHALL be kept encoded.
2. THE Forwarded_Copy SHALL keep the original `Reply-To` if there is one, and otherwise SHALL set `Reply-To` to the
   original `From` address list. IF there's no `From`, THEN no `Reply-To` SHALL be added.
3. THE Forwarded_Copy SHALL keep `To`, `Cc`, `Date`, the MIME headers and every other header not named in R5.1, R5.2
   and R5.4, and SHALL keep `Subject` unchanged apart from R4.4.
4. THE Forwarded_Copy SHALL have no `Return-Path`, `Sender`, `DKIM-Signature` or `Message-ID` header from the
   Raw_Message, and no second `From` or `Reply-To`.
5. THE Forwarded_Copy SHALL have exactly one Marker_Header.
6. THE Forwarded_Copy's body SHALL be byte-for-byte the Raw_Message's body.
7. THE rewrite SHALL match header names case-insensitively, treat folded headers as one header, and accept CRLF and
   LF line endings.

### Requirement 6: The Forwarder's function and permissions

#### Acceptance Criteria

1. THE Forwarder SHALL be a `TennisFunction` with entry `backend/src/entrypoints/mail/forward-support-email.ts`,
   512 MB of memory and a 30-second timeout.
2. THE Forwarder's environment SHALL hold exactly `INBOUND_BUCKET`, `FORWARD_TO` and `FORWARDING_ADDRESS` beyond
   `TennisFunction`'s defaults, and the handler SHALL parse them once with the `SupportForwarderEnv` Zod schema.
3. THE Forwarder's role SHALL allow only `s3:GetObject` on `<Inbound_Bucket>/inbound/*` and `ses:SendRawEmail` on the
   Apex_Identity's ARN with `StringEquals` `ses:FromAddress` = Forwarding_Address, apart from `TennisFunction`'s
   logging and tracing.
4. ONLY `ses.amazonaws.com` from this account SHALL be allowed to invoke the Forwarder.
5. THE new backend modules SHALL follow the layer rules, and the Verify_Command's `layer-rules` step SHALL pass.

### Requirement 7: Withdrawn

Replying as the Support_Address (an SMTP user, the SMTP password script and the Gmail runbook) was withdrawn in draft 3
(design Q9). The ID stays so other references hold. R7.1–R7.6 no longer apply.

### Requirement 8: Boundaries

#### Acceptance Criteria

1. THE Support_Address, Forwarding_Address and Forward_To SHALL be defined in `infrastructure/lib/config.ts` and
   reach the Account_Stack only through `AccountOptions`.
2. Every Support_Inbox resource SHALL be in the Account_Stack, in eu-west-2.
3. THE `CostGuardrails` budget's logical ID and properties SHALL be unchanged.
4. THE `TennisDev-*` and `TennisProd-*` templates SHALL be unchanged, and their snapshot tests SHALL pass unedited.
5. THE Repository SHALL have no change under `frontend/`, `packages/` or `legacy/`.
6. THE Support_Inbox SHALL create no KMS key and no WorkMail resource.
7. THE cdk-nag checks SHALL pass, and each suppression SHALL give its reason.

### Requirement 9: Deploy and evidence (gate 5)

#### Acceptance Criteria

1. BEFORE any deploy, THE Verify_Command SHALL pass.
2. THE `cdk diff` for the Account_Stack SHALL add only Support_Inbox resources, and the diff of every other stack
   SHALL be empty.
3. AFTER the deploy, the Apex_Identity's DKIM status SHALL be `SUCCESS` and the Rule_Set SHALL be the active rule set.
4. WHEN the User sends a test message from an outside address to the Support_Address, a Forwarded_Copy SHALL arrive
   at Forward_To from `<name> via CourtPing`, and Reply SHALL address the outside sender. The Forwarded_Copy's
   `Authentication-Results` SHALL show DKIM and SPF `pass` for `courtping.net`.
5. Withdrawn (draft 3, design Q9).
6. WHEN the User sends a test message to `nobody@courtping.net`, it SHALL not arrive at Forward_To.
7. THE Forwarder's log line for each test message SHALL be pasted into the task.

### Requirement 10: Docs and close-out

#### Acceptance Criteria

1. INFRASTRUCTURE.md SHALL describe the Support_Inbox in the Account_Stack, its DNS records and the Forwarder's IAM.
2. FRONTEND.md SHALL no longer say mail to `help@courtping.net` bounces.
3. Withdrawn (draft 3, design Q9). No runbook is written.
4. SPEC_IMPLEMENTATION_PLAN.md SHALL have an S16 entry marked done with any scope changes, and S10's hand-off (a),
   the support inbox, and its open item (f) SHALL say S16 closed them, with replying as `help@` left out.
5. THE Verify_Command summary SHALL be pasted into the last task.
