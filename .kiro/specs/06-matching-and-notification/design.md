# Design Document: 06-matching-and-notification

## Overview

S06 closes the loop from an opened slot to an email, and first fixes the polling bug that stops fresh availability
reaching it. After S06:

1. **Polling recovers (R1–R3).** The Better schema accepts an entry whose `action_to_show.status` is `null` or
   missing, and returns it with status `null`. `BetterProvider` already keeps only `"BOOK"` entries with spaces, so
   such an entry is never an open slot, and a stored slot that turns into one is closed by AP-03 as S05 built it. A
   recorded response with a `null` status becomes a fixture. One bad date still fails the court check (Q3).
2. **Matching (R4, R5).** The stream handler decodes each batch, still logs `slot opened` per opening, and, when the
   batch opens anything, runs `FindSubscribersForOpenedSlots` once (AP-04). That queues one message per subscribed
   user on the new `UserNotificationQueue` through an SQS adapter that builds each body with the shared schema. The
   stream mapping gains a 30-second batching window, so one polling run's writes usually arrive as one batch (Q4).
3. **Notifying (R6–R9).** A new `Notifier` Lambda reads the queue ten messages at a time, one after another, and runs
   `NotifyUser` for each user: AP-05, AP-06, the set-equality check against AP-07 (Q2), the email from
   `EmailComposer`, the SESv2 send, then AP-08. Sends are spaced at least 1 s apart (Q7). A golden-file test locks
   the email's subject, text and HTML.
4. **Email infrastructure (R10–R12).** Each Stateful stack gains `SendingDomain`: the stage's SES domain identity on
   the project domain (`mail.dev.courtping.net`, `mail.courtping.net`) with Easy DKIM, MAIL FROM
   `bounce.<identity>` and a DMARC `p=none` record, all in the existing `courtping.net` hosted zone (Q11). In the App
   stack, `EmailSending` imports that identity by name, creates one configuration set whose bounces and complaints go
   to `Monitoring/OpsTopic`, and grants `ses:SendEmail` on exactly the identity, the set and each of the stage's
   sandbox recipients' identities (dev's verified address, none in prod, D41), for
   `From: alerts@mail[.dev].courtping.net` only. The sender, the identity, the zone and the ops address are config
   values, so a later domain change is a config change and a redeploy. `opsEmail` stays `null` until you supply the
   dev address in the deploy task (Q5).
5. **Evidence and docs (R16–R18).** The dev trigger reports the notifier. You check SES, deploy both dev stacks,
   confirm the ops subscription, watch an evening's polling succeed, receive one real email from a controlled
   reopening, and see the second one skipped. The docs are updated at close-out.

No table, user pool or Stateful output changes, and no existing resource is replaced. The Stateful stacks gain only
the `SendingDomain` resources (D35, D36).

## Scope

- **Better fix:** `adapters/booking-providers/better/betterApi.ts` (schema and type), comments in `BetterApiClient.ts`
  and `BetterProvider.ts`; one recorded fixture; `better-d7.json` deleted after you confirm (Q10).
- **Backend, new:** `adapters/sqs/SqsUserNotificationQueue.ts`, `adapters/ses/SesEmailSender.ts`,
  `adapters/ses/PacedEmailSender.ts`, `composition/findSubscribers.ts`, `composition/notifyUser.ts`,
  `entrypoints/engine/createNotifierHandler.ts`, `entrypoints/engine/notifier.ts`.
- **Backend, changed:** `entrypoints/engine/createStreamHandler.ts` and `stream-handler.ts`; `config/env.ts`
  (`StreamHandlerEnv`, `NotifierEnv`); `composition/clients.ts` (`sesClient()`); the doc comment of `NotifyUser.ts`.
- **Infrastructure, new:** `constructs/Monitoring.ts` (ops topic only), `constructs/EmailSending.ts`,
  `constructs/SendingDomain.ts` (Stateful: SES identity and its DNS records, Q11).
- **Infrastructure, changed:** `config.ts` (`HOSTED_ZONE`; `hostedZone`, `senderAddress`, `sesIdentity`, `opsEmail`,
  D40),
  `stacks/StatefulStack.ts` (creates `SendingDomain`), `stacks/AppStack.ts`,
  `constructs/NotificationEngine.ts` (user-notification queue and DLQ, `Notifier`, its mapping, the stream handler's
  environment, grants and batching window).
- **Scripts:** `scripts/trigger-dev.ts` (notifier counts, user-notification DLQ).
- **Dependency:** `@aws-sdk/client-sesv2` 3.1197.0 (R15.12).
- **Deploy (user-run):** `TennisDev-Stateful` and `TennisDev-App`, after the SES checks.
- **Close-out:** INFRASTRUCTURE.md, SOFTWARE_ARCHITECTURE.md, DATA_MODEL.md, README.md, SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- **Alarms** on the ops topic, the user-notification DLQ, `SyncFailures` or SES reputation (S08, INFRASTRUCTURE.md
  §6.7). S06 creates only the topic.
- **SES production access**, a recipient guard for dev, prod's `opsEmail` and the prod deploy (S11; Q8, D8, D5).
  After production access S11 also empties dev's `sandboxRecipients`, which SES then no longer checks (D41).
- **Re-sending re-freed slots** (Q2 option c). A slot emailed, booked and freed again isn't emailed again while the
  rest of the set is unchanged; DATA_MODEL.md §8 Q7 records the gap for a later spec (D2).
- **Bounce handling** (pausing a user who bounces). Bounces only reach the ops inbox.
- **Treating permanent SES rejections differently from throttling.** Every send failure is retried by SQS (R6.8);
  see Cost and Risks.
- **A per-user daily email cap.** See Cost.
- **The websites on `courtping.net` and `dev.courtping.net`** (S09: CloudFront aliases, ACM certificates in
  us-east-1, `siteOrigins`). S06 creates no record on either name (R10.12).
- **The prod identity in AWS.** `TennisProd-Stateful` defines `mail.courtping.net`, but S06 deploys no prod stack, so
  the identity is created and verified by S11's first prod deploy.
- **Apex mail hardening** (`v=spf1 -all` and DMARC `p=reject` on `courtping.net`, so nobody can send as
  `@courtping.net`) and a stricter DMARC policy on the mail subdomains (S11, R18.6).
- **The legacy identity `winseyjro.uk`.** S06 no longer imports it; the legacy stack keeps using it (R15.3).
- **Root `SPEC.md` and `ARCHITECTURE.md`** (R15.1, as S05 D9 and S07 D4).

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Domain | Unchanged (R15.5; Q2 needs no change) | `git diff --stat main -- backend/src/domain` is empty |
| Ports and repositories | Unchanged ports, unchanged public repository methods (R15.2, R5.4) | `git diff --stat main -- backend/src/application/ports backend/src/adapters/dynamodb` is empty |
| Use cases | Only `NotifyUser.ts`'s doc comment (D34) | `git diff main -- backend/src/application` |
| Polling path | Orchestrator, schedules, court-check queue and DLQ, the worker's mapping and IAM unchanged; the worker changes only through the Better schema (R15.6) | `NotificationEngine.test.ts` S02/S05 cases; App snapshot diff |
| Sync path and API | Unchanged (R15.6) | `PreferencesApi.test.ts`, the S07 blocks of `NotificationEngine.test.ts`, snapshot diff |
| Stateful stacks | Only `SendingDomain` is added (one `AWS::SES::EmailIdentity`, six `AWS::Route53::RecordSet`); tables, user pool and outputs unchanged (R15.7, D35, D36) | Stateful snapshot entries differ from `main` only by the `SendingDomain` resources; `cdk diff` shows only those additions |
| Fixtures and fakes | Existing Better fixtures and fake behaviour unchanged (R15.9, R15.11) | `git diff --stat main -- backend/test/fixtures/better backend/test/fakes` shows only the new fixture |
| Existing tests | Names and outcomes unchanged except the "Existing tests that change" table (R15.10) | Test diff review at each checkpoint |
| Dependencies | Only `@aws-sdk/client-sesv2` (R15.12) | `package.json` diffs; `workspace.test.ts` |
| Legacy stack | Not deployed or edited; `winseyjro.uk` neither imported nor changed (R15.3) | `git diff --stat -- legacy/`; the R10.8 source scan finds no `winseyjro.uk` under `infrastructure/lib/` or `backend/src/` |
| Hosted zone | Imported only; no zone created, changed or deleted, and no record on the apex or `dev.` (R10.11, R10.12) | `SendingDomain.test.ts` (no `AWS::Route53::HostedZone`, exact record names) |
| `legacy/`, `har/`, `docs/reference/`, root `SPEC.md`, `ARCHITECTURE.md` | Untouched (R15.1) | `git diff --stat` |

## References

- [requirements.md](./requirements.md): R1–R18, the Q1–Q10 answers of 2026-12-28, and Q11 (the project domain,
  answered later the same day).
- SES: [custom MAIL FROM domain](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html) (an MX record to
  `feedback-smtp.<region>.amazonses.com` and an SPF TXT record on the MAIL FROM subdomain) and
  [Easy DKIM](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html) (three CNAME
  records; verification can take up to 72 hours after they exist). (Paraphrased.)
- [INFRASTRUCTURE.md](../../../docs/architecture/INFRASTRUCTURE.md): §2 (StageConfig sketch with `senderAddress`,
  `sesIdentity`, `opsEmail`), §4, §5, §6.4 (queues, the notifier column, stream event sources), §6.5 (EmailSending),
  §6.7 (ops topic left unencrypted), §7 (IAM table), §8, §10, §11 (SQS idle polling), §12 items 12 and 14.
- [SOFTWARE_ARCHITECTURE.md](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md): §5.1, §5.2, §7 (entry files and
  factories), §8 (layer rules).
- [DATA_MODEL.md](../../../docs/architecture/DATA_MODEL.md): §2, §3.3, §3.4, §4 AP-04 to AP-08, §5, §8 Q7.
- [SPEC_IMPLEMENTATION_PLAN.md](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md): the S06 entry and the hand-offs
  in the S03, S04, S05 and S07 rows.
- [03-domain-model design](../03-domain-model/design.md): D15, D16, D17, D20 (`EmailComposer`, golden file handed to
  S06).
- [05-court-polling design](../05-court-polling/design.md): D20 (a date with no fetched slots closes its slots), D25
  (approved live fixture capture), D32 (the 422 date error).
- [07-auth-and-preferences-api design](../07-auth-and-preferences-api/design.md): D18 (hand-written grants on
  CourtSubscription), D20 (decoder import from an entry), D30 (bundle invokes that stop before any AWS call); this
  document's format.
- SES: [SNS event destinations](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-add-event-destination-sns.html)
  say SES needs a topic access policy that allows `ses.amazonaws.com` to publish, conditioned on the source account
  and the configuration set's ARN, and that FIFO topics aren't supported. (Paraphrased.)
- SESv2 [service authorization reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_sesv2.html)
  (cited at gate 1, Q8): `SendEmail` is authorised on the identity and the configuration set, and supports
  `ses:FromAddress` and `ses:Recipients`.

## Confirmed facts

Checked in the repository on branch `spec/06-matching-and-notification` (main at `ad494c7`) and in the installed
packages on 2026-12-28.

- **The bug's cause.** `betterApi.ts` declares `action_to_show: z.object({ status: z.string() })`, and
  `BetterApiClient.fetchTimes` turns a failed parse into `BetterApiError("<label>: unexpected body: <path>: <message>")`
  (`BetterApiClient.ts` line 112). Zod 4.6.7's message for `null` against `z.string()` is
  `Invalid input: expected string, received null`, which is exactly the logged text
  `data.N.action_to_show.status: Invalid input: expected string, received null`. So the schema is the cause, and the
  fix is in the schema alone. What Better means by `null` is the hypothesis that task 2 checks (D11).
- **The provider already ignores such entries.** `BetterProvider.isBookable` is `status === "BOOK" && spaces > 0`, and
  the price is parsed only after that filter, so a `null` entry with any price can't fail the court or become a slot.
  `CheckCourtAvailability` closes any stored open slot that the fetch doesn't return open (S05 R5.1), which covers R1.7
  with no code change.
- **The DLQ.** S07 task 15.1 recorded 13 messages in `CourtCheckDlq`, 65 `court check failed` lines from 2026-12-27
  21:00 UTC, all on the newest date (2027-01-02), and one message peeked (`tufnell-park-tennis`, sent at about 21:00
  UTC). S05's `no-such-court` test message (sent 21:03 London on 2026-12-27) may be one of the 13; R17.5's count before
  the purge records what is there.
- **`better-d7.json` isn't byte-identical to the fixture.** `cmp` reports a difference at byte 2: the file is 184 bytes
  of compact JSON, `times-not-viewable-422.json` 223 bytes of indented JSON. They parse to the same value (Node
  `util.isDeepStrictEqual`). Q10's wording ("byte-for-byte the same JSON") was loose, so the task asks before deleting
  (D10).
- **Use cases.** `FindSubscribersForOpenedSlots.execute(changes)` filters `opensSlot()`, queries AP-04 once per
  distinct `CourtDayHour` string, enqueues each user once, makes no enqueue for nobody, and returns
  `{ slotsOpened, keysQueried, usersQueued }`. `NotifyUser.execute(userId)` reads AP-05 first, skips `no-preferences`
  and `inactive`, reads AP-06 for every court × 7 London dates in parallel, filters with `Preferences.wants`, skips
  `no-matching-slots`, compares with `Notification.coversSameSlotsAs` (set equality) and skips `already-notified`,
  then sends and only then records with `deliveryStatus: "sent"`; it returns `recorded`. The mapper writes sorted slot
  IDs and `ttl` = `floor(sentAt / 1000) + 90 days`. Both use cases already meet R4.2–R4.5 and R6.2–R6.7, so S06 wires
  them and changes no logic.
- **Ports.** `UserNotificationMessage` is `{ userId: string(min 1) }`, strict. `EmailSender.send(email)` resolves to a
  message ID; the sender address is adapter configuration. Neither changes (R5.4).
- **Stream handler today.** `createStreamHandler({ decode, logger })` runs Powertools `processPartialResponse` per
  record. Powertools 2.38's `BatchProcessor` passes each `event.Records` object to the record handler unchanged
  (`DATA_CLASS_MAPPING` is the identity for DynamoDB streams), reports a failed DynamoDB record as
  `dynamodb?.SequenceNumber ?? ''`, and throws `FullBatchFailureError` from `clean()` when every record failed, unless
  `throwOnFullBatchFailure: false`. The S02 test `a batch holding only %s rejects with FullBatchFailureError` relies on
  that.
- **Bundle sandbox.** `bundles.test.ts` runs each bundle with `--permission` and no network, no credentials files, and
  `AWS_EC2_METADATA_DISABLED`. A DynamoDB call there fails at credential resolution, before any request.
- **CDK SES (aws-cdk-lib 2.279.0).** `ConfigurationSet` has no ARN attribute, so the ARN is built with
  `Stack.formatArn`. `addEventDestination(id, { destination: EventDestination.snsTopic(topic), events })` itself adds a
  topic-policy statement: `sns:Publish` for `ses.amazonaws.com` on the topic, with `StringEquals` `AWS:SourceAccount`
  and `AWS:SourceArn` = `arn:<partition>:ses:<region>:<account>:configuration-set/<name>`
  (`configuration-set-event-destination.js`). That is the policy SES's documentation asks for, so R10.6's statement
  comes from CDK, not from S06 code. `EmailSendingEvent.BOUNCE` and `COMPLAINT` synthesise as `bounce` and `complaint`.
  `EmailIdentity.fromEmailIdentityName` creates no resource.
