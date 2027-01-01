# Design Document: 08-observability-and-guardrails

> **Status:** draft 1. Scope agreed with the owner: hobby project, bare minimum before prod, no per-court metrics.
> **Depends on:** S05 and S07 (the failure queues), S06 (`Monitoring/OpsTopic`), S13 (the budget). Runs before S11.
> Implementation language: TypeScript (strict), CDK L2 constructs only. The task list is in `tasks.md`.

## Overview

S08 adds one CloudWatch alarm, "a failure queue holds a message", to `Monitoring`, and wires the five failure queues to it.
Nothing else changes.

## Architecture

Queues are private to `NotificationEngine` today and `Monitoring` is created before the engine (the engine needs
`EmailSending`, which needs the ops topic), so the wiring is two small additions:

```
AppStack
  monitoring = new Monitoring(...)                 // unchanged, creates OpsTopic
  email      = new EmailSending(..., monitoring.opsTopic)
  engine     = new NotificationEngine(...)         // gains `failureQueues`
  monitoring.addFailureQueueAlarm(engine.failureQueues)   // new, a no-op unless config.alarms
```

## Components and Interfaces

```ts
// NotificationEngine.ts (additive)
readonly failureQueues: readonly IQueue[]; // CourtCheckDlq, ScheduleDlq, StreamHandlerFailures, SyncFailures, UserNotificationDlq

// Monitoring.ts (additive; keeps props.config)
addFailureQueueAlarm(queues: readonly IQueue[]): void; // no-op unless config.alarms; throws unless queues.length === 5
```

`AppStack` is the only caller. No Lambda, backend or port changes.

## Data Models

None. S08 adds no table, key, access pattern or environment variable. Its one new resource is
`Monitoring/FailureQueueAlarm` (`AWS::CloudWatch::Alarm`), described in D1.

## Confirmed facts

Read from the code on 2026-12-31.

- `NotificationEngine.ts` creates the five failure queues as local variables: `courtCheckDlq` (`CourtCheckDlq`), `scheduleDlq`
  (`ScheduleDlq`), `streamFailures` (`StreamHandlerFailures`), `syncFailures` (`SyncFailures`) and `userNotificationDlq`
  (`UserNotificationDlq`). It exposes none of them. Its class comment says `config` is kept "so S08 can read `config.alarms`
  here"; D2 puts the gate in `Monitoring` instead, so that comment needs rewording.
- `Monitoring.ts` takes only `config`, creates `OpsTopic` (`enforceSSL: true`, unencrypted so alarms can publish; but see D11 for the policy statement CloudWatch also needs) and
  exposes it as `opsTopic`. Its comment says S08 adds its alarms here.
- `config.alarms` is on `StageConfig`: `true` in prod and `false` in dev (`infrastructure/lib/config.ts`). Nothing reads it yet.
- `AppStack.ts` builds `Monitoring`, then `EmailSending`, then `NotificationEngine`, and does not keep the engine in a variable.
- Prod's `opsEmail` is `null` until S11, so prod's Ops_Topic has no subscriber. The alarm is built and deployed with prod,
  but nobody receives its email until S11 sets the address (D10).
- Tests that touch this: `test/Monitoring.test.ts` (both stage configs, a bare stack), `test/NotificationEngine.test.ts`
  (logical-ID table, `QUEUE_IDS`), `test/app.test.ts` (per-stack resource-type lists, R8.4), `test/nag.test.ts` and the
  snapshot in `test/__snapshots__/snapshot.test.ts.snap`.
- The worker logs `court check failed` in `backend/src/entrypoints/engine/createWorkerHandler.ts`, with the court, date and
  message ID.
- SQS stops reporting metrics for a queue that has been empty and idle for about six hours, and a queue that holds a message
  keeps reporting. So an empty failure queue yields missing data, which D4 treats as not breaching.

## Decisions

