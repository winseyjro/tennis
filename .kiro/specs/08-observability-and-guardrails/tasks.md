# Implementation Plan: 08-observability-and-guardrails

## Overview

S08 is a small change in TypeScript (strict), in this order: the starting point (task 1), the alarm and its wiring, tests first
(task 2), a checkpoint (task 3), your `cdk diff` (task 4), the dev alarm test (task 5), docs (task 6) and close-out (task 7).

Conventions:

- **Test first.** Sub-task 2.1 writes the failing tests and 2.2 implements. 2.2 edits no test, except the snapshot, which it
  regenerates with `npm test -w infrastructure -- -u`.
- **Test names.** New blocks are prefixed `S08` and name the requirement, for example `describe("S08 R1.2 the expression", ...)`.
  No property tests: the design says none apply.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each command
  and checks the evidence. Every AWS command is `aws-vault exec tennis -- ...` with region `eu-west-2`. The agent never runs
  `aws-vault exec`, never deploys and never deploys `TennisProd-*` or `TennisAccount`.
- **Cost.** S08 adds nothing billable (design D9). Flag anything that could take the monthly bill past £5.
- **Never stage or commit, and never create a branch.** Changes are left uncommitted for you to review. Never stage any
  `tasks.meta.json`. Task 5's temporary `alarms: true` in `config.ts` must never be committed.

## Tasks