- **CDK SES identities in a parent zone (aws-cdk-lib 2.279.0, `email-identity.js`, `route53/lib/util.js`).**
  `Identity.publicHostedZone(zone)` uses the zone's own name as the identity, so it can't name
  `mail.dev.courtping.net` inside `courtping.net`. `Identity` is an abstract class with `value` and `hostedZone`; when
  `hostedZone` is set, `EmailIdentity` itself creates the three DKIM records (`CfnRecordSet` children `DkimDnsToken1`
  to `3`, `CNAME`, TTL 1800, names and values from the identity's attributes) and, with `mailFromDomain`, an `MX`
  (`MailFromMxRecord`, `10 feedback-smtp.<region>.amazonses.com`) and a `TXT` (`MailFromTxtRecord`,
  `v=spf1 include:amazonses.com ~all`). L2 record names that are tokens get the zone name appended
  (`determineFullyQualifiedDomainName`), which is why CDK writes the DKIM records as L1. `RemovalPolicies.of(scope)`
  applies a removal policy to every resource under a construct.
- **cdk-nag 3.1.0.** The AwsSolutions pack has one SNS rule, `SNS3` (publishers must use TLS), which `enforceSSL: true`
  satisfies; it has no SNS encryption rule and no SES rule. A queue that a redrive policy points at counts as a DLQ for
  `SQS3`. So the only new findings are the Notifier's own `TennisFunction` IAM4 and IAM5 (D26).
- **IAM defaults that widen grants.** `SqsEventSource` grants `ChangeMessageVisibility`, `DeleteMessage`,
  `GetQueueAttributes`, `GetQueueUrl` and `ReceiveMessage`, as for the worker (accepted in S02). `TableV2.grant` adds
  `<arn>/index/*` on a table with an index (S07 D18), so the stream handler's CourtSubscription `Query` is
  hand-written. `EmailIdentity.grantSendEmail` would grant `ses:SendEmail` and `ses:SendRawEmail` on the identity alone,
  without the configuration set or the `FromAddress` condition, so it isn't used. `@aws-cdk/aws-iam:minimizePolicies`
  is on, so statements may merge; the tests compare normalised statement sets captured at the first synthesis.
- **Lint.** `eslint-plugin-awscdk`'s recommended set includes `no-construct-in-interface` and
  `no-construct-in-public-property-of-construct` (errors) and `prefer-grants-property` (warning). Props therefore use
  `ITopic` and a plain `SesSending` interface, and public properties are strings and interfaces.
- **No new Stateful output.** The Notifier reads CourtAvailability `Ref`/`Arn` (S02), UserPreferences and
  NotificationHistory `Ref`/`Arn` (S07); the stream handler reads CourtSubscription `Ref`/`Arn` (S07). Each already has
  its Stateful output, so the Stateful templates gain no output (D35). `EmailSending` imports the identity by the
  config name, not by reference, so `SendingDomain` adds none either.
- **`@aws-sdk/client-sesv2` 3.1197.0** exists (`npm view`), the same version as the installed DynamoDB and SQS clients.
- **Test tooling.** ts-jest in `infrastructure/` doesn't type-check, so every infrastructure sub-task also runs
  `npx tsc -p infrastructure`. Jest snapshots sort object keys, so construct creation order doesn't move snapshot
  lines. Git's default diff misaligns the repeated Dev and Prod blocks (S07 16.6), so snapshot diffs are read with
  `git diff --patience`.

## Architecture

### After S06

```mermaid
flowchart LR
    subgraph Stateful["TennisDev-Stateful (tables unchanged)"]
        CA[("CourtAvailability<br/>stream NEW_AND_OLD")]
        CS[("CourtSubscription")]
        UP[("UserPreferences")]
        NH[("NotificationHistory")]
        subgraph SD["SendingDomain (new)"]
            ID["SES identity mail.dev.courtping.net<br/>Easy DKIM, MAIL FROM bounce.mail.dev…"]
        end
    end
    Zone[("Route 53 zone courtping.net<br/>(imported)")]
    ID -- "3 DKIM CNAME, MX, SPF TXT, DMARC TXT" --> Zone
    subgraph App["TennisDev-App"]
        subgraph ENG["NotificationEngine"]
            W["Worker λ<br/>(Better schema fixed)"]
            SH["StreamHandler λ"]
            SHF["StreamHandlerFailures"]
            UNQ["UserNotificationQueue<br/>vis 180 s, 4 d, maxReceive 5"]
            UND["UserNotificationDlq (14 d)"]
            N["Notifier λ (30 s)"]
        end
        subgraph EM["EmailSending"]
            IMP["Sender: identity imported by name"]
            CFG["ConfigurationSet"]
        end
        subgraph MON["Monitoring"]
            OPS["OpsTopic (TLS only)"]
        end
    end
    Better["Better /v2/times"] --> W
    W -- "AP-02 / AP-03" --> CA
    CA -- "INSERT/MODIFY open<br/>batch ≤ 100, window 30 s" --> SH
    SH -. "on failure" .-> SHF
    SH -- "AP-04 Query" --> CS
    SH -- "SendMessageBatch { userId }" --> UNQ
    UNQ -- "batch 10, maxConcurrency 2" --> N
    UNQ -. "after 5 receives" .-> UND
    N -- "AP-05 GetItem" --> UP
    N -- "AP-06 Query" --> CA
    N -- "AP-07 Query / AP-08 PutItem" --> NH
    N -- "SESv2 SendEmail<br/>From alerts@mail.dev.courtping.net" --> CFG
    CFG --- IMP
    IMP -. "same name" .- ID
    CFG -- "bounce, complaint" --> OPS
    OPS -- "email (when opsEmail set)" --> Inbox["Ops inbox"]
    ID -- "email" --> User["User inbox"]
```

### One stream batch

```mermaid
sequenceDiagram
    participant M as stream mapping
    participant H as StreamHandler
    participant D as decodeSlotChange
    participant F as FindSubscribers
    participant CS as CourtSubscription
    participant Q as UserNotificationQueue
    participant P as Powertools BatchProcessor
    M->>H: records (filtered, ≤ 100, up to 30 s window)
    loop each record
        H->>D: decode(record)
        alt throws
            H->>H: log "slot change undecodable" (error), mark record failed
        else REMOVE
            D-->>H: null (skip)
        else SlotChange
            D-->>H: change
        end
    end
    H->>H: log "slot opened" per opening
    alt at least one opening
        H->>F: execute(all decoded changes)
        F->>CS: AP-04 per distinct CourtDayHour (parallel)
        F->>Q: enqueue(distinct users) in batches of 10
        alt ok
            H->>H: log "subscribers queued" { slotsOpened, keysQueried, usersQueued }
        else throws
            H->>H: log "subscribers lookup failed" (error), mark every decoded record failed
        end
    end
    H->>P: processPartialResponse(event, outcome lookup)
    P-->>M: batchItemFailures by SequenceNumber, or FullBatchFailureError when all failed
    M->>M: retry (≤ 2, bisect, ≤ 1 h), then metadata to StreamHandlerFailures
```

### One notifier record

```mermaid
sequenceDiagram
    participant Q as UserNotificationQueue
    participant N as Notifier handler
    participant U as NotifyUser
    participant R as repositories
    participant S as PacedEmailSender → SesEmailSender
    Q->>N: batch ≤ 10 (records one after another)
    N->>N: JSON.parse + UserNotificationMessage + UserId.of
    alt bad body
        N->>N: log "notification failed" (error), record fails
    else
        N->>U: execute(userId)
        U->>R: AP-05 get preferences
        U->>R: AP-06 open slots, courts × 7 dates
        U->>R: AP-07 latest notification
        alt skipped (no-preferences, inactive, no-matching-slots, already-notified)
            N->>N: log "notification skipped" { userId, reason, slotCount }
        else send
            U->>S: send(composed email)
            S->>S: wait until ≥ 1,000 ms after the previous send started
            S-->>U: SES MessageId (or EmailSendError → record fails, no AP-08)
            U->>R: AP-08 put (guarded)
            N->>N: log "user notified" { userId, slotCount, sesMessageId }
            opt AP-08 resolved false
                N->>N: log "notification not recorded" (warn)
            end
        end
    end
    N-->>Q: batchItemFailures (or FullBatchFailureError when all failed)
```

### A message that fails on every receive (R11.5, R11.6)

| Event | Time after send | What happens |
|---|---|---|
| Receives 1–5 | about 0, 3, 6, 9 and 12 minutes | The record fails within seconds and stays hidden for the 180 s visibility timeout each time |
| Next receive | about 15 minutes | SQS moves it to `UserNotificationDlq` instead of a 6th delivery |
| Retention | 4 days | Never reached by a failing message (4 days > 5 × 180 s = 900 s) |

R17.10's 20-minute bound covers the 15 minutes plus poller delay. The 4-day retention is SQS's default, kept explicit:
a message that sits unprocessed (for example while SES is throttled for hours) is still worth processing, because
`NotifyUser` reads the current state, not the state when the message was sent.

## Components and Interfaces

### Better schema (R1)

```ts
// adapters/booking-providers/better/betterApi.ts
export interface BetterSlot {
  readonly starts_at: { readonly format_24_hour: string };
  /** null when Better lists the entry but it can't be booked yet; a missing key is read as null (S06 D1). */
  readonly action_to_show: { readonly status: string | null };
  readonly spaces: number;
  readonly price: { readonly formatted_amount: string };
  readonly date: string;
}

const BetterSlotSchema: z.ZodType<BetterSlot> = z.object({
  starts_at: z.object({ format_24_hour: z.string().regex(START_TIME, "must be HH:mm from 00:00 to 23:59") }),
  // A missing action_to_show, or a status that is a number, object or anything but a string or null, still fails
  // with its path, as before (R1.4).
  action_to_show: z.object({ status: z.string().nullable().default(null) }),
  spaces: z.number().int().nonnegative(),
  price: z.object({ formatted_amount: z.string() }),
  date: z.string().regex(DATE, "must be YYYY-MM-DD"),
});
```

`.default(null)` fills a missing key only; Zod 4 applies a default to `undefined` input and to nothing else, so a
present non-string value still fails. `BetterApiClient` and `BetterProvider` change only in comments: the client's
doc comment says entries may carry a `null` status, and `isBookable`'s comment says why `null` needs no branch (R1.3).
The request, timeout, 422 rule, start-time, spaces, price, date and date-mismatch checks are untouched (R1.6).

### `SqsUserNotificationQueue` (R5)

```ts
// adapters/sqs/SqsUserNotificationQueue.ts — the shape of SqsCourtCheckQueue
export interface FailedUserNotification { readonly userId: string; readonly code: string; readonly message: string }
export class UserNotificationQueueError extends Error {
  override readonly name: string = "UserNotificationQueueError";
  constructor(readonly failures: readonly FailedUserNotification[]) { /* "SQS rejected N message(s): <id> (<code>: <msg>); …" */ }
}
export class SqsUserNotificationQueue implements UserNotificationQueue {
  constructor(private readonly client: Pick<SQSClient, "send">, private readonly queueUrl: string) {}
  /** SendMessageBatch calls of at most 10 entries, entry Id = index in the batch; every batch is sent, then the
   *  failed entries are thrown together (R5.2). A rejected `send` call is rethrown unchanged at once. */
  async enqueue(userIds: readonly UserId[]): Promise<void>;
}
function encode(userId: UserId): string {
  return JSON.stringify(UserNotificationMessage.parse({ userId: userId.value }));   // R5.1
}
```

User IDs are Cognito `sub`s, not personal data on their own, so the error message may name them (R5.2). This mirrors
`SqsCourtCheckQueue` deliberately rather than sharing code with it: the two differ in message type and error name, and
a shared generic would change S02 code for no behaviour gain (D20).

### `SesEmailSender` (R8)

```ts
// adapters/ses/SesEmailSender.ts
export interface SesEmailSenderConfig { readonly senderAddress: string; readonly configurationSetName: string }
export class EmailSendError extends Error {
  override readonly name: string = "EmailSendError";
}
export class SesEmailSender implements EmailSender {
  constructor(private readonly client: Pick<SESv2Client, "send">, private readonly config: SesEmailSenderConfig) {}
  async send(email: OutgoingEmail): Promise<string> {
    // SendEmailCommand({
    //   FromEmailAddress: config.senderAddress,
    //   Destination: { ToAddresses: [email.to] },
    //   Content: { Simple: {
    //     Subject: { Data: email.subject, Charset: "UTF-8" },
    //     Body: { Text: { Data: email.text, Charset: "UTF-8" }, Html: { Data: email.html, Charset: "UTF-8" } },
    //   } },
    //   ConfigurationSetName: config.configurationSetName,
    // })
    // resolves MessageId; a rejection or a missing MessageId → EmailSendError (R8.2, R8.3)
  }
}
/** "<name>: <message>" of the SES error, with every email address replaced by "<address>" (D18). */
export function describeSesError(error: unknown): string;
```

The error has no `cause`: SES messages can name the recipient (for example "Email address is not verified. The
following identities failed the check…: <address>"), and Lambda's runtime and Powertools would serialise a `cause`.
`describeSesError` redacts anything matching `/[^\s<>()",;:@]+@[^\s<>()"',;:@]+/g`. The local part allows `'`
because RFC 5322 does (for example `o'brien@example.com`); Property 3 found this in task 5.3. The SDK's own retry (standard
mode, 3 attempts) stays on, so a throttled send is retried inside the invocation before SQS retries the record (D19).

### `PacedEmailSender` (R6.12)

```ts
// adapters/ses/PacedEmailSender.ts
export interface Pacing {
  readonly minIntervalMs: number;                   // 1,000 in production (Q7)
  readonly nowMs: () => number;                      // Date.now in production
  readonly sleep: (ms: number) => Promise<void>;     // setTimeout in production
}
export class PacedEmailSender implements EmailSender {
  private lastStartMs: number | undefined;
  constructor(private readonly inner: EmailSender, private readonly pacing: Pacing) {}
  async send(email: OutgoingEmail): Promise<string> {
    if (this.lastStartMs !== undefined) {
      const waitMs = this.lastStartMs + this.pacing.minIntervalMs - this.pacing.nowMs();
      if (waitMs > 0) await this.pacing.sleep(waitMs);
    }
    this.lastStartMs = this.pacing.nowMs();          // a failed send still counts: SES saw the request
    return this.inner.send(email);
  }
}
```

One instance per execution environment, built at cold start, so the spacing also holds across warm invocations of the
same container. The notifier processes records one after another, so `send` is never called concurrently; the
property test drives it sequentially (D7). Two containers (`maxConcurrency` 2) can still send at the same moment;
SES then throttles one, and the SDK retry or SQS absorbs it (Q7).

### Stream handler factory (R4)

```ts
// entrypoints/engine/createStreamHandler.ts
export interface StreamHandlerDeps {
  readonly decode: (record: DynamoDBRecord) => SlotChange | null;
  readonly findSubscribers: Pick<FindSubscribersForOpenedSlots, "execute">;   // S06
  readonly logger: LogSink;
}
export type StreamHandler = (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;

return async (event, context) => {
  deps.logger.addContext(context);
  const failed = new Map<DynamoDBRecord, Error>();
  const decoded: { readonly record: DynamoDBRecord; readonly change: SlotChange }[] = [];
  for (const record of event.Records) {
    try {
      const change = deps.decode(record);
      if (change !== null) decoded.push({ record, change });
    } catch (error) {
      deps.logger.error("slot change undecodable", {
        eventID: record.eventID, sequenceNumber: record.dynamodb?.SequenceNumber, error: describeError(error),
      });
      failed.set(record, asError(error));
    }
  }
  const openings = decoded.filter((d) => d.change.opensSlot());
  for (const { record, change } of openings) deps.logger.info("slot opened", { /* S02 attributes */ });
  if (openings.length > 0) {                                                   // R4.11
    try {
      const result = await deps.findSubscribers.execute(decoded.map((d) => d.change));
      deps.logger.info("subscribers queued", { ...result });
    } catch (error) {
      deps.logger.error("subscribers lookup failed", { records: decoded.length, error: describeError(error) });
      for (const { record } of decoded) failed.set(record, asError(error));   // R4.7
    }
  }
  // Powertools builds the response, so a record with no SequenceNumber is still reported as "" and a batch where
  // everything failed still throws FullBatchFailureError, exactly as in S02 (D13).
  const processor = new BatchProcessor(EventType.DynamoDBStreams);
  return processPartialResponse(event, async (record: DynamoDBRecord) => {
    const error = failed.get(record);
    if (error !== undefined) throw error;
  }, processor, { processInParallel: false });
};
```

The use case runs once per batch, not per record, because AP-04's deduplication across records is the point of the
batch (DATA_MODEL.md AP-04). The Powertools processor is then only the reporter: the outcome map is keyed by the
record objects Powertools passes through unchanged (Confirmed facts). Error attributes are plain `{ name, message }`,
because the Powertools Logger copies every own property of an `Error` into the line (S07 lesson), which could carry a
`ValidationError`'s `details` or an SDK error's metadata.

### Notifier handler factory (R6)

```ts
// entrypoints/engine/createNotifierHandler.ts
export interface NotifierHandlerDeps {
  readonly notifyUser: Pick<NotifyUser, "execute">;
  readonly logger: LogSink;
}
export type NotifierHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;
export function createNotifierHandler(deps: NotifierHandlerDeps): NotifierHandler;
```

Per record: parse the body (`JSON.parse`, `UserNotificationMessage.safeParse`, `UserId.of`; any failure is a
`ValidationError` naming the problem, never the body), run `notifyUser.execute(userId)`, then log `user notified`
(`sent`) or `notification skipped`; when `recorded` is false, also `notification not recorded` at warn and the record
still succeeds (R6.9). Any error: `notification failed` at error (`messageId`, `userId` when parsed, `error` as
`{ name, message }`), then rethrow so Powertools reports the record (R6.8). A new `BatchProcessor(EventType.SQS)` per
invocation and `processInParallel: false` (R6.11). The factory imports `UserNotificationMessage` from the port, as the
worker factory imports `CourtCheckMessage` (R13.1).

### Entry files and composition (R13)

```ts
// entrypoints/engine/stream-handler.ts
export const handler: StreamHandler = createStreamHandler({
  decode: decodeSlotChange,                 // the allowed entrypoint → adapter import, unchanged (R13.2)
  findSubscribers: buildFindSubscribers(),
  logger,
});
// entrypoints/engine/notifier.ts
export const handler: NotifierHandler = createNotifierHandler({ notifyUser: buildNotifyUser(), logger });
```

```ts
// composition/findSubscribers.ts
export function buildFindSubscribers(env: StreamHandlerEnv = loadEnv(StreamHandlerEnv)): FindSubscribersForOpenedSlots {
  return new FindSubscribersForOpenedSlots(
    new DynamoSubscriptionRepository(new DynamoTable(documentClient(), env.COURT_SUBSCRIPTION_TABLE)),
    new SqsUserNotificationQueue(sqsClient(), env.USER_NOTIFICATION_QUEUE_URL),
  );
}
// composition/notifyUser.ts
export const SEND_INTERVAL_MS: number = 1_000;   // Q7: the sandbox's 1 email a second
export function buildNotifyUser(env: NotifierEnv = loadEnv(NotifierEnv)): NotifyUser {
  const client = documentClient();
  return new NotifyUser(
    new DynamoPreferencesRepository(new DynamoTable(client, env.USER_PREFERENCES_TABLE)),
    new DynamoSlotRepository(new DynamoTable(client, env.COURT_AVAILABILITY_TABLE)),
    new DynamoNotificationRepository(new DynamoTable(client, env.NOTIFICATION_HISTORY_TABLE)),
    new PacedEmailSender(
      new SesEmailSender(sesClient(), { senderAddress: env.SENDER_ADDRESS, configurationSetName: env.SES_CONFIGURATION_SET }),
      { minIntervalMs: SEND_INTERVAL_MS, nowMs: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
    ),
    new EmailComposer(new CourtCatalogue(COURTS)),
    systemClock,
  );
}
```

```ts
// config/env.ts (additions)
export const StreamHandlerEnv = z.object({
  COURT_SUBSCRIPTION_TABLE: z.string().min(1),
  USER_NOTIFICATION_QUEUE_URL: z.string().min(1),
});
export const NotifierEnv = z.object({
  USER_PREFERENCES_TABLE: z.string().min(1),
  COURT_AVAILABILITY_TABLE: z.string().min(1),
  NOTIFICATION_HISTORY_TABLE: z.string().min(1),
  SENDER_ADDRESS: z.email(),
  SES_CONFIGURATION_SET: z.string().min(1),
});
// composition/clients.ts (addition)
export function sesClient(): SESv2Client;   // created on first use, shared, like sqsClient()
```

`SEND_INTERVAL_MS` lives in the composition file because only the notifier's wiring uses it, as
`workerClock` lives in `composition/checkCourtAvailability.ts`. The sender address appears in no backend file: it
comes from `SENDER_ADDRESS` (R8.4, R10.8).

### `SendingDomain` (StatefulStack, R10.1, R10.11–R10.13, Q11)

```ts
// infrastructure/lib/constructs/SendingDomain.ts
/** An SES identity named `name` whose records CDK writes into `zone`, a parent zone (D37). */
class SubdomainIdentity extends Identity {
  constructor(readonly value: string, readonly hostedZone: IPublicHostedZone) { super(); }
}
export interface SendingDomainProps { readonly config: StageConfig }
export class SendingDomain extends Construct {
  constructor(scope: Construct, id: string, props: SendingDomainProps) {
    super(scope, id);
    // The zone comes through the stage config (every stage sets HOSTED_ZONE), not a value import of config.ts,
    // which S01 R7.3 keeps to bin/app.ts (D40).
    const zone = PublicHostedZone.fromPublicHostedZoneAttributes(this, "Zone", {                  // R10.11
      hostedZoneId: props.config.hostedZone.hostedZoneId, zoneName: props.config.hostedZone.zoneName,
    });
    const name = props.config.sesIdentity;
    new EmailIdentity(this, "Identity", {                                                         // R10.1
      identity: new SubdomainIdentity(name, zone),
      dkimIdentity: DkimIdentity.easyDkim(EasyDkimSigningKeyLength.RSA_2048_BIT),
      mailFromDomain: `bounce.${name}`,                 // MX + SPF TXT written by EmailIdentity (R10.12)
      // no configurationSet, no feedbackForwarding: defaults (R10.7)
    });
    new TxtRecord(this, "Dmarc", { zone, recordName: `_dmarc.${name}`, values: ["v=DMARC1; p=none"] }); // R10.12
    // Prod keeps the identity and its records through a stack deletion or replacement; dev stays disposable (R10.13).
    RemovalPolicies.of(this).apply(props.config.retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY);
  }
}
```

```ts
// infrastructure/lib/stacks/StatefulStack.ts, after UserAuth. Construct ID "SendingDomain" is part of the identity's
// and records' logical IDs; renaming it replaces the identity and its DKIM tokens.
new SendingDomain(this, "SendingDomain", { config });
```

The synthesised Stateful template gains, under `SendingDomain/`: `Identity` (`AWS::SES::EmailIdentity`,
`EmailIdentity` = the stage's `sesIdentity`, `DkimSigningAttributes.NextSigningKeyLength` `RSA_2048_BIT`,
`MailFromAttributes.MailFromDomain` `bounce.<identity>`, no `ConfigurationSetAttributes`, no `FeedbackAttributes`),
`Identity/DkimDnsToken1`–`3` (`CNAME`, `Fn::GetAtt` names and values), `Identity/MailFromMxRecord`,
`Identity/MailFromTxtRecord` and `Dmarc`: 7 resources, all with the stage's removal policy. The zone import creates
nothing. All record names end in the stage's `sesIdentity`, so no record touches `courtping.net` or
`dev.courtping.net` (R10.12), and the two stages' records never share a name. The records use the zone's ID only, so
the Stateful stacks gain no parameter and no output.

### `Monitoring` (AppStack, R10.6)

```ts
export interface MonitoringProps { readonly config: StageConfig }
export class Monitoring extends Construct {
  /** S06 creates the topic for SES events; S08 adds its alarms here (Q5). */
  readonly opsTopic: ITopic;
  constructor(scope: Construct, id: string, props: MonitoringProps) {
    super(scope, id);
    // Unencrypted: CloudWatch alarms (S08) can't publish to an aws/sns-encrypted topic, and a customer-managed key
    // costs about $1 a month (§6.7). enforceSSL adds the TLS-only deny and satisfies AwsSolutions-SNS3.
    const topic = new Topic(this, "OpsTopic", { enforceSSL: true });
    if (props.config.opsEmail !== null) topic.addSubscription(new EmailSubscription(props.config.opsEmail));
    this.opsTopic = topic;
  }
}
```

### `EmailSending` (AppStack, R10)

```ts
/** What NotificationEngine needs from EmailSending; an interface, so the engine's props hold no construct class. */
export interface SesSending {
  readonly senderAddress: string;
  readonly configurationSetName: string;
  /**
   * ses:SendEmail on the identity, the configuration set and each sandbox recipient's identity, for the sender
   * address only (R10.4).
   */
  grantSend(grantee: IGrantable): Grant;
}
export interface EmailSendingProps { readonly config: StageConfig; readonly opsTopic: ITopic }
export class EmailSending extends Construct implements SesSending {
  readonly senderAddress: string;
  readonly configurationSetName: string;
  constructor(scope: Construct, id: string, props: EmailSendingProps) {
    super(scope, id);
    const identity = EmailIdentity.fromEmailIdentityName(this, "Sender", props.config.sesIdentity);   // R10.1
    const configurationSet = new ConfigurationSet(this, "ConfigurationSet");                         // R10.2
    configurationSet.addEventDestination("Reputation", {                                             // R10.3
      destination: EventDestination.snsTopic(props.opsTopic),   // adds the SES publish statement (R10.6)
      events: [EmailSendingEvent.BOUNCE, EmailSendingEvent.COMPLAINT],
    });
    this.senderAddress = props.config.senderAddress;
    this.configurationSetName = configurationSet.configurationSetName;
    // identityArn = identity.emailIdentityArn
    // configurationSetArn = Stack.of(this).formatArn({ service: "ses", resource: "configuration-set",
    //   resourceName: configurationSet.configurationSetName })
    // sandboxRecipientArns = props.config.sandboxRecipients.map((address) =>
    //   Stack.of(this).formatArn({ service: "ses", resource: "identity", resourceName: address }))   // D41
  }
  grantSend(grantee: IGrantable): Grant {
    return Grant.addToPrincipal({
      grantee,
      actions: ["ses:SendEmail"],
      resourceArns: [this.identityArn, this.configurationSetArn, ...this.sandboxRecipientArns],
      conditions: { StringEquals: { "ses:FromAddress": this.senderAddress } },
    });
  }
}
```

No `AWS::SES::EmailIdentity` is synthesised in the App stack (R10.1): the identity belongs to the Stateful stack's
`SendingDomain`, and the App imports it by the same config name, so the grant's identity ARN is
`arn:aws:ses:eu-west-2:<account>:identity/<sesIdentity>` with no cross-stack reference. Each sandbox recipient
adds `arn:aws:ses:eu-west-2:<account>:identity/<address>`, named one by one with no wildcard (D41). `winseyjro.uk` appears
nowhere, so the legacy stack's emails don't change (R15.3). If
`prefer-grants-property` warns on `grantSend`, the task follows the rule's suggestion only if it keeps the statement
exactly as R10.4 says, and records the outcome.

### `NotificationEngine` additions (R11, R12)

```ts
export interface NotificationEngineProps {
  readonly config: StageConfig;
  readonly courtAvailability: ITableV2;
  readonly userPreferences: ITableV2;
  readonly courtSubscription: ITableV2;
  readonly notificationHistory: ITableV2;   // S06: AP-07, AP-08
  readonly email: SesSending;               // S06: SENDER_ADDRESS, SES_CONFIGURATION_SET and the SES grant
}

// In the existing stream-handler mapping, one new prop (R4.10, Q4):
//   maxBatchingWindow: Duration.seconds(30),

// After the subscription-sync block, so every existing construct and logical ID stays where it was (R11.9):
const userNotificationDlq = this.queue("UserNotificationDlq", { retentionPeriod: FAILURE_RETENTION });
const userNotificationQueue = this.queue("UserNotificationQueue", {
  visibilityTimeout: Duration.seconds(180),            // 6 × the Notifier's 30 s
  retentionPeriod: Duration.days(4),                    // > 5 × 180 s
  deadLetterQueue: { queue: userNotificationDlq, maxReceiveCount: 5 },
});
const notifier = new TennisFunction(this, "Notifier", {
  entry: entry("engine/notifier"),
  timeout: Duration.seconds(30),                        // a batch of 10 sends paced 1 s apart takes about 10 s
  environment: {
    USER_PREFERENCES_TABLE: props.userPreferences.tableName,
    COURT_AVAILABILITY_TABLE: table.tableName,
    NOTIFICATION_HISTORY_TABLE: props.notificationHistory.tableName,
    SENDER_ADDRESS: props.email.senderAddress,
    SES_CONFIGURATION_SET: props.email.configurationSetName,
  },
});
// None of these three tables has an index, so table.grant adds no index/* resource (R12.2, R12.3).
props.userPreferences.grant(notifier.fn, "dynamodb:GetItem");                       // AP-05
table.grant(notifier.fn, "dynamodb:Query");                                          // AP-06
props.notificationHistory.grant(notifier.fn, "dynamodb:Query", "dynamodb:PutItem");  // AP-07, AP-08
props.email.grantSend(notifier.fn);                                                  // R10.4
notifier.fn.addEventSource(new SqsEventSource(userNotificationQueue, {
  batchSize: 10, reportBatchItemFailures: true, maxConcurrency: 2,                   // R11.4
}));

// Stream handler: AP-04 and the enqueue (R11.7, R12.1). Hand-written Query because CourtSubscription has an index.
streamHandler.fn.addEnvironment("COURT_SUBSCRIPTION_TABLE", props.courtSubscription.tableName);
streamHandler.fn.addEnvironment("USER_NOTIFICATION_QUEUE_URL", userNotificationQueue.queueUrl);
streamHandler.fn.addToRolePolicy(new PolicyStatement({
  actions: ["dynamodb:Query"], resources: [props.courtSubscription.tableArn],
}));
userNotificationQueue.grant(streamHandler.fn, "sqs:SendMessage");   // SendMessageBatch is authorised by SendMessage
```

The stream handler's existing construct, timeout and mapping keep their IDs; the mapping is updated in place (a new
`MaximumBatchingWindowInSeconds`), which keeps its shard position. The Notifier's mapping has no batching window of its
own: SQS delivers whatever is waiting, and a window would only add latency (D24).

