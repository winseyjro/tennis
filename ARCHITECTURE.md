# Tennis Court Availability Notifier — Architecture

> **Status:** In progress  
> **Last updated:** November 2026  
> This document is a living reference. Update it as the system evolves.

---

## Target architecture (proposed, not yet built)

The component diagram is in
[`docs/architecture/component-architecture.drawio`](./docs/architecture/component-architecture.drawio).
Open it in draw.io (desktop, app.diagrams.net, or a draw.io editor extension).
Tables, keys and every query pattern are in [`docs/architecture/DATA_MODEL.md`](./docs/architecture/DATA_MODEL.md).
Code layers, DynamoDB repositories, folder structure and testing are in
[`docs/architecture/SOFTWARE_ARCHITECTURE.md`](./docs/architecture/SOFTWARE_ARCHITECTURE.md).
CDK stacks, settings for each component, IAM, cdk-nag, deployment and cost are in
[`docs/architecture/INFRASTRUCTURE.md`](./docs/architecture/INFRASTRUCTURE.md).
How it gets built is in [`docs/development/AGENTIC_WORKFLOW.md`](./docs/development/AGENTIC_WORKFLOW.md) (agent workflow,
approval gates, Kiro configuration) and
[`docs/development/SPEC_IMPLEMENTATION_PLAN.md`](./docs/development/SPEC_IMPLEMENTATION_PLAN.md) (Kiro specs S00–S11).

Decisions behind it:
- **Plain AWS CDK, no Amplify.** Every resource is written by hand, so how it all connects is visible in code.
- **Two stacks.** `StatefulStack` holds the Cognito user pool and DynamoDB tables, with termination protection. `AppStack` holds everything else and can be redeployed freely.
- **Subscription rows instead of a user scan.** `UserPreferences` is the source of truth. A stream-triggered Lambda turns each user's
  preferences into `CourtSubscription` rows keyed `court#day#hour`, so when a slot becomes available the stream handler runs
  one Query rather than scanning every user.
- **Per-user API access.** Each API Lambda takes `userId` from the JWT `sub` claim, never from the request body. Clients have no access to
  `CourtSubscription` or `CourtAvailability`.

Decided: region eu-west-2 (London), Node.js 26, CloudFront Free plan. Open: whether the frontend is in scope now
(SPEC.md currently lists a web UI as a non-goal).

> The sections below describe the original single-Lambda design and are out of date. The current code
> already runs the event-driven version (orchestrator → SQS → worker → stream → notifier). Rewrite them once
> the target architecture is built.

---

## Overview

A serverless TypeScript application that polls the Better.org.uk booking API for
available tennis courts at Islington Tennis Centre, then sends personalised email
notifications to subscribed users based on their individual preferences.

No automatic booking is performed — the system is notification-only. Users receive
a direct link and book themselves.

---

## High-Level Flow

```
EventBridge Scheduler (every 15 min)
        │
        ▼
  AWS Lambda (Node.js)
        │
        ├─── 1. Fetch available dates
        │         better-admin.org.uk/api/activities/venue/.../dates
        │
        ├─── 2. Fetch time slots per court per date
        │         better-admin.org.uk/api/activities/venue/.../v2/times?date=
        │
        ├─── 3. Load all active users from DynamoDB
        │         Table: tennis-court-users
        │
        ├─── 4. Match slots to each user's preferences
        │         (courts, days of week, time window)
        │
        └─── 5. Send personalised email via AWS SES
                  One email per user if they have matching slots
```

---

## AWS Services

| Service | Purpose | Notes |
|---|---|---|
| **Lambda** | Runs the checker + notifier | Node.js 22, ~128MB memory |
| **EventBridge Scheduler** | Triggers Lambda every 15 minutes | Extra polls at 22:00 and 22:05 for the newest date (opens at about 10pm) |
| **DynamoDB** | Stores user preferences | On-demand billing, single table |
| **SES** | Sends personalised emails | Must verify sender domain/address |
| **CloudWatch Logs** | Lambda execution logs | Auto-created by Lambda |

