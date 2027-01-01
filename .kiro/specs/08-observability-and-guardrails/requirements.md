# Requirements Document

## Introduction

S08 (`08-observability-and-guardrails`) adds the one alarm CourtPing needs before production: it fires when any of the five
failure queues in the notification engine holds a message, and emails the ops address through the existing ops topic. With
partial batch responses a failed record never counts as a Lambda error, so a failure queue is the only place these failures
show up (INFRASTRUCTURE.md §6.7).

This is a hobby project, so S08 is cut to the bare minimum. The other eleven alarms in INFRASTRUCTURE.md §6.7, per-court
metrics, dashboards and custom metrics are out of scope (design D5 to D8). The $6 budget already exists (S13), so S08 adds no
cost guardrail. Criterion IDs are written `R<n>.<m>`. S08 adds no table, key, access pattern or Lambda change.

## Glossary

- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec`, never deploys and never edits a
  file outside this spec's scope.
- **Monitoring**: the construct `Monitoring` in `infrastructure/lib/constructs/Monitoring.ts`, created in `AppStack` under the
  construct ID `Monitoring`.
- **Ops_Topic**: the SNS topic `Monitoring/OpsTopic`, created by S06, whose email subscription exists only when the stage's
  `opsEmail` is set.
- **Failure_Queues**: the five SQS queues `CourtCheckDlq`, `ScheduleDlq`, `StreamHandlerFailures`, `SyncFailures` and
  `UserNotificationDlq` in `NotificationEngine`.
- **Failure_Queue_Alarm**: the one CloudWatch alarm S08 adds, at `Monitoring/FailureQueueAlarm`.
- **Alarms_Flag**: `config.alarms` on `StageConfig`, true in prod and false in dev.
- **Existing_Resources**: every resource in the `TennisDev-*`, `TennisProd-*` and `TennisAccount` templates before S08.
- **Budget**: the S13 budget `CostGuardrailsBudget58D809DD` in `TennisAccount`.
- **Verify_Command**: `npm run verify`.

## Requirements

### Requirement 1: One alarm over the five failure queues

**User Story:** As the owner, I want one alarm that fires when any failure queue holds a message, so that I learn about
failed work without watching the queues.

#### Acceptance Criteria

1. WHERE the Alarms_Flag is true, THE Monitoring SHALL create exactly one `AWS::CloudWatch::Alarm`, the Failure_Queue_Alarm.
2. THE Failure_Queue_Alarm SHALL evaluate one metric math expression that sums the `ApproximateNumberOfMessagesVisible`
   metric of the five Failure_Queues, and SHALL reference no other queue.
3. THE Failure_Queue_Alarm SHALL read each queue's metric with the statistic `Maximum` over a period of 300 seconds.
4. THE Failure_Queue_Alarm SHALL use the comparison `GreaterThanOrEqualToThreshold` with a threshold of 1, one evaluation
   period and one datapoint to alarm.
5. THE Failure_Queue_Alarm SHALL set `TreatMissingData` to `notBreaching`.
6. THE Failure_Queue_Alarm SHALL have a description that names the five Failure_Queues and tells the reader to search the
   worker's logs for the `court check failed` line.

### Requirement 2: The ops address is emailed

**User Story:** As the owner, I want the alarm to email me, and to email me again when it clears, so that I know both when to
look and when the queues are empty.

#### Acceptance Criteria

1. WHEN a Failure_Queue holds a message, THE Failure_Queue_Alarm SHALL move to the `ALARM` state and publish to the Ops_Topic
   within 10 minutes of the message becoming visible.
2. WHEN the Failure_Queue_Alarm returns to the `OK` state, THE Failure_Queue_Alarm SHALL publish to the Ops_Topic.
3. THE Failure_Queue_Alarm SHALL have the Ops_Topic as its only alarm action and its only OK action, and no insufficient-data action.
4. THE Monitoring SHALL reuse the Ops_Topic and its subscription unchanged, and SHALL add no topic or subscription. It SHALL add exactly one topic policy statement, allowing `cloudwatch.amazonaws.com` to `sns:Publish` to the Ops_Topic only when the source is the Failure_Queue_Alarm in this account, and the SES statement and the TLS-only deny SHALL be unchanged.

### Requirement 3: Alarms exist in prod only

**User Story:** As the owner, I want dev to stay free of alarms, so that a throwaway stage never emails me or adds cost.

#### Acceptance Criteria

1. WHERE the Alarms_Flag is false, THE Monitoring SHALL create no `AWS::CloudWatch::Alarm`.
2. THE `TennisProd-App` template SHALL contain exactly one `AWS::CloudWatch::Alarm`, and THE `TennisDev-App` template SHALL contain none.
3. THE `StageConfig` SHALL keep the Alarms_Flag `true` for prod and `false` for dev after S08.

### Requirement 4: Nothing existing changes

**User Story:** As the owner, I want S08 to add an alarm and nothing else, so that it can't break polling or notification.

#### Acceptance Criteria

1. THE `NotificationEngine` SHALL expose the five Failure_Queues as a read-only list and SHALL change no queue setting,
   Lambda setting, IAM statement or environment variable.
2. THE logical ID of every Existing_Resource SHALL be the same before and after S08.
3. THE Budget SHALL be unchanged, and THE `TennisAccount` template SHALL be identical before and after S08.
4. THE Ops_Topic subscription `MonitoringOpsTopicwinseyjrogooglemailcomB7DE168F` in dev SHALL be unchanged.
5. THE `TennisProd-App` and `TennisDev-App` snapshots SHALL differ from their pre-S08 versions only by the
   Failure_Queue_Alarm and the added CloudWatch statement in `MonitoringOpsTopicPolicyAC24F3E7`, both in the prod snapshot.
6. THE `TennisProd-Stateful`, `TennisProd-Edge`, `TennisDev-Stateful` and `TennisDev-Edge` templates SHALL be unchanged.
7. THE backend code and the bundled Lambda assets SHALL be unchanged, so no function's `S3Key` changes.

### Requirement 5: Security and cost

**User Story:** As the owner, I want the alarm to pass the existing checks and cost nothing, so that it never needs a
second look.

#### Acceptance Criteria

1. THE infrastructure tests SHALL pass cdk-nag's `AwsSolutions` checks for every stack with no new acknowledgement.
2. THE Failure_Queue_Alarm SHALL add no IAM role, policy statement, KMS key or other billable resource.
3. THE alarm SHALL count as five alarm metrics, inside CloudWatch's ten free alarm metrics, so the monthly cost is $0
   (design D9, verified in task 1).
4. THE Verify_Command SHALL pass.

### Requirement 6: Dev evidence

**User Story:** As the owner, I want to see the alarm fire and clear in dev before prod relies on it, so that I know the
email arrives.

#### Acceptance Criteria

1. WHEN the User turns the Alarms_Flag on in dev, deploys `TennisDev-App` and sends a message to dev's `CourtCheckDlq`, THE
   Failure_Queue_Alarm SHALL enter `ALARM` and the ops address SHALL receive an email within 10 minutes.
2. WHEN the User purges `CourtCheckDlq`, THE Failure_Queue_Alarm SHALL return to `OK` and the ops address SHALL receive an email.
3. WHEN the evidence is recorded, THE User SHALL set the Alarms_Flag back to `false` in dev and deploy `TennisDev-App`, and
   THE dev stack SHALL contain no alarm.
4. THE Agent SHALL prepare every AWS command with the prefix `aws-vault exec tennis --` and the region `eu-west-2`, and THE User SHALL run them.

### Requirement 7: Documents match the build

**User Story:** As the owner, I want the docs to describe what was built, so that the plan and the architecture agree.

#### Acceptance Criteria

1. THE INFRASTRUCTURE.md §6.7 SHALL describe the one alarm and state the reason each of the other eleven alarms is not built.
2. THE SPEC_IMPLEMENTATION_PLAN.md S08 entry SHALL state the key criterion "WHEN any failure queue holds a message THE SYSTEM
   SHALL email the ops address within 10 minutes" and SHALL not mention the heartbeat alarm.
3. THE documents SHALL record the blind spot that a single court returning 200 with empty lists raises no alarm.
4. WHEN S08 is done, THE SPEC_IMPLEMENTATION_PLAN.md S08 entry SHALL have the status Done.