### `AppStack` and `StageConfig` (R10.5)

```ts
// infrastructure/lib/config.ts
export interface StageConfig {
  // …existing fields…
  /** From address of every notification email (S06 Q11). Must be in the sesIdentity domain. */
  readonly senderAddress: string;
  /** The stage's SES domain identity, created by the Stateful stack's SendingDomain (S06 Q11). */
  readonly sesIdentity: string;
  /** Subscribed to the ops topic. null until supplied: dev's in the S06 deploy task, prod's in S11 (S06 Q5). */
  readonly opsEmail: string | null;
  /** The public zone SendingDomain writes the identity's records into; HOSTED_ZONE in both stages (S06 D40). */
  readonly hostedZone: { readonly hostedZoneId: string; readonly zoneName: string };
  /** SES sandbox recipients whose identities the Notifier's grant must also name; S11 empties it (S06 D41). */
  readonly sandboxRecipients: readonly string[];
}
// Committed on purpose, as ACCOUNT_ID is: a zone ID isn't secret, and an explicit ID keeps synth free of lookups.
// The zone was created by the domain registration and stays outside CloudFormation (S06 R10.11).
export const HOSTED_ZONE = { hostedZoneId: "Z06216701Z8B7HOAH2L28", zoneName: "courtping.net" } as const;
// dev:  senderAddress "alerts@mail.dev.courtping.net", sesIdentity "mail.dev.courtping.net", opsEmail null (until 15.2)
// prod: senderAddress "alerts@mail.courtping.net",     sesIdentity "mail.courtping.net",     opsEmail null (until S11)
// both: hostedZone HOSTED_ZONE, as both stages' env uses ACCOUNT_ID
// dev:  sandboxRecipients ["winseyjro@googlemail.com"]; prod: sandboxRecipients [] (D41)
```