---

## Data Model

### DynamoDB Table: `tennis-court-users`

**Partition key:** `userId` (string, UUID)

| Attribute | Type | Description |
|---|---|---|
| `userId` | String | UUID, partition key |
| `email` | String | Recipient email address |
| `name` | String | Display name for email greeting |
| `courts` | List\<String\> | Activity slugs to watch. Empty = all courts |
| `days` | List\<String\> | Days to notify: `"monday"` … `"sunday"`. Empty = all days |
| `hourStart` | Number | Earliest slot start hour (0–23), e.g. `7` |
| `hourEnd` | Number | Latest slot start hour (0–23), e.g. `22` |
| `active` | Boolean | Set to `false` to pause without deleting |
| `createdAt` | String | ISO 8601 timestamp |

**Example item:**
```json
{
  "userId": "a1b2c3d4-...",
  "email": "alice@example.com",
  "name": "Alice",
  "courts": ["highbury-tennis", "tufnell-park-tennis"],
  "days": ["saturday", "sunday"],
  "hourStart": 8,
  "hourEnd": 14,
  "active": true,
  "createdAt": "2026-11-12T00:00:00.000Z"
}
```

**Adding a user (for now):** Manually via AWS Console or CLI:
```bash
aws dynamodb put-item \
  --table-name tennis-court-users \
  --item '{
    "userId": {"S": "a1b2c3d4-e5f6-..."},
    "email": {"S": "alice@example.com"},
    "name": {"S": "Alice"},
    "courts": {"L": [{"S": "highbury-tennis"}]},
    "days": {"L": [{"S": "saturday"}, {"S": "sunday"}]},
    "hourStart": {"N": "8"},
    "hourEnd": {"N": "14"},
    "active": {"B": "true"},
    "createdAt": {"S": "2026-11-12T00:00:00.000Z"}
  }'
```

---

## Source Code Structure

```
tennis_app/
├── src/
│   ├── index.ts          # Lambda handler + local entrypoint
│   ├── config.ts         # Environment config (AWS region, table name, etc.)
│   ├── betterClient.ts   # HTTP client for better-admin.org.uk API
│   ├── checker.ts        # Fetches + filters available slots
│   ├── userStore.ts      # DynamoDB read/write for user preferences
│   └── notifier.ts       # Sends personalised SES emails
├── types/
│   └── better-api.ts     # TypeScript types for Better API + User model
├── ARCHITECTURE.md       # This document
├── .env.example          # Environment variable reference
├── package.json
└── tsconfig.json
```

---

## Notification Logic

For each active user in DynamoDB:

1. Filter available slots to only the courts in their `courts` list (empty = all)
2. Filter to only the days of week in their `days` list (empty = all days)
3. Filter to slots whose start hour falls within `hourStart`–`hourEnd`
4. If any slots remain → send one email listing all matching slots with booking links
5. If no slots → no email sent (no spam)

---

## Email Design

- **From:** configured `SES_FROM_EMAIL` (must be verified in SES)
- **To:** user's `email` address
- **Subject:** `🎾 Tennis courts available — [Day Date]`
- **Body (plain text):**
  ```
  Hi Alice,

  Courts you're watching have availability right now:

  🎾 Highbury Fields Tennis
  📅 Sat 14 Nov
    • 09:00am–10:00am  (3 spaces)  £12.85
    • 10:00am–11:00am  (1 space)   £12.85
  🔗 https://bookings.better.org.uk/location/...

  Book quickly — these go fast.

  ---
  To unsubscribe or change your preferences, reply to this email.
  ```

---

## Better.org.uk API Reference

Base URL: `https://better-admin.org.uk/api`  
No authentication required. Required headers: `Accept: application/json`, `Origin: https://bookings.better.org.uk`