- [x] 1. Starting point
  - Re-read `Monitoring.ts`, `NotificationEngine.ts`, `AppStack.ts` and `config.ts` against design "Confirmed facts" and record
    any difference here. If one changes the design, stop and ask before task 2
  - Check [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/) for how a metric math alarm over five metrics is
    billed and that the free tier covers ten alarm metrics. Record the answer with its source, and correct design D9 and R5.3
    if it is wrong (S08's "(verify)")
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 5.3, 5.4_

- [x] 2. The alarm and its wiring
  - [x] 2.1 Write failing tests
    - `infrastructure/test/Monitoring.test.ts`: `S08 R1.1–R1.6`, `S08 R2.3` and `S08 R2.4` against a test stack with five
      queues, using prod's config: one `AWS::CloudWatch::Alarm`; the expression `SUM([m1,m2,m3,m4,m5])` over exactly five
      `MetricStat`s on `AWS/SQS` `ApproximateNumberOfMessagesVisible`, each `Maximum`, period 300, with the five queue names
      in the design D1 order and no other queue; `GreaterThanOrEqualToThreshold`, threshold 1, one evaluation period, one
      datapoint; `TreatMissingData` `notBreaching`; `AlarmActions` and `OKActions` each exactly the ops topic ARN and no
      `InsufficientDataActions`; a description containing all five queue IDs and `court check failed`; the topic and its
      subscription unchanged, and the policy holding the TLS deny plus one CloudWatch `sns:Publish` allow scoped to the alarm ARN and account (the original test asserted an unchanged policy; corrected after the dev test, design D11)
    - Same file: `S08 R3.1` (dev's config creates no alarm), and a list of four or six queues fails synthesis with a message
      naming the count (design "Error handling")
    - `infrastructure/test/NotificationEngine.test.ts`: `S08 R4.1` (`failureQueues` holds the five queues whose logical IDs
      are the five already in the file's table, in the D1 order, and the engine's resource list and logical IDs are unchanged)
    - `infrastructure/test/app.test.ts`: `S08 R3.2` (`TennisProd-App` has exactly one `AWS::CloudWatch::Alarm` and
      `TennisDev-App` none; add the type to prod's R8.4 resource-type list only), `S08 R4.2`, `S08 R4.6` (the existing
      logical-ID locks pass unchanged, and the other four stateful and edge templates have no new resource types)
    - `infrastructure/test/nag.test.ts`: `S08 R5.1` (all stacks pass with no acknowledgement; passes before the change, stays as a guard)
    - Run `npx jest test/Monitoring.test.ts test/NotificationEngine.test.ts test/app.test.ts test/nag.test.ts` from
      `infrastructure/`: only the new cases fail
    - _Requirements: 1.1–1.6, 2.3, 2.4, 3.1, 3.2, 4.1, 4.2, 4.6, 5.1_
  - [x] 2.2 Implement the alarm
    - `NotificationEngine.ts`: `readonly failureQueues: readonly IQueue[]`, the five queues in the D1 order, set from the
      existing locals. No other line of the engine changes. Reword the class comment that says S08 reads `config.alarms` in
      the engine
    - `Monitoring.ts`: keep `config`, add `addFailureQueueAlarm(queues)` as in design D1, D2 and "Error handling", with "why"
      comments for the sum, `notBreaching` and the single alarm action. Update the class comment
    - `AppStack.ts`: keep the engine in a variable and call `monitoring.addFailureQueueAlarm(engine.failureQueues)` after it,
      with a comment citing D2
    - Regenerate the snapshot. The diff must be only the `MonitoringFailureQueueAlarm<hash>` resource and one added statement in `MonitoringOpsTopicPolicyAC24F3E7` in `TennisProd-App`
      (R4.5). List it here, with the logical ID, for task 5 and the docs
    - Confirm `git diff --stat backend` is empty and the snapshot shows no `S3Key` change (R4.7), and `TennisAccount` is
      unchanged (R4.3)
    - _Requirements: 1.1–1.6, 2.1–2.4, 3.1–3.3, 4.1–4.7, 5.1, 5.2_

- [x] 3. Checkpoint
  - Run `npm run verify` and `npx cdk synth --strict` in `infrastructure/` (no credentials needed) and paste both summaries
  - Review the whole diff against the 2.2 list: only `NotificationEngine.ts`, `Monitoring.ts`, `AppStack.ts`, their tests and the
    snapshot changed, and no file under `backend/`, `frontend/` or `legacy/`
  - _Requirements: 4.5, 4.7, 5.4_

- [x] 4. `cdk diff` (USER-RUN)
  - You run, from `infrastructure/`, and paste the output:
    - `aws-vault exec tennis -- npx cdk diff TennisDev-App`. Expected: no differences (R3.1, R4.4)
    - `aws-vault exec tennis -- npx cdk diff TennisProd-App`. Expected: one added `AWS::CloudWatch::Alarm` and `[~]` on `MonitoringOpsTopicPolicyAC24F3E7` (the added
      CloudWatch statement only), nothing else
      if prod is already deployed. If prod isn't deployed yet, the diff shows the whole stack as new: then check the alarm
      in the prod part of the snapshot instead, and record that here
    - `aws-vault exec tennis -- npx cdk diff TennisAccount`. Expected: no differences (R4.3)
  - The agent checks each diff against the expectation above and stops if any existing resource is `[~]` or `[-/+]`
  - This task deploys nothing; prod is deployed in S11
  - _Requirements: 3.1, 3.2, 4.2, 4.3, 4.4_

- [x] 5. Dev alarm test (USER-RUN)
  - The agent prepares, and you run and paste, from `infrastructure/` unless a command says otherwise. Region `eu-west-2`
    throughout. Queue URL and alarm name come from the stack, not from memory
  - [x] 5.1 Turn the alarm on in dev and deploy
    - In `infrastructure/lib/config.ts`, set dev's `alarms: false` to `true` (temporary, never committed; some config tests
      fail while it's on, which is expected)
    - `aws-vault exec tennis -- npx cdk deploy TennisDev-App`. Expected: one `AWS::CloudWatch::Alarm` added and `[~]` on `MonitoringOpsTopicPolicyAC24F3E7` (the added CloudWatch
      statement only), nothing else changed
    - Look up names:
      ```sh
      DLQ=$(aws-vault exec tennis -- aws cloudformation describe-stack-resource --stack-name TennisDev-App \
        --logical-resource-id NotificationEngineCourtCheckDlqC4171974 --query StackResourceDetail.PhysicalResourceId \
        --output text --region eu-west-2 --no-cli-pager); echo "$DLQ"
      ALARM=$(aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-App \
        --region eu-west-2 --no-cli-pager --output text \
        --query "StackResources[?ResourceType=='AWS::CloudWatch::Alarm'].PhysicalResourceId|[0]"); echo "$ALARM"
      aws-vault exec tennis -- aws cloudwatch describe-alarms --alarm-names "$ALARM" --region eu-west-2 --no-cli-pager \
        --query 'MetricAlarms[0].{state:StateValue,threshold:Threshold,op:ComparisonOperator,missing:TreatMissingData,actions:AlarmActions,ok:OKActions,description:AlarmDescription}'
      ```
      Expected: `INSUFFICIENT_DATA` or `OK`, threshold 1, `GreaterThanOrEqualToThreshold`, `notBreaching`, one alarm action
      and one OK action, both the dev ops topic
    - _Requirements: 6.1_
  - [x] 5.2 Fire the alarm
    - `aws-vault exec tennis -- aws sqs send-message --queue-url "$DLQ" --message-body 's08 alarm test' --region eu-west-2 --no-cli-pager`
    - Note the time. Check the state at intervals and paste each result until it is `ALARM` (expected within 10 minutes):
      `aws-vault exec tennis -- aws cloudwatch describe-alarms --alarm-names "$ALARM" --region eu-west-2 --no-cli-pager --query 'MetricAlarms[0].[StateValue,StateUpdatedTimestamp]'`
    - Record the time the email arrived at `winseyjro@googlemail.com`, its subject and the first lines of its body (R6.1)
    - _Requirements: 2.1, 6.1_
  - [x] 5.3 Clear it
    - `aws-vault exec tennis -- aws sqs purge-queue --queue-url "$DLQ" --region eu-west-2 --no-cli-pager`
    - Check the state until `OK` (up to about 10 minutes) and record the OK email (R6.2)
    - _Requirements: 2.2, 6.2_
  - [x] 5.4 Turn it off again
    - Set dev's `alarms` back to `false` in `config.ts`; `git diff infrastructure/lib/config.ts` must be empty
    - `aws-vault exec tennis -- npx cdk diff TennisDev-App` shows only the alarm removed, then
      `aws-vault exec tennis -- npx cdk deploy TennisDev-App`, then `describe-alarms` for `"$ALARM"` returns an empty list
    - Run `npx jest` in `infrastructure/`: all pass again
    - _Requirements: 3.3, 6.3_
  - If the email doesn't arrive, check in order: the alarm's state history
    (`aws cloudwatch describe-alarm-history --alarm-name "$ALARM"`), the topic's subscription status, and the spam folder. Record
    what was wrong before changing any code
  - _Requirements: 2.1, 2.2, 6.1–6.4_

- [x] 6. Update docs
  - `docs/architecture/INFRASTRUCTURE.md` §6.7: reduce the alarm table to the one alarm with its settings and the alarm's
    logical ID; keep the ops-topic text; add an "Not built" list giving the reason for each of the other eleven alarms (design
    D5 to D7), the D8 blind spot, and the D10 note that prod's address is null until S11. Remove the heartbeat-at-night and
    bounce-threshold bullets and the 12-alarm cost line, and state the cost as $0 with the source from task 1. Update any other
    mention of "the 12 alarms" or S08's alarms elsewhere in the file (search `alarm`)
  - `docs/development/SPEC_IMPLEMENTATION_PLAN.md` S08 entry: Implements "one alarm over the five failure queues"; Scope
    and Must not change as in the requirements (no Lambda behaviour, no queue settings, no existing logical ID, the S13 budget,
    the S06 ops subscription); Key criterion "WHEN any failure queue holds a message THE SYSTEM SHALL email the ops address
    within 10 minutes"; remove the heartbeat criterion and the `cost-check` run; Verification as in tasks 2 and 5; fix the
    §1 build-order sentence if it says S08 covers more than this
  - `SPEC.md`, `ARCHITECTURE.md` and `README.md`: add or change a line only if one mentions alarms, monitoring or S08
  - _Requirements: 7.1–7.3_

- [x] 7. Close-out
  - SPEC_IMPLEMENTATION_PLAN.md: S08 status Done, with the verify summary, the dev evidence times from task 5 and the
    blind spot (R7.4)
  - Run `npm run verify` and paste the summary
  - List what remains: set prod's `opsEmail` in S11 so the alarm reaches someone; the eleven alarms not built, reopened only if a
    real failure shows one is needed; the D8 blind spot
  - _Requirements: 5.4, 7.3, 7.4_

## Notes

- Tasks 4 and 5 are USER-RUN: the agent prepares the commands and reads your pasted output.
- 2.1's tests fail until 2.2 adds `failureQueues` and `addFailureQueueAlarm`, so `tsc` errors in the test files until then.
  Jest still runs, because ts-jest only transpiles.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["3"] },
    { "id": 4, "tasks": ["4"] },
    { "id": 5, "tasks": ["5.1"] },
    { "id": 6, "tasks": ["5.2"] },
    { "id": 7, "tasks": ["5.3"] },
    { "id": 8, "tasks": ["5.4"] },
    { "id": 9, "tasks": ["6"] },
    { "id": 10, "tasks": ["7"] }
  ]
}
```