```ts
// infrastructure/lib/stacks/AppStack.ts — created before the engine, which needs them
const monitoring = new Monitoring(this, "Monitoring", { config: props.config });
const email = new EmailSending(this, "EmailSending", { config: props.config, opsTopic: monitoring.opsTopic });
new NotificationEngine(this, "NotificationEngine", { /* existing */, notificationHistory: props.tables.notificationHistory, email });
new PreferencesApi(this, "PreferencesApi", { /* unchanged */ });
```

Logical IDs come from construct paths, not creation order, and Jest snapshots sort keys, so creating `Monitoring` and
`EmailSending` first moves nothing (D23). Their paths, `Monitoring/OpsTopic` and `EmailSending/ConfigurationSet`, are
fixed from the first synthesis; S08 adds to `Monitoring` without renaming it.

### Dev trigger (R16)

- `RESOURCE_TABLE` gains `notifierLogs` (`NotificationEngineNotifierLogs<hash>`, `AWS::Logs::LogGroup`) and
  `UserNotificationDlq` (`NotificationEngineUserNotificationDlq<hash>`, `AWS::SQS::Queue`), with the hashes captured
  from the first S06 synthesis; the drift test checks both against the `TennisDev-App` snapshot as it does the others.
- The stream-handler read's pattern becomes `{ $.message = "slot opened" || $.message = "subscribers queued" }`, and
  the summary counts each message separately, so the `slot opened` count is unchanged.
- One new read of the notifier log group with
  `{ $.message = "user notified" || $.message = "notification skipped" || $.message = "notification failed" }`.
- The summary prints `subscribers queued`, `user notified`, `notification skipped` and `notification failed` counts,
  and the `UserNotificationDlq` depth next to the other queues. A non-empty `UserNotificationDlq` or any
  `notification failed` line makes the exit code 1, as a `court check failed` line or a non-empty queue does (D29).
- Account and region checks, exit-code meanings and every other line stay as they are (R16.3). The notifier runs up to
  30 s (batching window) plus a few seconds after the worker, so the README and the evidence use `--wait 90`.

## Data Models

### Log lines

| Lambda | Message | Level | Attributes | Since |
|---|---|---|---|---|
| stream-handler | `slot opened` | info | `courtId`, `date`, `startTime`, `spaces`, `costPence`, `eventName` | S02, unchanged |
| stream-handler | `slot change undecodable` | error | `eventID`, `sequenceNumber`, `error` (`name`, `message`) | S06 |
| stream-handler | `subscribers queued` | info | `slotsOpened`, `keysQueried`, `usersQueued` | S06 |
| stream-handler | `subscribers lookup failed` | error | `records` (decoded records failed), `error` (`name`, `message`) | S06 |
| notifier | `user notified` | info | `userId`, `slotCount`, `sesMessageId` | S06 |
| notifier | `notification skipped` | info | `userId`, `reason` (`no-preferences`, `inactive`, `no-matching-slots`, `already-notified`), `slotCount` | S06 |
| notifier | `notification not recorded` | warn | `userId`, `sesMessageId` | S06 |
| notifier | `notification failed` | error | `messageId` (SQS), `userId` (when the body parsed), `error` (`name`, `message`) | S06 |

No line holds an email address, a name, a message body or validation details; `EmailSendError` messages are redacted
(D18). User IDs are Cognito `sub`s.

### Queue message

`UserNotificationQueue` body, unchanged from S03: `{"userId":"26b2f2d4-3061-7064-fe0d-4070e68b3de3"}`. The
notifier rejects anything else, including extra keys (the schema is strict) and an ID that `UserId.of` refuses.

### SES request

| `SendEmail` field | Value |
|---|---|
| `FromEmailAddress` | `SENDER_ADDRESS` (`alerts@mail.dev.courtping.net` in dev) |
| `Destination.ToAddresses` | `[email.to]`, the preferences' email |
| `Content.Simple.Subject` | `{ Data: email.subject, Charset: "UTF-8" }` |
| `Content.Simple.Body.Text` / `.Html` | `{ Data: email.text / email.html, Charset: "UTF-8" }` |
| `ConfigurationSetName` | `SES_CONFIGURATION_SET` |

No `ReplyToAddresses`, `EmailTags`, `ListManagementOptions` or `FromEmailAddressIdentityArn`. The IAM evaluation uses
the identity SES resolves for the From address in the caller's account (D22, Risks) and, while the account is in the
sandbox, the verified recipient's identity too (D41, confirmed by task 15.8's first send).

### NotificationHistory item written (AP-08)

```json
{ "userId": "26b2f2d4-3061-7064-fe0d-4070e68b3de3", "sentAt": "2027-01-03T21:05:12.345Z",
  "slotIds": ["tennis-court-outdoor#2027-01-05#18:00", "tennis-court-outdoor#2027-01-05#19:00"],
  "slotCount": 2, "deliveryStatus": "sent", "sesMessageId": "0102019…-000000", "ttl": 1806613512 }
```

Built by the S04 mapper, unchanged (R6.7): sorted slot IDs, `ttl` 90 days after `sentAt` in whole seconds.

### Golden files (R9)

`backend/test/fixtures/emails/<case>.subject.txt`, `<case>.text.txt` and `<case>.html`, one set per case, compared
byte for byte with the composer's output. Cases, all with fixed inputs built in the test (no clock):

| Case | Recipient | Slots |
|---|---|---|
| `one-slot` | `Alice` | one slot, `tennis-court-outdoor`, 2027-01-05 18:00, £12.85, 1 space |
| `two-courts` | `Alice` | three slots on two courts and two dates, given out of order |
| `dropped-court` | `Alice` | one slot on a court the test catalogue doesn't hold (shown by ID) |
| `no-name` | no name | one slot |
| `escaped-name` | `<b>"Tom" & 'Jerry'</b>` | one slot |

The test writes or overwrites the files only when run with `UPDATE_GOLDEN=1` (for example
`UPDATE_GOLDEN=1 npx jest --selectProjects unit -- backend/test/unit/application/services/EmailComposer.golden.test.ts`);
without it a missing file fails the test (R9.2). `npm run verify` never sets it. Files are written with `\n` line
endings and no trailing newline added, so the bytes are exactly what `compose` returned.

### Recorded fixture (R2)

`backend/test/fixtures/better/times-<court>-<YYYY-MM-DD>.json`: the body of one
`GET https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/<court>/v2/times?date=<date>`
with the client's four headers, stored as returned. `<date>` is the newest date of the window (London today + 6).
It holds at least one entry with `action_to_show.status` `null`. `betterFixtures.ts` gains the name in its
`BetterFixture` union and the capture date and London time in its doc comment (R2.1).

### Stage configuration values

| Stage | `senderAddress` | `sesIdentity` | MAIL FROM | DMARC record | `opsEmail` |
|---|---|---|---|---|---|
| prod | `alerts@mail.courtping.net` | `mail.courtping.net` | `bounce.mail.courtping.net` | `_dmarc.mail.courtping.net` | `null` until S11 |
| dev | `alerts@mail.dev.courtping.net` | `mail.dev.courtping.net` | `bounce.mail.dev.courtping.net` | `_dmarc.mail.dev.courtping.net` | `null` until task 15.2 sets the address you give |

`HOSTED_ZONE`: `courtping.net`, ID `Z06216701Z8B7HOAH2L28` (supplied by you in task 11.1, public zone), and each
stage's `hostedZone` is `HOSTED_ZONE` (D40). `sandboxRecipients`: dev `["winseyjro@googlemail.com"]`, prod `[]`
(R10.14, D41). The name plan (Q11): `courtping.net` and
`dev.courtping.net` for the websites (S09), `mail.courtping.net` and `mail.dev.courtping.net` for SES (S06).

### Infrastructure values

| Setting | Value | Requirement |
|---|---|---|
| Notifier | `TennisFunction`, 30 s, 256 MB, the five variables | R11.1 |
| `UserNotificationQueue` | visibility 180 s, retention 4 days, redrive to the DLQ after 5 receives, SSE-SQS, TLS only | R11.2, R11.6 |
| `UserNotificationDlq` | retention 14 days, SSE-SQS, TLS only, no consumer | R11.3 |
| Notifier mapping | batch 10, `ReportBatchItemFailures`, `maxConcurrency` 2 | R11.4 |
| Stream-handler mapping | as S02 plus `MaximumBatchingWindowInSeconds` 30 | R4.10 |
| Stream handler | unchanged ID and 10 s timeout; `COURT_SUBSCRIPTION_TABLE`, `USER_NOTIFICATION_QUEUE_URL` | R11.7 |
| Configuration set | one, no name, one event destination (`bounce`, `complaint` → ops topic) | R10.2, R10.3 |
| SES identity (Stateful) | domain `sesIdentity`, Easy DKIM RSA 2048, MAIL FROM `bounce.<sesIdentity>` (fallback to the SES default on MX failure), no default configuration set | R10.1, R10.7 |
| DNS records (Stateful) | 3 DKIM `CNAME` (TTL 1800), `MX` and SPF `TXT` on the MAIL FROM domain, DMARC `TXT` `v=DMARC1; p=none`; removal policy from `retainData` | R10.12, R10.13 |
| Ops topic | standard, unencrypted, `enforceSSL`, email subscription only when `opsEmail` is set | R10.6 |

### IAM statements (R12)

| Role | Statements (exact, after normalisation) |
|---|---|
| stream-handler | X-Ray write on `*`; stream read (4 actions) on the CourtAvailability stream ARN (`DynamoEventSource`); `sqs:GetQueueAttributes`, `GetQueueUrl`, `SendMessage` on `StreamHandlerFailures` (`SqsDlq`); `dynamodb:Query` on the CourtSubscription table ARN (hand-written, no index); `sqs:SendMessage` on `UserNotificationQueue` |
| notifier | X-Ray write on `*`; `dynamodb:GetItem` on UserPreferences; `dynamodb:Query` on CourtAvailability; `dynamodb:Query` and `dynamodb:PutItem` on NotificationHistory; `sqs:ChangeMessageVisibility`, `DeleteMessage`, `GetQueueAttributes`, `GetQueueUrl`, `ReceiveMessage` on `UserNotificationQueue` (`SqsEventSource`); `ses:SendEmail` on the identity ARN, the configuration-set ARN and the identity ARN of each `sandboxRecipients` address (dev: `identity/winseyjro@googlemail.com`; prod: none; D41) with `StringEquals` `ses:FromAddress` = the sender |

Resource policies: the two new queues' TLS-only deny; the ops topic's TLS-only deny and CDK's SES publish statement
(`ses.amazonaws.com`, `AWS:SourceAccount`, `AWS:SourceArn` = the configuration set).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The properties test the Better schema through `BetterProvider`, the two new adapters, the pacing decorator and the two
handler factories, with the real use cases on the S03 in-memory fakes and recording SDK clients. The use cases' own
rules (AP-04 deduplication, AP-05 to AP-08 ordering, set equality) already have S03 properties, which stay as they
are. The infrastructure criteria (R10–R12), the bundles (R13) and the dev trigger (R16) are checked with example and
template tests, R14 and R15 by review, and R17 by your evidence.

Reflection on the prework merged its candidates: R1.1, R1.2, R1.3 and R1.5 are one metamorphic property over the
provider; R1.4 stays example-based, because a handful of wrong status types covers it. R5.1–R5.3 are one adapter
property with the round trip as its body check, and R8.1–R8.3 one SES property. R4.1–R4.7 and R4.11 are one
model-based property of the stream handler. R6.1–R6.8 and R7.1 are one model-based property of the notifier; R6.10
stays separate, because the first property says nothing about a second run. R6.12 is its own property.

### Property 1: Entries that can't be booked yet change nothing

For any Better response that the client accepts (generated as in S02 Property 6: start times, string statuses, spaces,
prices and extra fields), and any set of extra entries whose `action_to_show` is `{ "status": null }` or `{}`, with any
start time, spaces and price string (including prices `parsePence` would reject), inserted at any positions, the
client resolves for the response with the extra entries, returns every extra entry with `status` `null`, and the
provider returns exactly the same CourtSlots, in the same order, as for the response without them.

**Validates: Requirements 1.1, 1.2, 1.3, 1.5**

### Property 2: The user-notification adapter sends each user once, in batches of ten, and reports every rejection

For any list of distinct valid user IDs (0 to 35) and any scripted set of entries that SQS reports in `Failed`, the
adapter makes `ceil(n / 10)` `SendMessageBatch` calls with at most 10 entries each, in list order, to the given queue
URL; every body, parsed with `UserNotificationMessage` and `UserId.of`, gives back the user ID it was built from, and
the bodies cover the list exactly once; and the call resolves when nothing failed, and otherwise rejects, after every
batch was sent, with one `UserNotificationQueueError` whose failures name exactly the failed entries' user IDs, codes
and messages.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 3: The SES adapter sends exactly the composed email and never leaks an address in an error

For any composed email (any recipient address, subject, text and HTML, including non-ASCII and the five escaped
characters) and any sender address and configuration-set name, the adapter makes one `SendEmail` call whose input is
exactly the R8.1 mapping and resolves to the response's `MessageId`. For any SES failure (a rejection with any error
name and a message that may contain one or more email addresses, or a response with no `MessageId`), it rejects with an
`EmailSendError` whose message contains the SES error name and no substring that is an email address from the input
or the SES message.

**Validates: Requirements 8.1, 8.2, 8.3**

### Property 4: Sends start at least a second apart, and never wait longer than needed

For any sequence of sends through one `PacedEmailSender`, with any time between the calls (0 to 3,000 ms on a manual
clock), any time each inner send takes, and any inner sends that reject, each inner send starts at least 1,000 ms after
the previous one started, each wait is exactly `max(0, 1,000 − elapsed since the previous start)`, the first send
doesn't wait, and each call resolves or rejects with exactly what the inner sender gave.

**Validates: Requirements 6.12**

### Property 5: A stream batch queues exactly the subscribers of what opened, and reports exactly what failed

For any CourtSubscription contents and any batch of stream records drawn from openings (INSERT open, MODIFY closed to
open), open-to-open MODIFYs, REMOVEs and records that fail to decode (with and without a `SequenceNumber`), and any
failure mode (none, AP-04 rejects, the enqueue rejects), the stream handler built with the real
`FindSubscribersForOpenedSlots` on the in-memory subscription repository and a recording queue:

- calls Find_Subscribers exactly once, with the changes of every decoded record, when at least one decoded record
  opens a slot, and never otherwise, and then writes no `subscribers queued` line;
- with no failure, enqueues in one call exactly the union of the subscribers of the batch's distinct Opened_Keys, each
  once, or makes no enqueue call when that union is empty, and logs `subscribers queued` with the counts;
- reports exactly the records that failed to decode, plus, when a port failed, every decoded record, each by its
  `SequenceNumber` (`""` when it has none), and rejects with `FullBatchFailureError` exactly when every record failed;