| Endpoint | Description |
|---|---|
| `GET /activities/venue/{venue}/activity-category/{activity}/dates` | Available booking dates (a guest sees 6: today to today + 5) |
| `GET /activities/venue/{venue}/activity/{activity}/v2/times?date=YYYY-MM-DD` | All time slots for a date |
| `GET /activities/venue/{venue}/categories/{activity}` | Individual court resources |

**Court slugs (Islington Tennis Centre):**

| Display Name | `venueSlug` | `activitySlug` |
|---|---|---|
| Highbury Fields Tennis | `islington-tennis-centre` | `highbury-tennis` |
| Islington Outdoor Tennis | `islington-tennis-centre` | `tennis-court-outdoor` |
| Tufnell Park Tennis | `islington-tennis-centre` | `tufnell-park-tennis` |

---

## Slot availability rules

- Slots with `action_to_show.status === "BOOK"` and `spaces > 0` are bookable
- CourtPing sends no login, so it sees the guest window: today to today + 5 (6 dates) during the day, and one more
  date (today + 6, 7 dates) from the 22:00 run (S19, `extraDayFrom`). Better's FAQ gives members 7 days and
  non-members 5, but whether members can book earlier at particular courts is unverified, and CourtPing can't see it
- A new date opens at about 10pm. The worker logs show new slots in the 22:00 run and none in the 21:45 run; the exact
  minute was not measured live. A date Better hasn't opened answers 422, which the client treats as zero slots
- The EventBridge schedule includes runs at 22:00 and 22:05 to catch the newest date
- A later save with changed choices sends one "alerts saved" email (S19): `SubscriptionSync` queues `kind: "saved"`,
  and the Notifier's `SendSavedEmail` sends the courts free now. It is recorded in NotificationHistory when it lists courts, as the welcome is (the no-courts form is not), and is never blocked by the daily cap

---

## Deployment

### Prerequisites

1. **AWS CLI configured** with credentials for your account
2. **Node.js 22+** installed
3. **AWS CDK CLI** installed: `npm install -g aws-cdk`
4. **SES email verified**: Go to AWS Console → SES → Verified identities → Create identity → Verify your sender email

### Deploy the stack

```bash
# 1. Install infrastructure dependencies
cd infrastructure
npm install

# 2. Bootstrap CDK (first time only)
cdk bootstrap

# 3. Deploy with your verified email address
cdk deploy --context sesFromEmail=your-verified@email.com

# Or set it permanently in cdk.json:
# "context": {
#   "sesFromEmail": "your-verified@email.com"
# }
```

### Add a test user

```bash
aws dynamodb put-item \
  --table-name tennis-court-users \
  --item '{
    "userId": {"S": "test-user-1"},
    "email": {"S": "your-email@example.com"},
    "name": {"S": "Test User"},
    "courts": {"L": [{"S": "highbury-tennis"}]},
    "days": {"L": []},
    "hourStart": {"N": "7"},
    "hourEnd": {"N": "22"},
    "active": {"B": true},
    "createdAt": {"S": "'$(date -u +"%Y-%m-%dT%H:%M:%S.000Z")'"}
  }'
```

### Test manually

```bash
# Invoke the Lambda function directly
aws lambda invoke \
  --function-name tennis-court-notifier \
  --payload '{}' \
  response.json

cat response.json
```

### Check logs

```bash
aws logs tail /aws/lambda/tennis-court-notifier --follow
```

### Tear down

```bash
cd infrastructure
cdk destroy
```

Note: DynamoDB table has `RETAIN` policy — manually delete it via Console if needed.

---

## Future work

- [ ] Self-service registration form (simple HTML form → Lambda → DynamoDB)
- [ ] Unsubscribe link in emails
- [ ] State diffing (DynamoDB) — only notify when a slot is *newly* available vs last check
- [ ] CloudWatch alarm on Lambda errors (not built: S08 built one alarm over the five failure queues instead)
- [ ] Support other venues / court types
