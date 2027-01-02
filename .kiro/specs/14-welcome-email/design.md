# Design Document: 14-welcome-email

> **Status:** draft 2, gate 1 answered (2026-12-30); see [Gate 1 answers](#gate-1-answers). The feature is now a
> one-off welcome email on a user's first save, with or without courts free. `requirements.md` and `tasks.md` are
> written from these answers. Q7 (order) wasn't answered and is taken as option (a). Q8 (the send interval) was
> added on 2026-12-30, after S13's SES production access, and is open for gate 2; see
> [Open question for gate 2](#open-question-for-gate-2). R13 and task 8 are written with its recommended answer.

## Overview

Today, saving preferences never sends an email. `PUT /me/preferences` writes UserPreferences (AP-10), the stream
runs the subscription sync (AP-12, AP-13), and nothing else happens. The Notifier is queued only when the poller
writes a slot that has just opened (CourtAvailability stream → AP-04). So a new user hears nothing until some slot
opens, doesn't see what an alert looks like, and is never told about courts that were already free when they signed
up.

After S14:

1. **A user's first save with alerts on queues one welcome email.** The first save is the INSERT record on the
   UserPreferences stream. After the subscription sync handles it, the handler puts the user on the existing
   `UserNotificationQueue` with `kind: "welcome"`. No new Lambda, queue or table.
2. **The Notifier sends the welcome with a new `SendWelcomeEmail` use case.** It reads the preferences (AP-05),
   applies S13's dev allow-list, checks the user has never been emailed (AP-07), and finds the matching slots that are
   free now (AP-06), leaving out any that have already started.
3. **The welcome works with or without courts free.** If slots match, it lists them in the alert layout and says
   later emails come when another court opens. If nothing matches, it says none of their courts are free at their
   times right now and that they'll be emailed when one opens.
4. **A welcome that lists courts is recorded** as a normal `sent` notification, so it shows in History and AP-07
   doesn't email the same set again. A welcome with no courts isn't recorded (D8).

## Gate 1 answers

| Q | Question | Your answer | What the design does |
|---|---|---|---|
| Q1 | When the email fires | (c) "Only on first save" | Only an INSERT record whose preferences are active (D1). Later saves, pauses and resumes queue nothing. |
| Q2 | What the email looks like | "Could be a welcome email, would need to be cognisant that there could be no courts free" | A welcome email with two forms, with courts and without (D6, [Email text](#email-text)). |
| Q3 | Nothing open that matches | "Welcome email, stating no courts free" | The no-courts form is sent (D7). |
| Q4 | Slots that have already started | Asked what it meant | Explained in chat. A welcome can go out at any time of day, so it leaves out slots that start at or before the current London time (D9). Slot-opened alerts are unchanged. |
| Q5 | Frontend copy | "Not necessary" | No change under `frontend/`. |
| Q6 | Where the trigger lives | "What do you think is best" | The subscription-sync handler (D2). A first save is the INSERT record it already reads, so the check is one `eventName` test. |
| Q7 | Order and branch | Not answered | Taken as (a): S14 starts after S13 is merged, on its own branch. |

## Scope

- **Trigger.** `createSubscriptionSyncHandler` calls a new `QueueWelcome` use case after a successful sync of an
  INSERT record whose preferences are active and whose stream record is under 15 minutes old (D4). Best effort: a
  failure is logged and doesn't fail the record (D3).
- **Message.** `UserNotificationMessage` gains an optional `kind` field, `"welcome"`. A message without it is a
  slot-opened alert, as today (D5).
- **Notifier.** The handler sends `kind: "welcome"` messages to a new `SendWelcomeEmail` use case and every other
  message to `NotifyUser`, unchanged.
- **Shared matching.** NotifyUser's "read the week's open slots and keep the ones the user wants" step moves into a
  shared function so both use cases use the same rule. NotifyUser's behaviour doesn't change.
- **London time of day.** A domain helper that gives `HH:mm` in Europe/London, for the started-slot filter.
- **Email.** `EmailComposer.composeWelcome` with two forms. `compose` (the alert) is unchanged.
- **Send interval (Q8, open).** With the recommended answer, `SEND_INTERVAL_MS` in `composition/notifyUser.ts`
  drops from the sandbox's 1,000 ms to 150 ms, and its comment cites the production quota and the Notifier's
  `maxConcurrency`. `PacedEmailSender` doesn't change.
- **Infrastructure.** `SubscriptionSync` gains `USER_NOTIFICATION_QUEUE_URL` and `sqs:SendMessage` on
  `UserNotificationQueue`.
- **Dev deploy** of `TennisDev-App`.
- **Docs:** INFRASTRUCTURE.md §6.4 and §7, DATA_MODEL.md §4 (Keeping subscriptions in sync, Notifying), SPEC.md FR3,
  SPEC_IMPLEMENTATION_PLAN.md. With Q8 (a): an amendment note on S06 R6.12, and the pacing lines in
  INFRASTRUCTURE.md §6.4, SOFTWARE_ARCHITECTURE.md, DATA_MODEL.md §4 and README.md.

## Out of scope

- **Emails on later saves**, a pause or a resume (Q1). *(Amended by S19 Q1: a later save with alerts on and changed choices, including a resume, now sends an "alerts saved" email. A pause still sends none.)*
- **A welcome for a user whose first save has alerts paused.** If they turn alerts on later, that's a MODIFY and
  sends nothing. The Setup screen always saves with alerts on, so this only happens through a hand-written API call.
- **A summary of the user's courts and times** in the welcome.
- **Frontend changes** (Q5), including the Setup toast, which already says "We'll email you when a court opens up."
- **Filtering started slots out of slot-opened alerts.** Only the welcome filters them (D9).
- **Storing the email kind in NotificationHistory.** The item shape doesn't change.
- **Changes to AP-07's set-equality rule** (DATA_MODEL.md §8 Q7).
- **Fresher slot data.** The welcome lists what CourtAvailability holds, which is at most one polling cycle (15
  minutes) old between 07:00 and 23:45 London time.
- **Prod stacks** and `legacy/`.

## Must not change

- **The slot-opened path.** The stream handler, AP-04, `NotifyUser`'s results and checks after S13, and the alert
  email byte for byte: the existing golden files in `backend/test/fixtures/emails/` must not change.
- **The subscription sync's result.** Rows are reconciled as before, and a record still fails (and is retried) only
  when decoding or the sync fails. S07 R13.5 holds: the sync function gets no UserPreferences table name and no grant
  on the table. The event source mapping's settings don't change.
- **Slot-opened message bodies**, byte for byte: `{"userId":"…"}`.
- **NotificationHistory, UserPreferences and CourtSubscription**: tables, keys and item shapes.
- **Construct IDs and logical IDs** in `NotificationEngine`. The new environment variable and grant attach to the
  existing `SubscriptionSync` function.
- **The Notifier's IAM policy and environment**, and its SQS source's `batchSize` and `maxConcurrency`.
- **`PacedEmailSender`** and its tests, whatever Q8's answer.
- **`frontend/`, `packages/api-contracts`, `put-preferences`**, every `TennisProd-*` stack, `TennisNotifierStack` and
  `legacy/`.

## References

- DATA_MODEL.md §4 "Notifying: notifier λ" (AP-05 to AP-08), "Keeping subscriptions in sync" (AP-12, AP-13), §5
  (stream fan-out), §8 Q7.
- INFRASTRUCTURE.md §6.4 (NotificationEngine), §7 (IAM), §11 (cost, the open sign-up flag).
- S06 design D2 (set equality), D17, D18 (redacted send errors), D24, D25; S07 design D15 to D19 (subscription sync);
  S13 design D12 (permanent rejections), D14 (dev allow-list), D15 (alerts link), D18 (sign-off), D19 (display name).
- SPEC.md Story 1 and FR3.
- AWS: [Change data capture for DynamoDB Streams](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html).

## Confirmed facts

Checked on 2026-12-30 against the code and the AWS page above. The S13 rows describe S13's design, which isn't built
yet; task 1 checks them against the merged code.

| Fact | Source |
|---|---|
| Saving preferences queues nothing. The only producer on `UserNotificationQueue` is the stream handler, for opened slots. | `NotificationEngine.ts`, `FindSubscribersForOpenedSlots.ts` |
| A user's first save is an `UpdateItem` on a missing item, which the stream records as INSERT. Every later save writes `updatedAt`, so it's a MODIFY. There's no account-deletion flow, so a user's item is INSERTed once unless it's deleted by hand. | `UserPreferencesItem.ts`, DATA_MODEL.md §8 Q4, AWS Streams page |
| The sync mapping has no filter, `TRIM_HORIZON`, `maxRecordAge` 24 hours, 5 retries, `bisectBatchOnError`, `parallelizationFactor` 1, and failures go to `SyncFailures`. | `NotificationEngine.ts` |
| The sync handler decodes `NewImage` into `Preferences`, so `active` is available without a new read. | `decodePreferencesChange.ts` |
| The Notifier reads current preferences (AP-05) and stored open slots (AP-06). It never reads subscription rows, so the sync's writes can't race with it. | `NotifyUser.ts` |
| `UserNotificationMessage` is a strict `{ userId }` object, shared by producer and consumer. | `UserNotificationQueue.ts` |
| `Notification.create` needs at least one slot ID, so an email that lists no slots can't be recorded as a notification. | `Notification.ts` |
| AP-06 returns every stored slot with `available = true` for the court and date. Nothing filters out a slot whose start time has passed. | `DynamoSlotRepository.ts` |
| `LondonDate.today` uses an `Intl.DateTimeFormat` with `timeZone: "Europe/London"`; there's no time-of-day helper yet. | `LondonDate.ts` |
| The alert lists each slot as `Sun 2026-12-27 at 10:00 - £8.40 (1 space)` with a `Book:` line. | `EmailComposer.ts` |
| After S13 the Notifier has `ALLOWED_RECIPIENTS` (dev only) and `SITE_URL`, `PermanentEmailRejection` exists in the `EmailSender` port, and the alert footer has the `/alerts` link and "The CourtPing team". | S13 design |
| S13's dev evidence step (task 10) says an alert can be triggered "by changing preferences". That isn't true before or after S14. | S13 `tasks.md` |
| `SEND_INTERVAL_MS` is 1,000, and its comment says the SES sandbox allows 1 email a second (S06 Q7, D21). `buildNotifyUser` wraps the SES sender in one `PacedEmailSender` per container (S06 D7). | `composition/notifyUser.ts` |
| The Notifier's SQS source has `batchSize: 10` and `maxConcurrency: 2`. Pacing therefore caps alerts at about 2 a second overall, and a batch of 10 takes about 9 s in one container. | `NotificationEngine.ts` |
| SES production access was granted on 2026-12-30: 50,000 emails a day at 14 a second. | S13 `tasks.md` task 13 |

## Architecture

```mermaid
flowchart LR
    U["User (SPA)"] -->|"PUT /me/preferences"| A["put-preferences λ"]
    A -->|"AP-10 UpdateItem"| P[("UserPreferences")]
    P -->|"stream"| S["SubscriptionSync λ<br/>sync rows, then on a fresh<br/>active INSERT: QueueWelcome"]
    S -->|"AP-12, AP-13"| C[("CourtSubscription")]
    S -.->|"new: SendMessage<br/>kind welcome"| Q["UserNotificationQueue"]
    H["StreamHandler λ<br/>(opened slots, AP-04)"] -->|"SendMessage"| Q
    Q --> N["Notifier λ<br/>welcome → SendWelcomeEmail<br/>else → NotifyUser"]
    N -->|"ses:SendEmail"| E["User's mailbox"]
    N -->|"AP-08 (welcome with courts only)"| NH[("NotificationHistory")]
```

### First save to welcome email

1. The user finishes `/setup`. The API writes the item and answers 200, as today.
2. The stream delivers the INSERT record to `SubscriptionSync`, usually within a second or two.
3. The handler decodes the record and syncs the rows, as today.
4. **New:** if the record is an INSERT, `current.active` is true and the record's `ApproximateCreationDateTime` is
   under 15 minutes before now, the handler calls `QueueWelcome.execute(userId)`, which enqueues
   `{ userId, kind: "welcome" }`. A failure is logged as `warn` and the record still succeeds.
5. The Notifier handler sees `kind: "welcome"` and runs `SendWelcomeEmail.execute(userId)`:
   1. AP-05. Skip `no-preferences` or `inactive`.
   2. S13's guard: if `ALLOWED_RECIPIENTS` is set and doesn't hold the email (lower case), skip
      `recipient-not-allowed`.
   3. AP-07: if the user has any notification, skip `already-emailed`. This also stops a repeat after a retry when
      the first welcome listed courts (D7).
   4. AP-06 and match, as NotifyUser does, then drop slots that start at or before the current London time today
      (D9).
   5. Compose the welcome (with or without courts) and send.
   6. With courts: record a `sent` notification with the slot IDs (AP-08). Without courts: record nothing (D8).
6. The time from save to inbox should be a few seconds. The dev evidence measures it.

S13's daily cap isn't checked: step 3 has just shown the user has no notifications, so the cap can't apply.

## Components and Interfaces

### `UserNotificationMessage` and the queue port

```ts
/** "welcome" for S14's first-save email. Absent means a slot opened, so the stream handler's bodies don't change. */
export const NotificationKind = z.enum(["welcome"]);
export type NotificationKind = z.infer<typeof NotificationKind>;

export const UserNotificationMessage = z
  .object({ userId: z.string().min(1), kind: NotificationKind.optional() })
  .strict();

export interface UserNotificationQueue {
  /** One message per user. Throws if any message isn't accepted. */
  enqueue(userIds: readonly UserId[]): Promise<void>;
  /** S14: one welcome message for one user. Throws if it isn't accepted. */
  enqueueWelcome(userId: UserId): Promise<void>;
}
```

A separate method, so `enqueue` and the stream handler's call stay as they are. `SqsUserNotificationQueue` sends the
welcome with `SendMessageBatch` and one entry, through the same failure handling as `enqueue`, so a rejected entry
throws `UserNotificationQueueError` and the grant stays `sqs:SendMessage`.

### `QueueWelcome` (new use case)

```ts
/** S14: queue the welcome email for a user who has just saved preferences for the first time. */
export class QueueWelcome {
  constructor(private readonly queue: Pick<UserNotificationQueue, "enqueueWelcome">) {}
  async execute(userId: UserId): Promise<void> {
    await this.queue.enqueueWelcome(userId);
  }
}
```

The rule for calling it lives in the handler, because it depends on the stream record (event name and age), which the
application layer doesn't see.

### Subscription-sync handler

`SubscriptionSyncDeps` gains `queueWelcome: Pick<QueueWelcome, "execute">` and `clock: Clock`. After the sync
succeeds and its log line is written:

```ts
if (isFreshFirstSave(record, change, deps.clock.now())) {
  try {
    await deps.queueWelcome.execute(change.userId);
    deps.logger.info("welcome queued", { userId: change.userId.value });
  } catch (error: unknown) {
    // Best effort (D3): the rows are synced, and failing the record would retry the sync only to send one email.
    deps.logger.warn("welcome not queued", { userId: change.userId.value, error: describeError(error) });
  }
}
```

`isFreshFirstSave` is true when `record.eventName === "INSERT"`, `change.current?.active === true`, and
`now − ApproximateCreationDateTime × 1000 < WELCOME_MAX_RECORD_AGE_MS` (15 minutes). A record without
`ApproximateCreationDateTime` isn't queued.

### Shared matching (`application/services/wantedOpenSlots.ts`)

```ts
/** How many London dates are read: today and the next 6, the same week the worker checks. Moved from NotifyUser. */
export const DAYS_NOTIFIED: number = 7;

/** AP-06 for every court × date of the week from `now`, filtered by `preferences.wants`. Moved from NotifyUser. */
export async function wantedOpenSlots(
  preferences: Preferences,
  slots: Pick<SlotRepository, "listOpenForCourtDay">,
  now: Date,
): Promise<readonly CourtSlot[]>;
```

NotifyUser calls it in place of its own loop. Its tests don't change and must pass.

### `londonTimeOfDay` (`domain/shared/LondonTime.ts`)

`londonTimeOfDay(now: Date): string` gives `HH:mm` (00:00–23:59) in Europe/London, with one module-level
`Intl.DateTimeFormat` (`hourCycle: "h23"`) as `LondonDate` does. A slot has started when its date is
`LondonDate.today(now)` and its `startTime` is at or before `londonTimeOfDay(now)`. Both are fixed-width `HH:mm`, so
string comparison is correct.

### `SendWelcomeEmail` (new use case)

```ts
export type WelcomeSkipReason = "no-preferences" | "inactive" | "recipient-not-allowed" | "already-emailed";

export type SendWelcomeResult =
  | { userId; outcome: "sent"; slotCount; messageId; recorded }  // recorded is false when slotCount is 0
  | { userId; outcome: "skipped"; reason: WelcomeSkipReason }
  | { userId; outcome: "failed"; reason: "rejected"; slotCount; error: string; recorded };

export class SendWelcomeEmail {
  constructor(
    preferences: PreferencesRepository,
    slots: Pick<SlotRepository, "listOpenForCourtDay">,
    notifications: Pick<NotificationRepository, "latestFor" | "record">,
    sender: EmailSender,
    composer: EmailComposer,
    clock: Clock,
    limits: NotifyUserLimits, // S13's allowed-recipients set, the same instance NotifyUser gets
  );
  execute(userId: UserId): Promise<SendWelcomeResult>;
}
```

Sending and recording follow NotifyUser after S13: send before record; on `PermanentEmailRejection`, record a
`failed` notification when there are slots and return `failed`; any other send error, or a failed record, is
rethrown so SQS retries.

### Notifier handler and composition

`parseBody` returns `{ userId, kind }`. A `welcome` message runs `sendWelcomeEmail.execute`; any other runs
`notifyUser.execute`, as today. Result log lines:

| Result | Line |
|---|---|
| welcome `sent` | `info` "welcome sent" with `userId`, `slotCount`, `sesMessageId` |
| welcome `sent`, `slotCount` > 0, not recorded | also `warn` "notification not recorded", as for alerts |
| welcome `skipped` | `info` "welcome skipped" with `userId`, `reason` |
| welcome `failed` | `warn` "welcome rejected" with `userId`, `slotCount`, `error`; the record succeeds |

`composition/notifyUser.ts` builds both use cases from one set of adapters, so they share the paced sender and its
spacing, `SEND_INTERVAL_MS` (Q8). A welcome in the same batch as alerts waits behind that spacing, which is part of
the save-to-inbox time R11.3 measures.

### `EmailComposer.composeWelcome`

`composeWelcome(recipient: Preferences, slots: readonly CourtSlot[]): OutgoingEmail`. Slots may be empty. It reuses
the alert's greeting, slot grouping, slot lines, styles, escaping and S13's footer. `compose` is unchanged.

### Environment and IAM (`env.ts`, `NotificationEngine.ts`)

| Function | Change |
|---|---|
| `SubscriptionSync` | Env `USER_NOTIFICATION_QUEUE_URL`; `userNotificationQueue.grant(subscriptionSync.fn, "sqs:SendMessage")`. Added after the queue is created, as the stream handler's are, so no construct moves. |
| `Notifier`, `put-preferences` | None. |

`SubscriptionSyncEnv` gains `USER_NOTIFICATION_QUEUE_URL: z.string().min(1)`, so a deploy without it fails at cold
start, as the other functions do.

## Email text

`N` is the slot count. "slot"/"slots", "match"/"matches", "is"/"are" and "court"/"courts" follow `N`. The greeting is
the alert's ("Hi Sam," or "Hi,"). The slot list is exactly the alert's.

### With courts free

- **Subject:** `🎾 Welcome to CourtPing: N tennis courts free now`
- **HTML heading:** `🎾 Welcome to CourtPing`

```
Hi Sam,

Welcome to CourtPing. Your alerts are on.

3 tennis court slots match your choices and are free now:

Highbury Fields Tennis:
  Sat 2027-01-02 at 10:00 - £8.40 (1 space)
  Book: https://…

From now on, we'll email you when another court opens up at one of your times.

Book quickly before they're gone!

Change or pause these alerts: https://dev.courtping.net/alerts

The CourtPing team
```

### No courts free

- **Subject:** `🎾 Welcome to CourtPing`
- **HTML heading:** `🎾 Welcome to CourtPing`

```
Hi Sam,

Welcome to CourtPing. Your alerts are on.

None of your courts are free at your times right now. We'll email you as soon as one opens up.

Change or pause these alerts: https://dev.courtping.net/alerts

The CourtPing team
```

The HTML bodies have the same paragraphs in the alert's layout, with the same footer and escaping. Edit any wording
before gate 2.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | **(Q1)** Only an INSERT record whose preferences are active queues a welcome. | The INSERT is the first save, so no new state is needed to know it's the first. |
| D2 | **(Q6)** The trigger is in the subscription-sync handler, not in `put-preferences` or a second stream consumer. | The sync already reads every save, in order, with retries. `put-preferences` can't tell a first save from a later one without another read, needs an SQS grant, and can't answer well when the save works but the enqueue fails. A second consumer adds a Lambda, a log group and a failure queue for one `SendMessage`. |
| D3 | The enqueue is best effort: a failure logs `warn` and the record succeeds. | The rows matter more. Failing the record would retry an idempotent sync to send one optional email, then put a record whose sync succeeded into `SyncFailures`, which S08 will alarm on. The SDK already retries transient SQS errors. |
| D4 | Only records under 15 minutes old are queued (`ApproximateCreationDateTime`). | The mapping starts at `TRIM_HORIZON` with a 24-hour `maxRecordAge`, so a recreated mapping or a backed-up shard would otherwise send welcomes for saves made hours ago. 15 minutes is one polling cycle. |
| D5 | The message carries an optional `kind: "welcome"`; absent means slot-opened. | Slot-opened bodies, and any message in the queue during the deploy, keep their bytes and meaning. |
| D6 | **(Q2)** A separate `SendWelcomeEmail` use case. `NotifyUser` is untouched apart from calling the shared matching function. | The welcome sends when nothing matches, skips on any earlier email, and reads no cap, so folding it into NotifyUser would put a branch in every step of the alert path. |
| D7 | **(Q3)** The no-courts form is sent. A user with any notification is skipped (`already-emailed`). | The user asked for a welcome either way. The AP-07 check stops a second welcome after a retry when the first listed courts, and skips the welcome if a slot-opened alert got there first, which already showed them an alert. |
| D8 | A welcome with courts is recorded as a `sent` notification; one without courts isn't recorded. | Recording courts lets AP-07 skip an alert for the same set and shows the welcome in History. `Notification` needs at least one slot, and History lists slots, so a no-courts item would need a domain and frontend change. |
| D9 | **(Q4)** The welcome leaves out slots that start at or before the current London time today. Slot-opened alerts don't change. | A welcome can go out at any hour, so it's the email most likely to list a slot that has already started, if stored slots stay open after their start. It's a small pure filter. |
| D10 | S13's dev allow-list applies to the welcome. The daily cap isn't read. | A welcome is an email to a user like any other. The cap can't apply to a user with no notifications. |
| D11 | A rare second no-courts welcome is accepted. | It needs a sync record reprocessed after success (Lambda retries from a failed record's position, so later records in the batch run again) or SQS delivering a message twice. Preventing it needs a "welcomed" marker written by the Notifier, which would add a write grant and a stream record. |

## Error Handling

| Failure | Where it shows | Effect | Response |
|---|---|---|---|
| Enqueue fails (throttling, access denied, SQS down) | Sync handler | `warn` "welcome not queued"; rows synced; no welcome | None. Normal alerts still come. |
| Sync fails | Sync handler | Record fails and is retried as today; nothing is queued until a sync succeeds | As today |
| Record 15 minutes old or older, or without `ApproximateCreationDateTime` | Sync handler | Rows synced, nothing queued | None |
| Sync record reprocessed after it succeeded | Notifier | With courts: second run skips `already-emailed`. Without courts: a second welcome (D11) | None |
| Welcome send rejected (`MessageRejected`) | Notifier | `failed` recorded if it listed courts; `warn`; no retry | As S13 |
| Other send or read error | Notifier | Retried, then `UserNotificationDlq`, as for alerts | As today |
| An old Notifier receives a `kind` message during the deploy | Notifier | Strict parse fails; SQS redelivers after 180 s, by when the new code is live | None. Five receives are allowed. |
| A slot-opened alert reaches the user first | Notifier | Welcome skips `already-emailed` | None |

## Testing Strategy

Test first, as in every spec. New tests are prefixed `S14` and name their requirement.

- **Backend unit:**
  - `UserNotificationQueue` schema: `{ userId }` and `{ userId, kind: "welcome" }` accepted; another `kind` and extra
    fields rejected.
  - `SqsUserNotificationQueue.test.ts`: `enqueue` bodies unchanged byte for byte; `enqueueWelcome` sends one entry
    with `kind`, and a rejected entry throws `UserNotificationQueueError`.
  - `QueueWelcome.test.ts`.
  - `createSubscriptionSyncHandler.test.ts`: queued for a fresh active INSERT; not queued for an inactive INSERT, a
    MODIFY, a REMOVE, a record 15 minutes old or older, a record without a creation time, or a failed decode or sync;
    an enqueue failure logs `warn` and reports no batch item failure; the "subscriptions synced" line unchanged.
  - `LondonTime.test.ts`: GMT and BST instants, midnight, and the clock-change hours.
  - `wantedOpenSlots.test.ts`, and the existing `NotifyUser` tests passing unchanged.
  - `SendWelcomeEmail.test.ts`: each skip and its order, the started-slot filter, with and without courts,
    recording, the rejection path, and rethrows.
  - `createNotifierHandler.test.ts`: dispatch by `kind` and the log lines.
  - `EmailComposer.test.ts` and new golden files (`welcome-two-courts`, `welcome-no-courts`, `welcome-escaped-name`);
    the existing golden files unchanged.
  - `env.test.ts`: `SubscriptionSyncEnv` requires the queue URL.
  - `notifyUser.test.ts` (Q8 (a)): `SEND_INTERVAL_MS` is 150, and 2 × 1,000 / `SEND_INTERVAL_MS` is at most 14. It
    replaces S06's "is 1,000" case.
- **Property tests** (`fast-check`, `numRuns: 100`):
  - Property 1: the handler queues exactly when the record is INSERT, active, synced and under 15 minutes old.
  - Property 2: the welcome never lists a slot that starts at or before the clock's London time on today's date, and
    lists every other wanted open slot in the week.
- **Integration:** `notificationPath.test.ts` on DynamoDB Local: a first save with a matching open slot gives one
  welcome listing it and one notification; a first save with none gives the no-courts welcome and no notification.
- **Infrastructure:** `NotificationEngine.test.ts`: `SubscriptionSync` has the queue URL and exactly
  `sqs:SendMessage` on `UserNotificationQueue`, still nothing on UserPreferences, and an unchanged event source
  mapping; the Notifier's policy unchanged; logical IDs unchanged; `nag.test.ts` with no new acknowledgement.
  Snapshots change only in `SubscriptionSync`'s environment and policy and the `S3Key`s.

## Correctness Properties

### Property 1: Only a fresh first save with alerts on queues a welcome

For any event name, `active` value, record age and sync outcome, the handler calls `QueueWelcome` once exactly when
the record is INSERT, `active` is true, the sync succeeded and the record is under 15 minutes old, and otherwise not
at all.

### Property 2: The welcome lists only slots that haven't started

For any clock time and stored slots, `SendWelcomeEmail` composes with exactly the wanted open slots of the week whose
date is after today, or is today with a start time after the current London `HH:mm`.

## Cost

**Normal month: under $0.01.** Each new user adds one SQS message, one Notifier invocation, AP-05, AP-07, up to
7 × courts queries for AP-06 (21 with today's 3 courts) and one SES email.

**£5 flag: no change.** A welcome is sent once per UserPreferences item, so a script that keeps saving the same
account gets one welcome. Each new account can now cause one email without a slot opening. That adds at most one email
per sign-up to S13's worst case, which is already bounded by the number of accounts and the SES quota.

## Deploy and evidence (gate 5)

Every AWS command is USER-RUN with `aws-vault exec tennis --`. Build, run `npm run verify`, then `cdk synth --strict`.

1. `cdk diff TennisDev-App`: only `SubscriptionSync`'s environment and policy, and the code assets.
2. Deploy `TennisDev-App`.
3. **A first save needs a user with no preferences and no history.** Delete the dev test account's UserPreferences
   item (its REMOVE clears the subscription rows), then delete and recreate the Cognito account with the verified
   address, which gives a new user ID. Removing the old item first means the deleted account gets no more alerts.
4. **With courts:** complete `/setup` with courts and times that have a slot free now. Record the save time, the
   `welcome queued` and `welcome sent` lines, the email's arrival time, subject and body, and that History lists it.
5. Save again on `/alerts`: no `welcome queued` line.
6. **No courts:** repeat step 3, then choose times with nothing free. Record the no-courts email and that History is
   empty.
7. A dev user not on the allow-list (made as in S13 task 10) completes setup: `welcome skipped` with
   `recipient-not-allowed`, and no send.

## Open question for gate 2

Added on 2026-12-30 at your request ("surely we don't need that anymore"). **Open.** `requirements.md` R13 and
`tasks.md` task 8 assume the **Recommended** option.

- **Q8. The send interval.** `SEND_INTERVAL_MS` is 1,000 because the SES sandbox allowed 1 email a second (S06 Q7,
  D21), applied by one `PacedEmailSender` per container (S06 D7). The Notifier's SQS source has `batchSize: 10` and
  `maxConcurrency: 2`, so today alerts go out at about 2 a second overall and a batch of 10 takes about 9 s. S13's
  production access (task 13) raised the account's rate to 14 a second, so the 1 s interval is a sandbox leftover.
  It matters to S14 because a welcome in the same batch as alerts waits behind the pacing, and R11.3 and R12.4
  measure the save-to-inbox time. Removing the pacing isn't free: two containers each sending 10 back to back can go
  over 14 a second, and SES then throttles. A throttle is an `EmailSendError` (not a permanent rejection, S13 D12),
  so the SDK retries it and then SQS redelivers the record.
  (a) **Recommended:** shrink `SEND_INTERVAL_MS` to 150 ms. The smallest value that keeps `maxConcurrency` × rate
  under the quota is 143 ms (2 × 1,000 / 14); 150 ms gives 2 × about 6.7 = about 13.3 a second, so a throttle can't
  happen at today's concurrency, and a batch of 10 takes about 1.4 s. The comment cites the production quota and
  `maxConcurrency` instead of the sandbox. `PacedEmailSender` and its tests don't change. If `maxConcurrency` is
  raised later, the interval has to be worked out again.
  (b) Remove `PacedEmailSender` from the Notifier and rely on the SDK and SQS retries. Fastest when quiet, but bursts
  above 14 a second are throttled and retried, which adds delay and log noise when it happens.
  (c) Keep 1 s. No code change; a welcome behind 9 alerts can wait about 9 s, and the comment still names the
  sandbox.