- logs one `slot opened` line per opening and one `slot change undecodable` line per record that failed to decode.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.11**

### Property 6: A notifier batch emails each user at most once, with exactly their matching slots

For any stored preferences (missing, paused or active, over the catalogue courts and one the catalogue doesn't hold),
stored slots (open and closed, on and off the Notification_Week), prior notifications, and any batch of up to 10 SQS
records (valid messages, repeated user IDs, bodies that aren't JSON, fail the schema or hold an invalid user ID), with
any sends made to fail, the notifier built with the real `NotifyUser` on the in-memory fakes, a recording sender and a
fixed clock:

- processes the records in order and makes at most one send that resolves per distinct user (a user whose send
  rejected may be sent to again by a later record for them in the same batch);
- sends a user an email exactly when their preferences are active and their Matching_Slots (computed by the test from
  the stored data and `Preferences.wants`) are non-empty and differ from the latest notification's set at the time
  the record is processed, and that email's slots are exactly the Matching_Slots;
- records a notification after, and only after, each send that resolved, and none for a send that rejected;
- reports exactly the records with a bad body or a rejected send in `batchItemFailures` (or rejects with
  `FullBatchFailureError` when all failed), and logs one `user notified`, `notification skipped` or
  `notification failed` line per record, none holding an email address.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.11, 7.1**

### Property 7: Processing the same messages again sends nothing new

For any stored state and any batch of valid messages whose sends succeed, processing the batch a second time with the
same clock and no change to the stored preferences or slots sends no email, records no notification and reports no
failure, and every record of the second run logs `notification skipped`: with `already-notified` for each user the
first run emailed, and with the first run's reason for every other user.

**Validates: Requirements 6.10**

## Error Handling

| Scenario | Where | Response | Recovery |
|---|---|---|---|
| Better entry with `status` `null` or no `status` | Better schema | Accepted, status `null`; not a slot | none needed; a stored slot that turns into one is closed (AP-03) |
| Better entry with a missing `action_to_show` or a non-string, non-null status | Better schema | `BetterApiError` naming the date and field; the date fails, the court check fails after the other dates (S05) | SQS retries ×5, then `CourtCheckDlq` (Q3) |
| Stream record can't be decoded | stream handler | `slot change undecodable` (error), record reported by `SequenceNumber` (`""` if none, which Lambda treats as a whole-batch failure); the rest still processed | Retried ≤ 2 times with bisect, then metadata to `StreamHandlerFailures` |
| AP-04 query or enqueue fails (throttling, `UserNotificationQueueError`) | stream handler | `subscribers lookup failed` (error); every decoded record reported, or `FullBatchFailureError` when that is every record | Batch retried and bisected; users already queued may be queued again, which AP-07 absorbs |
| Every record of a stream batch fails | Powertools | `FullBatchFailureError` thrown, as in S02 | Lambda retries the batch (bisect), then `StreamHandlerFailures` |
| Notifier message body not JSON, fails the schema, or bad user ID | notifier | `notification failed` (error, no body), record reported | 5 receives, then `UserNotificationDlq` (about 15 min) |
| Preferences missing or paused | `NotifyUser` | `notification skipped` (`no-preferences`, `inactive`) | none; stale subscription rows are expected (AP-12) |
| A stored item is corrupt | repository mapper | `ValidationError` naming the item key; record fails | 5 receives, then DLQ; fix the item |
| SES rejects (throttling, not verified in the sandbox, quota) | `SesEmailSender` | `EmailSendError` (SES name and redacted message); no AP-08; record reported | SDK retry inside the call, then SQS ×5, then DLQ. A recipient that isn't verified in the sandbox fails every time and ends in the DLQ |
| SES accepts but AP-08 fails | `NotifyUser` | record fails after the email went out | The retry sends the email again (DATA_MODEL.md AP-08 accepts this) |
| AP-08 resolves false (same `sentAt` already stored) | notifier | `notification not recorded` (warn); record succeeds | none; the next opening compares with the stored latest |
| Every record of a notifier batch fails | Powertools | `FullBatchFailureError`; Lambda retries the batch | as for one record |
| Notifier times out (30 s) | Lambda | whole batch returns to the queue after the visibility timeout | Messages already sent and recorded are skipped on retry (AP-07) |
| Email bounces or is complained about | SES | event to the ops topic; email to `opsEmail` when set | You read it; nothing automatic (out of scope) |
| `opsEmail` unset | Monitoring | topic with no subscription; bounces published and dropped | Set it (dev: task 15.2; prod: S11) |
| `SENDER_ADDRESS` missing or not an address at cold start | `config/env.ts` | `ValidationError` naming the variable; every invocation fails | Fix the deploy; messages wait in the queue up to 4 days |

## Testing Strategy

Unit tests and property tests run in the `unit` project with no Docker; integration tests in the `integration` project
on DynamoDB Local; infrastructure tests with `aws-cdk-lib/assertions` in the infrastructure workspace; dev-trigger
tests in `scripts/test`. New files use S06 requirement numbers in their names, for example
`describe("R4.11 a batch that opens nothing makes no lookup", ...)`; new blocks in existing files are prefixed `S06`.
Existing cases change only as "Existing tests that change" lists.

### Unit tests

- **Better** (`BetterApiClient.test.ts`, S06 block): an entry with `status: null` and one with `action_to_show: {}`
  are returned with status `null` (R1.1, R1.2); `action_to_show` missing, `null`, a string, and `status` as a number,
  `true`, an object and an array each throw `BetterApiError` naming the date and the field (R1.4). `BetterProvider.test.ts`,
  S06 block: a body mixing BOOK, FULL and `null` entries gives only the BOOK slots, and a `null` entry with an odd
  price doesn't fail (R1.3); the recorded fixture gives exactly one open slot per bookable entry, computed from the
  JSON by the test (R2.4).
- **Court check with the real provider** (new `CheckCourtAvailability.nullStatus.test.ts`): `BetterProvider` over an
  injected fetch and `InMemorySlotRepository`: a slot stored open whose entry is now `null` is closed with AP-03
  (R1.7); a date whose body holds BOOK, other strings and `null` entries records no failed date and the check
  resolves (R3.2). Every test here uses `forbidLiveFetch` (R2.6).
- **`SqsUserNotificationQueue.test.ts`**, with a recording client as `SqsCourtCheckQueue.test.ts` uses: 1, 10, 11 and
  25 users; the body is exactly `{"userId":"…"}`; a `Failed` entry in the first of three batches still sends the other
  two and throws naming that user; a rejected `send` is rethrown unchanged; no call for an empty list (R5.1, R5.2).
- **`SesEmailSender.test.ts`**: the exact `SendEmailCommand` input for the golden `one-slot` email (R8.1); the
  `MessageId` is returned (R8.2); a rejected call with SES's "Email address is not verified" message naming the
  recipient gives an `EmailSendError` whose message names the SES error and has `<address>` in place of the address;
  a response with no `MessageId` gives `EmailSendError`; the error has no `cause` (R8.3).
- **`PacedEmailSender.test.ts`**: two sends 200 ms apart wait 800 ms; two sends 1,500 ms apart don't wait; a rejected
  send still starts the interval.
- **Golden files** (new `EmailComposer.golden.test.ts`): the five cases of Data Models, subject, text and HTML each
  compared byte for byte; a missing golden file fails with a message naming `UPDATE_GOLDEN=1` (R9.1, R9.2).
- **Stream handler** (`createStreamHandler.test.ts`, S06 block, with a real `FindSubscribersForOpenedSlots` on
  `InMemorySubscriptionRepository` and `RecordingUserNotificationQueue`): an INSERT for a key with two subscribers
  enqueues both once and logs `subscribers queued` with `slotsOpened` 1, `keysQueried` 1, `usersQueued` 2 (R4.2,
  R4.8); a 10:00 and a 10:30 opening on one court-day make one query (R4.2); an open-to-open MODIFY alone makes no
  call and no line (R4.3, R4.11); openings nobody subscribes to make no enqueue (R4.4); a decode failure is logged
  with `eventID`, `sequenceNumber` and the error, and the openings in the same batch are still queued (R4.6); a
  failing AP-04 and a failing enqueue each report every decoded record and log `subscribers lookup failed` (R4.7).
- **Notifier** (new `createNotifierHandler.test.ts`, with the real `NotifyUser` on the in-memory fakes,
  `RecordingEmailSender`, `FixedClock` and `RecordingLogSink`, and a new fixture
  `backend/test/fixtures/events/sqs-user-notification.json`): a matching user is emailed and `user notified` carries
  `userId`, `slotCount` and `sesMessageId` (R6.1, R6.7); each skip reason logs `notification skipped` with that
  reason (R6.2, R6.5, R6.6); a rejected send reports the record, records nothing and logs `notification failed`
  without the address (R6.8); a repository whose `record` resolves false logs `notification not recorded` and the
  record succeeds (R6.9); a body that isn't JSON, `{}`, `{"userId":"x","extra":1}` and `{"userId":"NOT-A-UUID"}` each
  fail with no use-case call (R6.1); a held first send keeps the second record from starting (R6.11); two messages for
  one user in one batch send once (R7.1).
- **Config and composition**: `StreamHandlerEnv` and `NotifierEnv` read exactly their variables, and
  `SENDER_ADDRESS` must be an address, with no value in the error (R8.4); `buildFindSubscribers` and `buildNotifyUser`
  build their use cases from an explicit env without an AWS call, and without an env name the missing variable;
  `sesClient()` returns one shared client.
- **Architecture** (`entrypoint-layout.test.ts`): the notifier entry and factory, the stream handler's builder, the
  `UserNotificationMessage` contract defined only in its port and imported by value by the adapter and the notifier
  factory (R13.1, R13.2).

### Property-based tests

**Library:** fast-check 5.0.1 (`import * as fc from "fast-check"`), already a root dev dependency. Each property is one
test with `numRuns: 100` and a comment tag `Feature: 06-matching-and-notification, Property N: <title>`. Oracles are
plain conditions and loops over the generated data, not calls to the code under test. Generators reuse
`backend/test/unit/domain/preferences/arbitraries.ts` (`preferencesArb`, `PREFERENCES_CATALOGUE`, `uuidArb`), the S03
slot and notification arbitraries, `streamFixtures.ts` and the S02 Better entry arbitrary. `fc.record` builds
null-prototype objects, so expected values are written as plain literals.

| Property | File |
|---|---|
| 1 | `backend/test/unit/adapters/booking-providers/better/BetterProvider.nullStatus.property.test.ts` |
| 2 | `backend/test/unit/adapters/sqs/SqsUserNotificationQueue.property.test.ts` |
| 3 | `backend/test/unit/adapters/ses/SesEmailSender.property.test.ts` |
| 4 | `backend/test/unit/adapters/ses/PacedEmailSender.property.test.ts` |
| 5 | `backend/test/unit/entrypoints/engine/createStreamHandler.property.test.ts` |
| 6, 7 | `backend/test/unit/entrypoints/engine/createNotifierHandler.property.test.ts` |

### Integration tests (DynamoDB Local)

One file, `backend/test/integration/notificationPath.test.ts`: subscription rows and preferences written with the S04
repositories; a stream batch through the real stream handler on `DynamoSubscriptionRepository` and a recording queue
enqueues the subscribed users; each enqueued body through the real notifier on `DynamoPreferencesRepository`,
`DynamoSlotRepository`, `DynamoNotificationRepository` and a `RecordingEmailSender` sends one email with the matching
slots and stores one NotificationHistory item with sorted `slotIds`, `slotCount`, `deliveryStatus` `sent`,
`sesMessageId` and a `ttl` 90 days after `sentAt` (R6.7); the same body again sends nothing (R6.10).

### Infrastructure tests

- `infrastructure/test/Monitoring.test.ts`: one standard topic with no name and no KMS key; the topic policy denies
  `sns:Publish` without TLS; with `opsEmail` set, one `email` subscription to it; with `null`, none (R10.6).
- `infrastructure/test/SendingDomain.test.ts` (a bare stack per stage config): exactly one
  `AWS::SES::EmailIdentity` whose `EmailIdentity` is the stage's `sesIdentity`, with
  `DkimSigningAttributes.NextSigningKeyLength` `RSA_2048_BIT`, `MailFromAttributes.MailFromDomain`
  `bounce.<sesIdentity>`, and no `ConfigurationSetAttributes` or `FeedbackAttributes` (R10.1, R10.7); exactly six
  `AWS::Route53::RecordSet`, all with `HostedZoneId` the config's `hostedZone.hostedZoneId`: three `CNAME` whose `Name` and
  `ResourceRecords` are the identity's `DkimDnsTokenName1`–`3` and `DkimDnsTokenValue1`–`3` attributes, one `MX`
  `10 feedback-smtp.eu-west-2.amazonses.com` and one `TXT` `"v=spf1 include:amazonses.com ~all"` on
  `bounce.<sesIdentity>.`, and one `TXT` `"v=DMARC1; p=none"` on `_dmarc.<sesIdentity>.`; no record named the zone
  apex or `dev.<zone>` (R10.12); no `AWS::Route53::HostedZone` (R10.11); every one of the seven resources has
  `DeletionPolicy` and `UpdateReplacePolicy` `Retain` with `retainData: true` and `Delete` with `false` (R10.13);
  the construct paths `SendingDomain/Identity`, `…/Identity/DkimDnsToken1`–`3`, `…/MailFromMxRecord`,
  `…/MailFromTxtRecord` and `SendingDomain/Dmarc` (logical IDs captured at the first synthesis and pinned).
- `infrastructure/test/EmailSending.test.ts` (with a `Monitoring` in the same bare stack): no
  `AWS::SES::EmailIdentity` (R10.1); one `AWS::SES::ConfigurationSet` with no `Name` (R10.2); one event
  destination, enabled, `MatchingEventTypes` exactly `bounce` and `complaint`, SNS destination the ops topic (R10.3);
  the topic policy's SES statement with `ses.amazonaws.com`, the account and the configuration set's ARN (R10.6);
  `grantSend` on a test role gives exactly the R10.4 statement, its resources exactly the identity, the set and each
  sandbox recipient's identity ARN with two recipients, and the identity and the set alone with `[]` (R10.4, D41).
- `infrastructure/test/NotificationEngine.test.ts`, S06 blocks: the Notifier (R11.1); the two queues (R11.2, R11.3);
  the Notifier mapping (R11.4); retention > `maxReceiveCount` × visibility and visibility ≥ 6 × timeout, read from
  the template (R11.5, R11.6); the stream handler's environment, ID and timeout (R11.7); the stream mapping's filter,
  retries, age, bisect, window and destination (R11.8); each role's exact statements, with `Match.objectEquals` after
  normalisation (R12.1–R12.4); every S05 and S07 logical ID unchanged (R11.9).
- `infrastructure/test/config.test.ts`, S06 block: both stages' `senderAddress` and `sesIdentity` (R10.5);
  `HOSTED_ZONE.zoneName` is `courtping.net`, its ID is `Z06216701Z8B7HOAH2L28` and matches `^Z[A-Z0-9]+$`, and each
  stage's `hostedZone` is `HOSTED_ZONE` (R10.11, D40); `senderAddress` is in the
  `sesIdentity` domain, each `sesIdentity` is a subdomain of `HOSTED_ZONE.zoneName`, and the two stages' identities
  differ, each rule with a failing example (R10.10); every non-null `opsEmail` is a real address on no reserved domain, checked by
  a small validator that a table of rejected values (`""`, `ops`, `ops@example.com`, `a@b.example`, `a@b.invalid`,
  `a@b.test`, `a@localhost`) also exercises (R10.9); no file under `infrastructure/lib/` other than `config.ts`, and none
  under `backend/src/`, contains a `sesIdentity` value or `HOSTED_ZONE.zoneName`, and none contains `winseyjro.uk`
  (R10.8, R15.3). Task 15.2 adds the deploy guard (R17.13). Task 15.8 adds: prod's `sandboxRecipients` is `[]`, and
  every dev entry passes the R10.9 validator (R10.14, D41).
- `infrastructure/test/app.test.ts`: the App resource list gains the S06 types; the Stateful list gains one
  `AWS::SES::EmailIdentity` and six `AWS::Route53::RecordSet` (D36), with the table and user-pool logical IDs still
  pinned; each Stateful stack's identity is its own stage's `sesIdentity`, and every record is in its own stage's
  `hostedZone` (the variant stages use their own zones, so a zone hard-coded in `lib/` fails, D40); every App
  reference still names its own stage's Stateful stack.
- `infrastructure/test/bundles.test.ts`: the Notifier bundle loads (R13.3); the stream-handler bundle, invoked with
  `stream-modify-open-spaces-changed.json`, returns `{ batchItemFailures: [] }` and writes no log line (R13.4); with
  `stream-insert-open.json` it logs one `slot opened` line and one `subscribers lookup failed` line whose error is the
  SDK's credentials error, and rejects with `FullBatchFailureError`, so the wiring reaches DynamoDB's client and stops
  before any request (D28); the notifier bundle, invoked with a record whose body is `{}`, logs `notification failed`
  and rejects with `FullBatchFailureError` (D28).
- `nag.test.ts` (unchanged) and `npm run synth` show no finding (R13.5).

### Dev trigger tests

`scripts/test/trigger-dev.test.ts`, S06 block: the two new resources resolve by logical ID and type and are checked
against the snapshot (drift guard); the notifier log group is read with its pattern; the summary prints the four
counts and the `UserNotificationDlq` depth; a `notification failed` line or a non-empty `UserNotificationDlq` exits
1; a run with `subscribers queued` and `user notified` lines and empty queues exits 0 (R16.1–R16.3).

### Coverage

Unchanged thresholds. `domain/` is untouched; the new adapters and factories are covered by the files above.

### Requirements traceability

| Requirement | Design element | Checked by |
|---|---|---|
| R1 Better null status | schema, D1, D11, D12 | Property 1, `BetterApiClient.test.ts`, `CheckCourtAvailability.nullStatus.test.ts`, R17.6 |
| R2 Recorded fixture | Data Models, D9, D10 | `BetterProvider.test.ts`, task 2 record |
| R3 One failing date | D3 | existing S05 tests, `CheckCourtAvailability.nullStatus.test.ts` |
| R4 Stream handler | factory, D13, D14, D15 | Property 5, unit tests, integration test, R17.7 |
| R5 Queue adapter | `SqsUserNotificationQueue`, D20 | Property 2, unit tests |
| R6 Notifier | factory, composition, D7, D16 | Properties 4, 6, 7, unit and integration tests, R17.7, R17.8 |
| R7 Duplicates | D4, D16 | Property 6, R4.10 template test, Risks |
| R8 SES adapter | `SesEmailSender`, D18, D19 | Property 3, unit tests, R17.7 |
| R9 Golden files | D27 | `EmailComposer.golden.test.ts` |
| R10 Email infrastructure | `SendingDomain`, `EmailSending`, `Monitoring`, D5, D6, D22, D36–D39, D41 | `SendingDomain.test.ts`, `EmailSending.test.ts`, `Monitoring.test.ts`, `config.test.ts`, `app.test.ts`, R17.4, R17.9, R17.16 |
| R11 Notifier infrastructure | `NotificationEngine`, D24 | `NotificationEngine.test.ts`, R17.10 |
| R12 IAM | D25 | `NotificationEngine.test.ts`, R17.3 |
| R13 Functions, bundles, compliance | entry files, D26, D28 | `entrypoint-layout.test.ts`, `bundles.test.ts`, `nag.test.ts`, synth |
| R14 Cost | Cost | review at gate 2 |
| R15 Must not change | "Must not change", "Existing tests that change" | checkpoint diff reviews |
| R16 Dev trigger | D29 | `trigger-dev.test.ts`, R17.11 |
| R17 Dev evidence | "Deploy evidence", D30, D32 | your recorded output |
| R18 Docs | D33 | review, `npm run verify` |

### Deploy evidence (user-run, R17)

All commands are yours. `cdk` commands run from `infrastructure/`. The agent fills in the placeholders, checks each
output, and runs nothing against AWS. Tokens and passwords stay in your shell.

1. **SES checks, before the first deploy (R17.1, R17.15).**
   `aws-vault exec tennis -- aws sesv2 get-account --region eu-west-2` (record `ProductionAccessEnabled`,
   `SendQuota`, `SendingEnabled`); `aws-vault exec tennis -- aws sesv2 list-email-identities --region eu-west-2`
   (expect no `mail.dev.courtping.net` and no `alerts@mail.dev.courtping.net`: the deploy creates the first, and the
   second would make IAM check against an address identity instead of the domain, D22);
   `aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity <your address> --region eu-west-2` (expect
   `VerifiedForSendingStatus` true). **Stop** if either name already exists, or if your address isn't verified while
   `ProductionAccessEnabled` is false.
2. **Ops address (task 15.2, R17.13, R17.14).** The agent adds the guard test, asks you for the dev address, sets it,
   regenerates the snapshots and runs `npm run build` and `npm run verify`.
3. **Diff (R17.2):** `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`. Expected:
   `TennisDev-Stateful` adds only `SendingDomain`'s identity and six record sets, and changes nothing else.
   `TennisDev-App` adds the Notifier (function, role, policy, log group, mapping), the
   two queues and their policies, `Monitoring/OpsTopic` with its policy and subscription, and the configuration set
   with its event destination; it modifies the stream handler's environment, its policy and its mapping's
   `MaximumBatchingWindowInSeconds`, and `Code.S3Key` on every existing function (each bundle imports
   `config/env.ts`, and the worker's also the Better schema). Anything
   marked "requires replacement", any `[-]` resource, or any other Stateful change is a stop.
4. **Deploy (R17.3):** `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`. Before you approve,
   paste the IAM prompt; the agent checks it holds only the R12 statements, the Lambda trust statement, the two queue
   policies, the topic policy (TLS deny and the SES statement) and the `AWSLambdaBasicExecutionRole` attachment. Then
   `describe-stacks` for both: `UPDATE_COMPLETE`. Record the physical IDs from `describe-stack-resources` for the
   Notifier and stream-handler log groups, the two new queues, the topic and the configuration set.
4b. **The identity verifies (R17.16):** after the deploy,
   `aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity mail.dev.courtping.net --region eu-west-2
   --query '[VerifiedForSendingStatus,DkimAttributes.Status,MailFromAttributes.MailFromDomainStatus]' --output text`
   prints `True SUCCESS SUCCESS`. `PENDING` means SES hasn't seen the records yet: run it again later. Steps 8–11 wait
   for this; stop and ask if it hasn't passed 72 hours after the deploy, or if any value is `FAILED`.
5. **Ops subscription (R17.4):** confirm the link in the email AWS sends to the ops address, then
   `aws-vault exec tennis -- aws sns list-subscriptions-by-topic --topic-arn <topic> --region eu-west-2` shows the
   address with a real `SubscriptionArn` (not `PendingConfirmation`).
6. **Court-check DLQ (R17.5):** `get-queue-attributes --attribute-names ApproximateNumberOfMessages` on
   `CourtCheckDlq`; record the count; then `aws-vault exec tennis -- aws sqs purge-queue --queue-url <url> --region
   eu-west-2`. Never before this deploy.
7. **An evening of polling (R17.6):** after 22:45 London on a day after the deploy,
   `aws-vault exec tennis -- aws logs filter-log-events --log-group-name <worker log group> --start-time <21:00 London
   in ms> --filter-pattern '{ $.message = "court checked" || $.message = "court check failed" }' --region eu-west-2
   --query 'events[].message' --output text`: one `court checked` per court for each run, none failed; `CourtCheckDlq`
   at 0.
8. **One real email (R17.7).** (a) Sign up and confirm a test user with your SES-verified address and get an ID token
   (S07's README flow). (b) Find an open slot:
   `aws-vault exec tennis -- aws dynamodb query --table-name <CourtAvailability> --key-condition-expression
   'courtDate = :k' --filter-expression 'available = :t' --expression-attribute-values
   '{":k":{"S":"tennis-court-outdoor#<date>"},":t":{"BOOL":true}}' --region eu-west-2`. (c) `PUT /me/preferences` with
   that court and a window covering the slot's weekday (0 = Sunday) and hour; wait 60 s for the rows. (d) Controlled
   reopening: `aws-vault exec tennis -- aws dynamodb update-item --table-name <CourtAvailability> --key
   '{"courtDate":{"S":"<courtId>#<date>"},"startTime":{"S":"<HH:mm>"}}' --update-expression 'SET available = :f'
   --expression-attribute-values '{":f":{"BOOL":false}}' --region eu-west-2`. Closing is filtered out of the stream,
   so nothing is sent. (e) `aws-vault exec tennis -- npm run trigger:dev -- --wait 90`: the worker sees the slot open
   at Better and stored closed, saves it (MODIFY closed to open), the stream handler queues the test user, and the
   notifier sends. Expect `subscribers queued` with `usersQueued` ≥ 1, `user notified` with an `sesMessageId`, one
   email in your inbox listing the slot, and `aws-vault exec tennis -- aws dynamodb query --table-name
   <NotificationHistory> --key-condition-expression 'userId = :u' --expression-attribute-values
   '{":u":{"S":"<sub>"}}' --region eu-west-2` returning one item with `deliveryStatus` `sent` and that ID. If the slot
   is booked at Better in the meantime, pick another and repeat (d) and (e).
9. **The repeat is skipped (R17.8):** repeat 8(d) and 8(e) on the same slot. Expect `notification skipped` with
   `reason` `already-notified` and no second email.
10. **A bounce reaches the ops inbox (R17.9):** `aws-vault exec tennis -- aws sesv2 send-email --from-email-address
    alerts@mail.dev.courtping.net --destination ToAddresses=bounce@simulator.amazonses.com --content
    'Simple={Subject={Data=S06 bounce test},Body={Text={Data=test}}}' --configuration-set-name <configuration set>
    --region eu-west-2`. Expect an SNS email at the ops address within a few minutes whose JSON has
    `"eventType":"Bounce"`. The mailbox simulator is allowed in the sandbox and doesn't count against reputation.
11. **A bad message reaches the DLQ (R17.10):** `aws-vault exec tennis -- aws sqs send-message --queue-url
    <UserNotificationQueue> --message-body '{"userId":"not-a-uuid"}' --region eu-west-2` (record the `MessageId`).
    After 20 minutes: 5 `notification failed` lines with that `messageId` in the notifier log group, and
    `UserNotificationDlq` `ApproximateNumberOfMessages` 1. Record both, then purge `UserNotificationDlq`.
12. **Clean state (R17.11):** the five failure queues each at 0, and `aws-vault exec tennis -- npm run trigger:dev --
    --wait 90` exits 0.
13. **Clean-up:** `admin-delete-user` for the test user and `aws dynamodb delete-item` of its UserPreferences item (the
    sync removes its rows). Its NotificationHistory items expire after 90 days; delete them if you prefer.

Steps 1–6 run in one sitting; 7 needs an evening; 8–13 need about 45 minutes, mostly step 11's wait. Each step's
evidence is recorded on its own.

## Existing tests that change

R15.10 allows exactly these changes. Each task note names the ones it makes. If a task finds another existing case
that has to change, it stops and asks before editing it, and this table and R15.10 are updated with the answer.

| File | Case or block | Change | Why |
|---|---|---|---|
| `backend/test/unit/adapters/booking-providers/better/BetterApiClient.test.ts` | `R5.5 … names the date and the field for %s`, row `a missing status` | Row removed; the S06 block adds `returns an entry with no status key with status null` | Q1 makes a missing key valid (R1.2, R15.11) |
| `backend/test/unit/entrypoints/engine/createStreamHandler.test.ts` | `an INSERT of an open slot logs one info line with the slot and eventName INSERT` | The final `logger.entries` length check becomes: the entries are exactly `slot opened` then `subscribers queued`. Mechanical: `handlerWith` passes a real `FindSubscribersForOpenedSlots` on the in-memory fakes | R4.8 adds a line for every batch that opens a slot |
| `backend/test/unit/architecture/entrypoint-layout.test.ts` | `ENTRIES`; `entrypoints/engine holds exactly the four entries and their four factories` | `ENTRIES` gains `engine/notifier.ts` (`createNotifierHandler`, `composition/notifyUser`), and the stream-handler entry's builder list gains `composition/findSubscribers`; the engine case expects five of each and its name says five | R13.1, R13.2 |
| `scripts/test/workspace.test.ts` | `BACKEND_RUNTIME_DEPENDENCIES` | Gains `@aws-sdk/client-sesv2`; name unchanged | R15.12 |
| `infrastructure/test/NotificationEngine.test.ts` | `FUNCTIONS`; `creates exactly four functions`; `creates exactly five queues` and `QUEUE_IDS`; `creates exactly three mappings and none for the Orchestrator` | `FUNCTIONS` gains `Notifier` (30 s, `NotifierEnv`) and `StreamHandler`'s schema becomes `StreamHandlerEnv`; the counts become 5, 7 and 4 and the names state them; `QUEUE_IDS` gains `UserNotificationQueue` and `UserNotificationDlq` | R11 |
| `infrastructure/test/NotificationEngine.test.ts` | `StreamHandler's environment is the TennisFunction defaults only` | Expects the defaults plus `COURT_SUBSCRIPTION_TABLE` (the table's `Ref`) and `USER_NOTIFICATION_QUEUE_URL` (the queue's `Ref`); renamed to say so | R11.7 |
| `infrastructure/test/NotificationEngine.test.ts` | `R12.5 StreamHandler reads the CourtAvailability stream with the §6.4 limits and failure destination` | Expected mapping gains `MaximumBatchingWindowInSeconds: 30` | R4.10 |
| `infrastructure/test/NotificationEngine.test.ts` | `StreamHandler: X-Ray, stream read on the stream ARN, SqsDlq's send actions on StreamHandlerFailures; no table read` | Expected statements gain `dynamodb:Query` on the CourtSubscription ARN and `sqs:SendMessage` on `UserNotificationQueue`; renamed | R12.1 |
| `infrastructure/test/NotificationEngine.test.ts` | block `S05 R10.5 / S07 R12 no new function, queue, table, event source mapping or role beyond …` | Counts become 5 functions, 7 queues, 4 mappings, 6 roles; the block name says what S06 adds | R11 |
| `infrastructure/test/NotificationEngine.test.ts` | `no S05 resource, mapping or statement refers to SubscriptionSync, its role, SyncFailures or the two new tables` | Leaves out the StreamHandler function and its default policy, which S06 points at CourtSubscription by design; renamed to say so | R11.7, R12.1 |
| `infrastructure/test/NotificationEngine.test.ts` | `CONFIG`, every `new NotificationEngine(…)` | Mechanical: the four `StageConfig` fields (D40); `notificationHistory` and `email` (a `Monitoring` and an `EmailSending` built in the test stack). The R13.2 acknowledgement list gains the Notifier's two through `FUNCTIONS`, with no other edit | type and props |
| `infrastructure/test/app.test.ts` | `RESOURCE_TYPES.app`; `VARIANT_STAGES` | The App list gains 1 function, 1 log group, 1 role, 1 policy, 2 queues, 2 queue policies, 1 mapping, `AWS::SNS::Topic`, `AWS::SNS::TopicPolicy`, `AWS::SES::ConfigurationSet`, `AWS::SES::ConfigurationSetEventDestination`, and one `AWS::SNS::Subscription` exactly when the case's stage has `opsEmail` set (the expected list becomes per stage); `VARIANT_STAGES` gains the four fields with values unlike `config.ts` (one stage with an `opsEmail`, one without; each stage its own `hostedZone`, with its `sesIdentity` a subdomain of it, D40) | R10, R11, type change |
| `infrastructure/test/bundles.test.ts` | `ENGINE_FUNCTION_IDS`; `gives each function only its own variables plus the TennisFunction defaults`; block `R14.2 the StreamHandler bundle handles the INSERT fixture without calling AWS` | `Notifier` added; the StreamHandler's expected variables gain the two names; the R14.2 block (3 cases) is replaced by the S06 R13.4 block of Testing Strategy, because an opening now reaches DynamoDB. Mechanical: `CONFIG` fields; the stack builds `Monitoring` and `EmailSending` and passes the two new engine props | R13.3, R13.4 |
| `infrastructure/test/DataTables.test.ts`, `PreferencesApi.test.ts`, `UserAuth.test.ts` | their `StageConfig` literals | Mechanical: the four fields (D40); no case changes | type change |
| `scripts/test/trigger-dev.test.ts` | `R19.8 resolves the seven Dev_Resources by exact logical ID and type`; `R19.13 filters each log group from 5 s before the invoke with its exact pattern`; `reads ApproximateNumberOfMessages once from each failure queue`; `R19.2 / R19.3 / R19.6 runs sts, describe-stack-resources and invoke in order, sleeps, then reads the logs and queues` | Nine resources (renamed); the stream pattern gains `subscribers queued` and the notifier read is added; the queue reads gain `UserNotificationDlq`; the command sequence gains the notifier log read and the DLQ read. Mechanical: `ROWS`, `QUEUE_NAMES`, `CLEAR_DEPTHS`, `STREAM_PATTERN` and the scripted AWS fake; Property 12's generated observations gain the S06 counts and depth at zero, so its oracle is unchanged | R16 |
| `infrastructure/test/app.test.ts` | `RESOURCE_TYPES.stateful` | Gains one `AWS::SES::EmailIdentity` and six `AWS::Route53::RecordSet`; `STATEFUL_TABLE_LOGICAL_IDS` and the user-pool IDs unchanged | R10.1, R10.12, D36 |
| `infrastructure/test/NotificationEngine.test.ts` | `S06 R12.2–R12.4 Notifier permissions` › `R12.2 the default policy holds exactly …` | The SES statement's expected `Resource` gains the identity ARN of each `CONFIG.sandboxRecipients` address; `CONFIG` gains `sandboxRecipients: ["sandbox@engine-test.test"]`. Mechanical, no case change: every other `StageConfig` literal gains `sandboxRecipients` (`DataTables`, `PreferencesApi`, `UserAuth`, `bundles`, `Monitoring`, `EmailSending`; `app.test.ts`' `VARIANT_STAGES`, prod variant `["sandbox@prod-variant.test"]`, dev variant `[]`) | R10.4, R10.14 (Q12, D41) |
| `infrastructure/test/__snapshots__/snapshot.test.ts.snap` | the four stage stacks | Regenerated: `TennisAccount` identical to `main`; Stateful entries differ only by the `SendingDomain` resources; App entries differ only by the R15.8 items | R15.7, R15.8 |

## Existing files that change

| File | Change | Behaviour |
|---|---|---|
| `backend/src/adapters/booking-providers/better/betterApi.ts` | `status: string | null`, nullable with default `null` | Accepts `null` and a missing key (R1) |
| `backend/src/adapters/booking-providers/better/BetterApiClient.ts`, `BetterProvider.ts` | Comments only | None |
| `backend/src/application/use-cases/NotifyUser.ts` | Doc comment: the Q9 gap is now S06's recorded decision (Q2), not "S06's to close" | None |
| `backend/src/entrypoints/engine/createStreamHandler.ts`, `stream-handler.ts` | `findSubscribers` dependency, two-phase handler, new log lines | R4 |
| `backend/src/config/env.ts`, `backend/src/composition/clients.ts` | Two schemas; `sesClient()` | None for existing functions; every bundle that imports `config/env.ts` gets a new `S3Key` |
| `backend/package.json`, `package-lock.json` | `@aws-sdk/client-sesv2` 3.1197.0 | None |
| `backend/test/unit/adapters/booking-providers/better/betterFixtures.ts` | New fixture name and capture note | None |
| `infrastructure/lib/config.ts` | Five fields and values (`hostedZone`, D40; `sandboxRecipients`, D41); `HOSTED_ZONE` | New settings |
| `infrastructure/lib/stacks/StatefulStack.ts` | Creates `SendingDomain` after `UserAuth` | New resources; tables and user pool untouched |
| `infrastructure/lib/stacks/AppStack.ts` | Creates `Monitoring` and `EmailSending`, passes `notificationHistory` and `email` | New resources |
| `infrastructure/lib/constructs/NotificationEngine.ts` | Two props, two queues, the Notifier, its grants and mapping; the stream handler's environment, two statements and batching window | New resources; stream handler updated in place |
| `scripts/trigger-dev.ts` | Notifier counts and DLQ | R16 |
| Docs in D33 | Close-out | None |

## Decisions

D1–D10 record the gate-1 answers to Q1–Q10 (2026-12-28). D11–D35 were made while designing. D36–D39 record Q11
(the project domain, answered later on 2026-12-28), which also replaced D6 and revised D35. D40 records how the zone
reaches `SendingDomain`, settled in task 11.1. D41 records Q12, the sandbox recipients, settled in task 15.8.

| ID | Decision | Why |
|---|---|---|
| D1 | **(Q1)** The schema accepts `status` `null` or missing; a missing key becomes `null` (`.nullable().default(null)`), so `BetterSlot.action_to_show.status` is `string \| null`. A missing `action_to_show` or any other status type still fails. | One shape for "nothing to book" keeps `BetterProvider` unchanged and the type honest. Rejecting other types keeps a real API change visible. |
| D2 | **(Q2)** Set equality, as S03 built it. Domain and use cases unchanged; DATA_MODEL.md §8 Q7 records the answer and the re-freed-slot gap. | Matches the plan's key criterion and legacy behaviour; options (b) and (c) change the domain or the message schema. |
| D3 | **(Q3)** One bad date still fails the court check after the other dates. | Keeps S05's behaviour, tests and the DLQ signal for S08. |
| D4 | **(Q4)** `maxBatchingWindow: 30 s` on the stream-handler mapping, plus one-after-another processing in the notifier. | One run's writes (2 courts at a time, about 10–15 s for 3 courts) usually land in one batch; costs nothing. The remaining duplicate case is in Risks. |
| D5 | **(Q5)** S06 creates `Monitoring/OpsTopic` in both stages; `opsEmail: string \| null`; the subscription exists only when it is set. Prod stays `null` until S11. | S08 adds alarms to the same topic without moving it. `null` avoids any placeholder address. Prod isn't deployed until S11, which can also decide whether the stages share the address you haven't chosen yet. |
| D6 | **(Q6, replaced by Q11)** `senderAddress` `alerts@mail.dev.courtping.net` and `sesIdentity` `mail.dev.courtping.net` in dev, `alerts@mail.courtping.net` and `mail.courtping.net` in prod, and the zone in `HOSTED_ZONE`, as config values only; a source-scan test keeps the domain out of every other file under `infrastructure/lib/` and `backend/src/`. Q6's `winseyjro.uk` is no longer used. | Separate subdomains keep dev's and prod's sending reputation and DMARC policy apart and leave the apex free for the website and a future inbox. A later domain change is still a config change plus a redeploy. The backend gets the sender from `SENDER_ADDRESS`. |
| D7 | **(Q7)** `PacedEmailSender` wraps the SES sender and starts each send at least 1,000 ms after the previous start, per execution environment, with injected `nowMs` and `sleep`. | Stays under the sandbox's 1 email a second within a container, testable with a manual clock, and outside the use case, which shouldn't know about SES limits. |
| D8 | **(Q8)** No recipient condition; dev relies on the sandbox. S11 adds a guard before requesting production access. | Avoids committing allowed addresses to git now; recorded as an S11 hand-off (R18.6). D41's list authorises sends to verified recipients in the sandbox and doesn't replace this guard. |
| D9 | **(Q9)** In task 2, you first run the Q9 log read; then you approve up to 3 GETs, sent by the agent with `curl` and the client's four headers, between 21:05 and 21:55 London, for London today + 6, for `tennis-court-outdoor`, then `highbury-tennis`, then `tufnell-park-tennis`, stopping at the first body with a `null` status. If none has one, the agent stops and asks. | The failures began at about 21:00 UTC (21:00 London in winter) on the newest date, so that hour is when such entries exist. `tennis-court-outdoor` listed the most sessions over Christmas (S02 D33). |
| D10 | **(Q10)** `better-d7.json` is deleted in task 1.1 after you confirm. The agent shows `cmp` (the bytes differ: 184 vs 223) and a parsed-JSON equality check (equal), and deletes only on your yes. | You asked for a byte-identical check, which fails on whitespace alone, so the agent asks rather than deciding the difference doesn't matter. |
| D11 | The cause is the schema (`status: z.string()`), confirmed by the code and the exact Zod message. The hypothesis that Better lists the newest date from about 21:00 London with `status` `null` until the 22:00 release is checked by task 2's capture and log read, and the result is recorded here (R2.5). **Log read (task 2.1, run by you 2026-12-28 16:39 London):** `court check failed` in `TennisDev-App-NotificationEngineWorkerLogs6E10BD93-2TXXxyHFBeo6` from `1798372800000` (2026-12-27 12:00; London time is UTC in December). 65 lines, all on 27 Dec. **60 are the `null` bug:** `CourtCheckError`s, 20 for each of the three courts, each "failed on 1 of 7 dates", the failed date always 2027-01-02 (London today + 6; dates checked 2026-12-27 to 2027-01-02), from 21:00:17.224 to 21:57:22.350, 180 s apart (`tufnell-park-tennis` and `highbury-tennis` at about :16–:17 s past the minute, `tennis-court-outdoor` about 6 s later). No failure was logged by the runs from 12:00 to 20:45 on 27 Dec, or from 22:00 on 27 Dec to 16:39 on 28 Dec. Every cause is the `BetterApiError` `unexpected body: data.N.action_to_show.status: Invalid input: expected string, received null`. In the lines read in full (21:51–21:57), 2027-01-02 held 15 `null` entries for `tennis-court-outdoor` (data.0–data.14), 13 for `highbury-tennis` (data.0–data.12) and 2 for `tufnell-park-tennis` (data.0 and data.3); `slotsFetched` from the other six dates was 8, 0 and 0; `slotsWritten` and `slotsClosed` were 0. **The 180 s spacing is redelivery, not polling.** The 21:00, 21:15, 21:30 and 21:45 runs each queued one message per court; with `CourtCheckQueue`'s 180 s visibility and `maxReceiveCount` 5, each was received 5 times (for example 21:45, 21:48, 21:51, 21:54, 21:57) and then moved to `CourtCheckDlq`. The `messageId` at 21:51, 21:54 and 21:57 was the same for each court: `4f39a6aa-08c3-4ed6-871e-f4338a5b8ede` (`tufnell-park-tennis`), `d5be4c77-9f8c-4896-a474-ca6363b7f486` (`highbury-tennis`), `8d597794-cfee-42bf-88d4-d49b10a85bde` (`tennis-court-outdoor`). 4 runs × 3 courts is 12 messages. Each receive refetched all 7 dates, so 2027-01-02 still held `null` entries at 21:57. **5 are a different failure:** `ValidationError` "Unknown court no-such-court", with no `courtId` and no failed dates, at 21:03:54.997, 21:06:55.004, 21:09:54.999, 21:12:55.005 and 21:15:55.006: S05's test message, received 5 times 180 s apart and then moved to the DLQ, as the same settings predict. 12 + 1 is the 13 messages S07 task 15.1 counted; task 15.6 records and purges them (R17.5). **Recurrence: not shown yet.** The range holds one evening, so the read shows a failure on every check from 21:00 to 21:57 on 27 Dec and nothing about other evenings. The 28 Dec evening is the second data point; the dev worker keeps the old schema until task 15's deploy, so `null` entries tonight would appear as failures in the same read. The read has no `court checked` lines, so it shows that nothing failed from 22:00, not that those runs succeeded. Whether the hypothesis holds is stated in task 2.2, with the capture. | R2.5 asks the design to state it from evidence; the log read and the capture are the evidence. The redelivery arithmetic uses `CourtCheckQueue`'s settings in `NotificationEngine.ts` (180 s, `maxReceiveCount` 5) and the schedules there (every 15 minutes to 21:45, then 22:00, 22:05, 22:15, 22:30, 22:45). |
| D12 | `BetterProvider` code is unchanged; only comments change. | `isBookable` already rejects anything but `"BOOK"`, and the price is parsed after the filter. |
| D13 | The stream handler decodes every record, runs Find_Subscribers once, then lets Powertools build the response from a precomputed outcome map keyed by record. | AP-04's deduplication needs the whole batch. Reporting through Powertools keeps S02's semantics (`""` for a record with no `SequenceNumber`, `FullBatchFailureError` when everything failed) and S02's tests. |
| D14 | **(RI1, applied)** No Find_Subscribers call and no `subscribers queued` line when nothing in the batch opens (R4.1, R4.11). | The filter already drops most such records; a call would only add a zero line, and S02's R9.3 and R9.4 tests (no log line) stay as they are. |
| D15 | When AP-04 or the enqueue fails, every decoded record fails. | Find_Subscribers gives no per-record result; bisect then narrows the retry. Users queued twice are skipped by AP-07. |
| D16 | The notifier uses Powertools `BatchProcessor(EventType.SQS)` with `processInParallel: false`, a new processor per invocation. | R6.11 and R7.1: sequential records let the second message for a user see the first one's AP-08 write. |
| D17 | Every error attribute in a log line is a plain `{ name, message }`. | The Powertools Logger copies every own property of an `Error` (S07 lesson): `details`, SDK metadata, or an address in a `cause`. |
| D18 | `EmailSendError` holds the SES error name and its message with addresses replaced by `<address>`, and no `cause`. | SES messages name recipients ("identities failed the check … <address>"); Lambda and Powertools serialise causes. |
| D19 | One shared `SESv2Client` per environment (`sesClient()`), the SDK's default standard retry kept. | Same rule as the DynamoDB and SQS clients; a throttled send gets a retry before SQS's 180 s. |
| D20 | `SqsUserNotificationQueue` copies `SqsCourtCheckQueue`'s structure instead of sharing a generic. | No change to S02 code; the two differ in message type and error. |
| D21 | `StreamHandlerEnv` and `NotifierEnv` in `config/env.ts`; `SENDER_ADDRESS` validated as an email; `SEND_INTERVAL_MS` in `composition/notifyUser.ts`. | Each function parses only its variables at cold start, as S02 D10 set; the interval belongs to the notifier's wiring. |
| D22 | `EmailSending` imports the identity by name, creates one unnamed configuration set with destination `Reputation` (`bounce`, `complaint` → ops topic), and exposes `SesSending` (`senderAddress`, `configurationSetName`, `grantSend`). The grant is `Grant.addToPrincipal` with the identity ARN, the set ARN (`formatArn`), the identity ARN (`formatArn`) of each `sandboxRecipients` address in config order (D41), and `StringEquals ses:FromAddress`, in one statement. | INFRASTRUCTURE.md §6.5; `grantSendEmail` would drop the set and the condition. An interface keeps construct classes out of the engine's props (lint). |
| D23 | `AppStack` creates `Monitoring` and `EmailSending` before `NotificationEngine`. | The engine needs `email` at construction. Logical IDs come from paths, and snapshots sort keys, so creation order changes nothing. |
| D24 | Notifier: 30 s, 256 MB; queue visibility 180 s, retention 4 days, `maxReceiveCount` 5; DLQ 14 days; mapping batch 10, `maxConcurrency` 2, no batching window. | INFRASTRUCTURE.md §6.4 and R11; 10 paced sends take about 10 s. |
| D25 | Stream handler: hand-written `dynamodb:Query` on the CourtSubscription table ARN; `queue.grant(fn, "sqs:SendMessage")`. Notifier: `table.grant` on the three tables without indexes. | `TableV2.grant` adds `index/*` on CourtSubscription (S07 D18); `grantSendMessages` would add `GetQueueAttributes` and `GetQueueUrl`, which nothing calls. |
| D26 | New cdk-nag acknowledgements: only the Notifier's `TennisFunction` IAM4 and IAM5 (2 per stage). The topic complies with SNS3 through `enforceSSL`; cdk-nag 3.1.0 has no SNS encryption or SES rule; the new DLQ complies with SQS3 through its redrive. | Confirmed facts. Any other finding at synthesis is a stop. |
| D27 | Golden files under `backend/test/fixtures/emails/`, five cases, written only with `UPDATE_GOLDEN=1`. | R9; one file per part keeps reviews readable and diffs exact. The first write is reviewed as the "deliberate" change R9 asks for. |
| D28 | Bundle tests: the stream handler with a no-opening record (no failure, no line) and with an opening (stops at credential resolution: `subscribers lookup failed`, `FullBatchFailureError`); the notifier with a `{}` body (`FullBatchFailureError`). | Each runs the real bundle and wiring with no network, as S07 D30 did. |
| D29 | The dev trigger counts `subscribers queued`, `user notified`, `notification skipped` and `notification failed`, reads `UserNotificationDlq`, and treats a `notification failed` line or a non-empty DLQ as exit 1. Evidence runs use `--wait 90`. | R16; exit 1 keeps meaning "this run showed a failure". |
| D30 | The ops-address guard: an always-on config test rejects empty, malformed and reserved-domain values (R10.9); task 15.2 first adds a test that fails while dev's `opsEmail` is `null`, then sets your address (R17.13). The deploy needs `npm run verify` to pass immediately before (R17.3), so it can't run while the address is unset. | A guard in `verify` from task 1 would fail every checkpoint before you give the address; a synth-time error would also fail prod's synth, whose value is S11's. Adding the test in 16.2 keeps every earlier checkpoint green and makes the deploy depend on it from then on. |
| D31 | R1.7 and R3.2 are tested in a new use-case file with the real `BetterProvider` over an injected fetch. | The behaviour is the composition of the schema and S05's close rule; a new file leaves S05's test files alone. |
| D32 | The dev email comes from a controlled reopening: you set one stored open slot `available = false`, then run the trigger, so the worker writes it back open. | Closing is filtered out of the stream, so nothing is sent until the worker reopens it; this gives a real opening on demand without waiting for Better. |
| D33 | Close-out edits: INFRASTRUCTURE.md §1 (email row), §2 (three StageConfig fields and values, `HOSTED_ZONE`, the `courtping.net` name plan, `SendingDomain` in the Stateful stack), §4 (`Monitoring`, `EmailSending`, `SendingDomain` as built), §6.6 (the site names handed to S09), §11 (the hosted zone moved from deferred to running costs), §6.4 (stream-handler column with the window, the user-notification queue, the notifier row), §6.5 (as built), §6.7 (topic as built, alarms still S08), §7 (two roles), §8 (2 acknowledgements per stage), §10 (S06 deploy notes; the S05 deferred-check bullet's DLQ note corrected with R17.5's count and purge date, R18.2), §11 (S06 costs and flags), §12 item 14 settled; SOFTWARE_ARCHITECTURE.md §5.1, §7, §8 and the Better rule; DATA_MODEL.md AP-04 to AP-08, §8 Q7, status line; README.md (notification path, how to see an email and its history item, trigger output, `--wait 90`); SPEC_IMPLEMENTATION_PLAN.md (S06 done, scope changes including the absorbed Better fix and RI1, the S05 entry's DLQ note, hand-offs to S08 and S11). | R18. |
| D34 | `NotifyUser.ts`'s doc comment changes from "Q9's gap … is S06's to close" to say S06 Q2 kept set equality and the gap is recorded for a later spec. | The comment would otherwise be wrong; no code changes. |
| D35 | **(Revised for Q11.)** No Stateful output is added: every value the new code reads already has its Stateful output, and `EmailSending` imports the identity by its config name. The only Stateful change is `SendingDomain` (D36). | Confirmed facts; any other Stateful snapshot change in any task is a stop, and the tables' and user pool's logical IDs stay pinned. |
| D36 | **(Q11)** Each stage's SES identity and its DNS records live in a new `SendingDomain` construct in the Stateful stack, with the removal policy from `retainData`. | The identity carries DKIM tokens, verification and sending reputation; in the App stack a destroy or a construct-path change would recreate all three. The Stateful stack already holds what must outlive an App redeploy (tables, user pool). |
| D37 | The identity is an `Identity` subclass with the subdomain's name and the parent zone, so `EmailIdentity` writes the DKIM and MAIL FROM records itself; only the DMARC `TxtRecord` is S06's. | `Identity.publicHostedZone` would make the apex the identity. CDK's own record code avoids the token-name trap of L2 records (Confirmed facts), and each record keeps a fixed construct path for the tests. |
| D38 | The hosted zone is imported with `fromPublicHostedZoneAttributes` from a committed `HOSTED_ZONE` (passed through each stage's `hostedZone`, D40), not looked up and not managed by CloudFormation. | Synthesis stays free of AWS lookups and credentials (R13.5); the zone was created by the domain registration, and importing it into a stack would add a deletion risk for no gain. |
| D39 | DMARC `p=none` with no reporting address on each mail subdomain; no record on the apex. | DKIM and the MAIL FROM domain are both aligned with the From domain, so the record passes; `p=none` can't make a mistake drop mail while dev settles. A reporting address on another domain would need that domain's authorisation record. A stricter policy and apex hardening are S11's (R18.6). |
| D40 | **(Task 11.1, answered 2026-12-28.)** The zone reaches `SendingDomain` as a fourth `StageConfig` field, `hostedZone`, which both stages set to `HOSTED_ZONE`, the way both stages' `env` uses `ACCOUNT_ID`. `SendingDomain` reads `props.config.hostedZone`; no file under `lib/` other than `bin/app.ts` value-imports `config.ts`. The test literals gain four fields, and `app.test.ts`' `VARIANT_STAGES` give each stage its own zone. | The earlier sketch value-imported `HOSTED_ZONE` into `SendingDomain.ts`, which fails S01's `R7.3 … no other file under bin/ or lib/ has a value import of config.ts`, a case outside the "Existing tests that change" table. A field keeps R7.3 and `buildApp`'s signature unchanged, and lets the variant stages catch a zone hard-coded in `lib/`. Options considered: a `buildApp` argument (changes every `buildApp` call) and relaxing R7.3 (weakens S01's rule). |
| D41 | **(Q12, task 15.8, answered 2026-12-28.)** A fifth `StageConfig` field, `sandboxRecipients: readonly string[]`: dev `["winseyjro@googlemail.com"]`, prod `[]` (R10.14). `EmailSending.grantSend` adds `formatArn({ service: "ses", resource: "identity", resourceName: <address> })` for each entry, in order, to the one R10.4 statement, after the identity and set ARNs, with the same `ses:FromAddress` condition and no wildcard. S11 empties dev's list after production access. The test literals gain the field (`[]`, or a `.test` address where a case checks it); one `VARIANT_STAGES` stage has a `.test` recipient and the other `[]`. | The first dev send failed with `AccessDeniedException … not authorized to perform 'ses:SendEmail' on resource '…:identity/winseyjro@googlemail.com'`: in the sandbox SES also authorises against the verified recipient's identity (Risks, now confirmed). Naming each address keeps the grant exact and adds no cdk-nag finding; `identity/*` would need an IAM5 acknowledgement and cover every identity in the account. The address is already committed as dev's `opsEmail`. The synthesised policy lists the recipient ARN as a literal string, because the stack's account and region are known. |

## Cost

Estimates at us-east-1 list prices (eu-west-2's weren't checked separately, as in INFRASTRUCTURE.md §11), for the dev
stage at 10 users, each watching about 20 court-hours.

| Item | Normal month | Basis |
|---|---|---|
| SES | ~$0.09 | ~900 emails at $0.10 per 1,000 (a user's set changes a few times a day). The sandbox caps dev at 200 a day, so at most ~$0.60 |
| Notifier Lambda | $0 | ≤ 3,000 invocations, ~0.5 s at 256 MB (~375 GB-s), inside the free tier the worker shares |
| Stream-handler Lambda | $0 | ≤ ~6,200 invocations a month, well under a second each |
| SQS messages | $0 | ~3,000 messages: one send batch per stream batch, receives and deletes in batches |
| SQS idle polling | $0–$0.64 | The notifier mapping long-polls `UserNotificationQueue` even when empty: about 260,000 to 650,000 requests a month (2 to 5 pollers). With `CourtCheckQueue`'s mapping and the legacy stack's two queues, the account's 1 million free requests may run out; the overage is $0.40 per million |
| DynamoDB | ~$0.02 | Per message: 1 `GetItem`, 21 `Query`s (3 courts × 7 dates) and 1 `Query`, about 23 read units; ~3,000 messages ≈ 70,000 read units; ≤ 900 writes |
| SNS | $0 | Bounce emails are rare; the first 1,000 email notifications a month are free |
| CloudWatch Logs, X-Ray | $0 | ~10,000 lines and ~9,000 traces, inside the free tiers |
| SES identities, Route 53 records | $0 | Identities and records in an existing zone cost nothing; DNS queries for 12 records are far below $0.40 per million |
| **Total** | **about $0.10–$0.75 a month** | |

Outside S06's additions, the `courtping.net` hosted zone costs $0.50 a month and the domain's yearly registration is
paid through Route 53 Domains; both started with your registration, not with S06. INFRASTRUCTURE.md §11 listed the
zone as a deferred cost, and task 16.1 moves it to the running costs.

**£5 flag: open sign-up exceeds £5, both in the sandbox and after production access.** Self sign-up is open (S07), so
the number of users is bounded only by Cognito's default sender, 50 emails a day for the account, which caps new
verified users at about 1,500 a month. A scripted user can subscribe to 50 court-hours (the S07 row cap) and is then
queued on about every stream batch with an opening, up to about 200 messages a day.

- **In the sandbox (S06).** Sends to addresses SES hasn't verified are rejected, so each of those messages is retried
  5 times and ends in the DLQ. The notifier's throughput is the bound: `maxConcurrency` 2 and 1 s pacing allow about
  2 send attempts a second, about 5.2 million a month. At that rate, about 120 million DynamoDB read units
  (~$15–$36), ~1.3 million GB-s of Lambda (~$12), ~2.6 million X-Ray traces (~$13) and a few dollars of SQS: about
  **$45–$65 a month**. The bounds are the notifier's concurrency and pacing, the 4-day queue retention (unprocessed
  messages expire), the 50-row cap and Cognito's 50 emails a day.
- **After production access (S11).** Sends succeed, so each user can get an email every time their set changes, up to
  about 200 a day. 1,500 such users would be 300,000 emails a day, which SES's production quota (often 50,000 a day
  at first) would cap at about 1.5 million a month, about **$150 a month** in SES alone. The bound is the SES quota.

**Accepted by the user on 2026-12-28.** The user accepted this flag for S06 as is: the worst cases above (about
$45–$65 a month in the sandbox, about $150 a month after production access) apply only under attack or abuse, the dev
pool's client ID and API URL aren't published anywhere, and S08's $6 budget alert is the backstop. Two controls stay
hand-offs to S11, to add before production access: a per-user daily email cap and treating permanent SES rejections
(`MessageRejected`, not verified) as a recorded `failed` notification instead of 5 retries. S06 adds neither, so R6.8
and AP-08's use are unchanged.

## Risks

- **Duplicates the batching window misses (Q4).** A retried stream batch, a court whose check finishes more than 30 s
  after the first write, or records on different stream shards can still split a run. Two notifier invocations can
  then both read "no email yet" and both send. Expect at most an occasional second email.
- **Sandbox recipient checks (confirmed in task 15.8, fixed by D41).** In the sandbox SES also evaluates
  `ses:SendEmail` against the verified recipient's identity ARN. The first dev send confirmed it: between 21:32 and
  21:38 GMT on 2026-12-28 the Notifier logged 4 `EmailSendError AccessDeniedException` lines (messages `12264a16…`
  and `b799ed3f…`), each saying the Notifier role is not authorized to perform `ses:SendEmail` on
  `arn:aws:ses:eu-west-2:711801599713:<address>`, the redacted resource being `identity/winseyjro@googlemail.com`.
  The approved fix (Q12) names each `sandboxRecipients` address's identity ARN in the R10.4 statement, dev only; S11
  empties the list after production access. The redaction also hid the `identity/` prefix, because its pattern
  allows `/` in an address's local part; harmless, as the address stays hidden.
- **Address identity next to the domain.** If `alerts@mail.dev.courtping.net` were also an identity in eu-west-2,
  IAM would be checked against it and the grant on the domain identity would fail. Nothing creates one, and evidence
  step 1 stops if one exists.
- **DKIM verification time.** SES verifies the identity only after it sees the CNAME records; with Route 53 this is
  usually minutes, but AWS allows up to 72 hours. Until then every send fails and is retried into the DLQ, so
  evidence step 4b waits for `SUCCESS` before the email test (R17.16).
- **The dev identity is disposable.** Dev's removal policy is DESTROY, so `cdk destroy TennisDev-Stateful` deletes the
  identity and its records, and the next deploy creates new DKIM tokens and waits for verification again. An App
  redeploy or destroy never touches it (D36).
- **The zone ID is committed by value.** If the zone is ever recreated (for example after a transfer), its ID changes
  and `HOSTED_ZONE` must change with it; a wrong ID fails the Stateful deploy at the first record, before anything
  else changes.
- **Unverified recipients in dev.** In the sandbox, a dev user with an unverified address fails every send, 5 times
  per message, into the DLQ. Only you sign up to dev, with your verified address; R17.11 checks the DLQ is empty.
- **The fixture window.** If Better stops listing `null` entries before task 2 runs, the capture finds none and stops;
  the fix is still tested with hand-written entries, and you decide what to do about R2.
- **A send that succeeds and a record that fails** repeats the email on retry (DATA_MODEL.md AP-08 accepts this).
- **Re-freed slots aren't re-sent (D2).** Recorded for a later spec.
- **Weak references.** As before, a replaced table needs an App redeploy straight away; S06 replaces nothing.

## Requirements issues found while designing

- **RI1 (applied).** R4.1 said Find_Subscribers runs once for every batch, and R4.8 that each run logs
  `subscribers queued`. A batch of only `spaces` or price changes would then log a zero line and break S02's "no log
  line" tests. R4.1 now applies to batches that open a slot, and a new R4.11 says such a batch makes no call and no
  line (D14).
- **RI2 (applied with the answers).** Q10 described `better-d7.json` as byte-for-byte the fixture; it isn't (D10).
  R2.7 now asks the agent to show you the comparison and delete on your confirmation.

## Open questions

- **Gate 2, cost (answered 2026-12-28):** the user accepted the open sign-up worst case for S06, with the per-user
  email cap and the permanent-rejection rule handed to S11 and S08's budget alert as the backstop (Cost).
- **Before the deploy (task 15):** the dev ops address (R17.13), and the SES facts of evidence step 1 (R17.15).
- **Task 1.1:** your yes to delete `better-d7.json` given the byte difference (D10).