### D11: Explicit publish grant for CloudWatch (found in the dev test, task 5.1)
This design first assumed a same-account alarm could publish to the ops topic with no topic policy. It can't: once a topic
has an explicit policy (here the TLS deny from `enforceSSL` and S06's SES allow), CloudWatch has no publish permission. The dev
alarm moved to `ALARM` at 2027-01-01T19:37:45Z and its action failed with "CloudWatch Alarms is not authorized to perform:
SNS:Publish" on the ops topic. `Monitoring.addFailureQueueAlarm` now calls `opsTopic.addToResourcePolicy` with one Allow
statement: principal `cloudwatch.amazonaws.com`, `sns:Publish`, resource the ops topic, conditions `ArnLike`
`aws:SourceArn` = the alarm's ARN and `StringEquals` `aws:SourceAccount` = the stack account. It is added only where
`config.alarms` is true, so dev's policy is unchanged while alarms are off. The SES statement, TLS deny and subscription are
unchanged. The statement adds no billable resource and no cdk-nag finding.

### D1: One alarm on a metric math sum

`Monitoring/FailureQueueAlarm` is a `cloudwatch.Alarm` on a `MathExpression` with expression `SUM([m1,m2,m3,m4,m5])`.
Each `mN` is `queue.metricApproximateNumberOfMessagesVisible({ statistic: "Maximum", period: Duration.minutes(5) })`, in the
fixed order `CourtCheckDlq`, `ScheduleDlq`, `StreamHandlerFailures`, `SyncFailures`, `UserNotificationDlq`. The expression's
own period is 5 minutes. One alarm gives one email for one cause, and the description says where to look. Five alarms would
email five times for a burst.

| Setting | Value |
|---|---|
| Comparison | `GreaterThanOrEqualToThreshold` |
| Threshold | 1 |
| Evaluation periods, datapoints to alarm | 1, 1 |
| Missing data | `notBreaching` (D4) |
| Alarm action, OK action | `SnsAction(opsTopic)` for both; no insufficient-data action |
| Description | Names the five queues (construct IDs) and says to search the worker's log group for `court check failed` |

Timing for R2.1: SQS publishes the metric every minute, the alarm evaluates a 5-minute period, and SNS delivers in seconds.
A message therefore alarms within about 6 to 7 minutes, inside 10.

### D2: Wiring by a method, not a constructor prop

`Monitoring` is created before the engine, so it can't take the queues in its constructor. Passing the ops topic into the
engine and putting the alarm there would work but moves the alarm out of `Monitoring`, where S06 and the docs say it lives.
So:

- `NotificationEngine` gains `readonly failureQueues: readonly IQueue[]`, the five queues in the D1 order. It reads the local
  variables that already exist, so no construct, ID or setting changes.
- `Monitoring` keeps `config` from its props and gains `addFailureQueueAlarm(queues: readonly IQueue[]): void`. It returns at
  once when `config.alarms` is false. Otherwise it creates the alarm at construct ID `FailureQueueAlarm`.
- `AppStack` keeps the engine in a variable and calls `monitoring.addFailureQueueAlarm(engine.failureQueues)` after it.

The alarm's logical ID becomes `MonitoringFailureQueueAlarm<hash>`. It is new, so nothing existing moves. The construct ID is
fixed from the first synthesis, as `Monitoring` and `OpsTopic` are.

### D3: Prod only, through `config.alarms`

The gate is `config.alarms` read inside `Monitoring`. Dev's template has no alarm, so dev's `cdk diff` shows no differences.
Dev verification flips the flag by hand (D11).

### D4: Missing data is not breaching

An empty failure queue can stop reporting (Confirmed facts), so missing data is the normal state. Treating it as `breaching`
would page every quiet night. Treating it as `notBreaching` loses nothing: a queue that holds a message reports.

### D5: Out of scope, Lambda errors and throttles (INFRASTRUCTURE.md alarms 1 and 2)

With partial batch responses a failed record isn't a Lambda error, and the failure queues catch it. A function crash that
never reaches a queue shows up as a missing email or in the logs. Not worth two more alarms on a hobby project.

### D6: Out of scope, iterator age and the heartbeat (alarms 7 to 9)

A stalled stream ends in the failure queue once its retry limits are reached (S05 and S07 set `retryAttempts` and
`maxRecordAge`). The heartbeat alarm also needs overnight handling (no runs 23:45 to 07:00), which is complexity for a signal
the owner can see by not getting alerts. Removed, not deferred.

### D7: Out of scope, API 5xx and SES reputation (alarms 10 to 12)

SES bounce and complaint events already email the ops topic through S06's event destination, so the reputation alarms
duplicate them. API 5xx affects one signed-in user at a time, who sees the error.

### D8: Out of scope, per-court health, dashboards and custom metrics

No per-court metrics and no dashboards: the console's built-in views are enough. **Known blind spot:** a single court that
starts returning 200 with empty lists raises no alarm, because nothing fails. The owner notices it as missing alerts for that
court. Recorded in INFRASTRUCTURE.md §6.7 (R7.3).

### D9: Cost

CloudWatch gives 10 alarm metrics free each month. A metric math alarm is billed per metric it reads, which is 5 here, so the
alarm is inside the free tier and costs $0. Confirmed in task 1 on the [CloudWatch pricing page](https://aws.amazon.com/cloudwatch/pricing/):
a metric alarm is charged per metric listed in its metric expression (up to 10 with metric math), and the free tier is
10 alarm metrics for standard-resolution alarms that list metrics directly (not a Metrics Insights query). The alarm is
standard resolution (5-minute period) and lists five SQS metrics. Without the free tier it would be 5 × $0.10 = $0.50 a month. Nothing else is added, so nothing approaches £5 a month. The $6 Budget
(S13) stays the backstop.

### D10: Prod's ops address is still null

Prod's Ops_Topic has no subscriber until S11 sets `opsEmail` (S06 D5). The alarm exists from the next prod deploy but emails
nobody until then. S11's checklist already includes the address. S08 doesn't set it, because the owner supplies it.

### D11: Dev verification flips `config.alarms` by hand

Two ways to verify in dev: edit `alarms: false` to `true` in `config.ts` for the test, or add a one-off flag. The edit costs no
code and is reverted by hand, but it must not be committed, and some config tests pin dev's value. Chosen: the edit, with the
test-and-revert in one task (task 5), a "do not commit" note, and `git diff infrastructure/lib/config.ts` empty as the final
check. The flag would add code that exists only for one test.

### D12: The alarm stays on after a purge

An alarm returns to `OK` when the visible count drops, so the owner purges or redrives a failure queue after reading it. A
message left unread stays visible for the queue's 14 days and the alarm stays in `ALARM` the whole time. That is the wanted
behaviour: one unresolved failure, one standing alarm.

## Error handling

| Situation | Behaviour |
|---|---|
| `config.alarms` false | `addFailureQueueAlarm` returns without creating anything |
| A queue list that isn't exactly five | Synthesis fails with a message naming the count, so a sixth queue added later can't be silently left out of the sum or a queue dropped from the list |
| Ops topic has no subscriber (prod before S11) | The alarm state changes and the publish succeeds, nobody is emailed (D10) |
| A subscription email isn't confirmed | SNS holds it as pending; the alarm still changes state. Confirmed in dev on 2026-12-28 (INFRASTRUCTURE.md §6.7) |

## Testing strategy

Infrastructure only, so example-based construct tests and the existing snapshot, not property tests.

- `Monitoring.test.ts`: a test stack builds five queues and calls `addFailureQueueAlarm`. Prod config: one alarm, the
  expression, exactly five `MetricStat`s with the right queue names in order, `Maximum`, period 300, threshold 1,
  `GreaterThanOrEqualToThreshold`, one evaluation and one datapoint, `notBreaching`, alarm and OK actions both equal to the topic ARN,
  no insufficient-data action, a description that names the queues and `court check failed`. Dev config: zero alarms. The
  existing `OpsTopic` tests pass unchanged.
- `NotificationEngine.test.ts`: `failureQueues` has five entries whose logical IDs are the five in the existing table; no
  other resource changes.
- `app.test.ts`: `TennisProd-App` gains `AWS::CloudWatch::Alarm` in its resource-type list, `TennisDev-App` doesn't, and the
  logical-ID locks pass unchanged.
- `nag.test.ts`: all stacks pass with no acknowledgement.
- Snapshot: the only diff is the alarm in `TennisProd-App`.

## Risks

- **The alarm is silent in prod until S11 sets `opsEmail`** (D10).
- **A sixth failure queue added later** isn't in the alarm unless `failureQueues` gets it. The five-queue check in Error
  handling catches the list changing size only if the test's expected count changes too, so the engine test pins the five IDs.
- **The blind spot in D8.**

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. S08 is
infrastructure as code: a declarative template with no function of varying input, so property-based tests don't apply (they
would be 100 runs of one assertion).*

There are no universally quantified properties. Each requirement is covered by the example-based construct and snapshot tests
in "Testing strategy".
