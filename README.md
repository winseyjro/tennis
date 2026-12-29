# Tennis Court Notifier

Event-driven tennis court availability notification system for Better.org.uk and ClubSpark courts.

## Overview

Monitors 137 tennis courts across London (3 Better.org.uk + 134 ClubSpark) and sends email notifications when courts matching user preferences become available.

**Key Features:**
- ✅ Real-time availability detection using diff-based worker
- ✅ Stream-based notifications (detects unavailable→available transitions)
- ✅ HTML email notifications with booking links
- ✅ User preference management (courts, days, times)
- ✅ Serverless architecture (Lambda + DynamoDB + SQS + EventBridge)
- ✅ Runs every 15 minutes (7am-11pm)

## Repository status

The repository is being rebuilt to a new design, one Kiro spec at a time
([SPEC_IMPLEMENTATION_PLAN.md](./docs/development/SPEC_IMPLEMENTATION_PLAN.md)).

- **Live system:** the CDK app and Lambda code that deploy the running `TennisNotifierStack` (eu-west-2, aws-vault
  profile `tennis`) live in `legacy/infrastructure/` and `legacy/lambda/`. They were moved there unchanged, keep their
  own `npm install`, and are not part of the npm workspaces. See [Legacy app](#legacy-app).
- **New design:** npm workspaces (`backend`, `infrastructure`, `packages/*`) with shared TypeScript, ESLint, Jest and
  dependency-cruiser settings. Since S02 the new CDK app deploys a walking skeleton to dev: `TennisDev-Stateful` holds
  the CourtAvailability table and `TennisDev-App` the notification engine (schedules, orchestrator, court-check queue
  and its DLQ, worker, stream handler). Since S04 `TennisDev-Stateful` also holds the UserPreferences,
  CourtSubscription and NotificationHistory tables, which no Lambda used until S07. Since S05 the engine polls three
  Better courts at Islington Tennis Centre: `highbury-tennis`, `tennis-court-outdoor` and `tufnell-park-tennis`
  (`backend/src/domain/courts/courts.ts`). The `Every15Minutes` schedule runs every 15 minutes from 07:00 to 21:45 and
  from 23:00 to 23:45, and the `ReleaseWindow` schedule at 22:00, 22:05, 22:15, 22:30 and 22:45 (London time). Each
  run makes 21 Better requests (3 courts × 7 dates). Since S07 `TennisDev-Stateful` also holds a Cognito user pool
  with self sign-up, and `TennisDev-App` an HTTP API where a signed-in user reads and saves their preferences and
  lists their notifications, plus a subscription sync that keeps the CourtSubscription table in step with saved
  preferences (see [Preferences API](#preferences-api-dev-user-run)). Since S06 dev sends notifications: the stream
  handler queues the users subscribed to each slot that opens, and a notifier Lambda emails each of them their
  matching open slots through SES and records the email in the NotificationHistory table. `TennisDev-Stateful` also
  holds the SES identity `mail.dev.courtping.net`, and `TennisDev-App` the user-notification queue and its DLQ, the
  notifier, an ops topic for bounces and complaints, and the SES configuration set (see
  [Notifications](#notifications-dev-user-run)). Since S09 dev hosts the web site at `https://dev.courtping.net`, a
  placeholder page until S10 adds the app: `TennisDev-App` holds a private S3 bucket behind a CloudFront distribution
  and the CloudFront Free plan subscription, and `TennisDev-Edge` (us-east-1) the site's certificate and web ACL (see
  [Bootstrap and deploy](#bootstrap-and-deploy-user-run)). The other features move across in later specs. See
  [Workspaces](#workspaces).

The target design is the [component diagram](./docs/architecture/component-architecture.drawio) together with
[docs/architecture/](./docs/architecture/). The root `SPEC.md` and `ARCHITECTURE.md` are out of date and describe the
legacy system.

## Architecture (live system)

```
EventBridge (every 15 min)
    ↓
Orchestrator Lambda → SQS (court-check-queue)
    ↓
Worker Lambda (fetches availability, stores in DynamoDB)
    ↓
DynamoDB Streams
    ↓
Stream Handler Lambda (detects false→true transitions)
    ↓
SQS (user-notification-queue)
    ↓
Notifier Lambda → SES (sends emails)
```

## Project Structure

```
tennis_app/
├── package.json             # npm workspaces and root scripts
├── package-lock.json        # the one lockfile for all workspaces
├── tsconfig.base.json       # strict TypeScript settings every workspace extends
├── eslint.config.mjs
├── jest.config.mjs          # Jest projects: unit, integration
├── .dependency-cruiser.cjs  # backend layer rules
├── scripts/
│   ├── verify.ts            # npm run verify
│   ├── synth.ts             # npm run synth
│   └── trigger-dev.ts       # npm run trigger:dev (user-run, dev only)
├── backend/                 # hexagonal layout
│   ├── src/{domain,application,adapters,entrypoints,composition,config}/
│   │                        # adapters: DynamoDB, streams, Better, SQS (court-check and user-notification
│   │                        #   queues), SES (SesEmailSender, PacedEmailSender), clock
│   │                        # entrypoints/engine: orchestrator, worker, stream-handler, subscription-sync,
│   │                        #   notifier
│   │                        # entrypoints/api: get-preferences, put-preferences, list-notifications,
│   │                        #   their three create*Handler factories, mappers.ts
│   │                        # entrypoints/shared: auth, httpErrors, observability
│   │                        # composition: builders for checkCourtAvailability, queueCourtChecks,
│   │                        #   getPreferences, savePreferences, listNotifications, syncSubscriptions,
│   │                        #   findSubscribers, notifyUser
│   └── test/{unit,integration,contract,fakes,fixtures}/
├── packages/
│   └── api-contracts/       # Zod schemas and types shared by the API and the SPA: routes, preferences,
│                            #   notifications, errors
├── infrastructure/          # new CDK app
│   ├── bin/app.ts           # reads lib/config.ts, calls buildApp
│   └── lib/
│       ├── app.ts           # buildApp: stacks, tags, aspects, cdk-nag
│       ├── config.ts        # stages: prod and dev, account 711801599713, eu-west-2; sender address, SES
│       │                    #   identity, ops address, sandbox recipients
│       ├── stacks/          # StatefulStack, AppStack, AccountStack
│       ├── constructs/
│       │   ├── TennisFunction.ts      # shared Lambda defaults
│       │   ├── DataTables.ts          # CourtAvailability, UserPreferences, CourtSubscription, NotificationHistory (StatefulStack)
│       │   ├── UserAuth.ts            # Cognito user pool and SPA client (StatefulStack)
│       │   ├── SendingDomain.ts       # SES domain identity with DKIM, MAIL FROM and DMARC records in Route 53 (StatefulStack)
│       │   ├── PreferencesApi.ts      # HTTP API, JWT authorizer, the three API functions (AppStack)
│       │   ├── Monitoring.ts          # ops topic and its email subscription (AppStack)
│       │   ├── EmailSending.ts        # SES configuration set, bounces and complaints to the ops topic, the send grant (AppStack)
│       │   └── NotificationEngine.ts  # schedule, orchestrator, queues, worker, stream handler, subscription sync,
│       │                              #   user-notification queue, notifier (AppStack)
│       └── aspects/RequireRetention.ts   # fails synth on unretained logs or prod tables
├── legacy/
│   ├── infrastructure/      # live CDK app (TennisNotifierStack)
│   │   ├── lib/tennis-notifier-stack.ts
│   │   ├── bin/app.ts
│   │   └── config.ts
│   └── lambda/              # live Lambda code
│       ├── src/
│       │   ├── orchestrator.ts   # Sends court IDs to queue
│       │   ├── worker.ts         # Fetches availability, stores state
│       │   ├── stream-handler.ts # Detects availability changes
│       │   └── notifier.ts       # Sends email notifications
│       ├── types/
│       │   ├── better-api.ts     # Better.org.uk API types
│       │   ├── clubspark-api.ts  # ClubSpark API types
│       │   └── court-ids.ts      # Court configuration
│       └── tests/                # Jest tests
└── docs/                    # Documentation
```

## Prerequisites

- Node.js 22 or later
- Docker (the `integration` step of `npm run verify` fails without it)
- AWS CLI and AWS Vault, with the `tennis` profile (needed only for deploys and AWS commands)
- SES verified sender email address (legacy app)

## Workspaces

### Setup

```bash
npm install    # at the repository root; installs every workspace from the root lockfile
```

### Root scripts

| Script | What it does |
|---|---|
| `npm run build` | Type-checks `backend`, `packages/api-contracts`, `scripts` and `infrastructure` with `tsc --noEmit` (nothing is compiled ahead of time) |
| `npm test` | Unit tests, then the `infrastructure` tests |
| `npm run test:unit` | Jest `unit` project (`backend/test/{unit,contract}`, `packages/*/test`, `scripts/test`) |
| `npm run test:integration` | Jest `integration` project (`backend/test/integration`). Starts DynamoDB Local (`amazon/dynamodb-local`) in Docker, so Docker must be running |
| `npm run lint` | `eslint .` |
| `npm run synth` | `cdk synth --strict` in `infrastructure/` with AWS credentials removed. Extra arguments are passed on, e.g. `npm run synth -- TennisDev-App` |
| `npm run verify` | Every check below; the definition of done |
| `npm run trigger:dev` | User-run as `aws-vault exec tennis -- npm run trigger:dev`. Runs the dev pipeline once (`TennisDev-App`, eu-west-2 only) and prints a summary; exits 0 (worked), 1 (run failed) or 2 (couldn't run or check). Needs credentials, so it isn't part of `verify`. See [Run the dev pipeline on demand](#run-the-dev-pipeline-on-demand-user-run) |

### `npm run verify`

Runs eight steps in order: `typecheck`, `lint`, `layer-rules` (dependency-cruiser on `backend/src`), `unit`,
`integration`, `infrastructure-tests`, `synth` and `audit` (`npm audit --audit-level=high`). Every step runs even
after an earlier one fails. It ends with a summary that names each failed step and its reason, and exits 1 if any step
failed.

- `integration` checks `docker info` first and fails with "Docker is not available" if Docker isn't running.
- `synth` runs without AWS credentials, so synthesis never depends on who runs it. Stack accounts and regions come
  from `infrastructure/lib/config.ts`.

### Bootstrap and deploy (user-run)

These commands use the `tennis` profile, so the project owner runs them. Run `npm run verify` first and only continue
if it passes. Run the `cdk` commands from `infrastructure/` (not from `infrastructure/cdk.out/`), so they use the
pinned CDK CLI and the app's `cdk.json`.

```bash
cd infrastructure

# Upgrade the CDK bootstrap in eu-west-2 (already done once in S01)
aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/eu-west-2 --termination-protection

# Bootstrap us-east-1 for the Edge stacks (already done once in S09)
aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/us-east-1 --termination-protection

# Deploy the dev stacks
aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App
```

Don't add `--bootstrap-customer-key` to either bootstrap command: it creates a KMS key at about $1 a month.
`TennisDev-Edge` is in us-east-1 because CloudFront needs the site's ACM certificate and web ACL there; every other
stack is in eu-west-2. The dev site is `https://dev.courtping.net`. The prod stacks (`TennisProd-Stateful`,
`TennisProd-Edge`, `TennisProd-App`) and `TennisAccount` are not deployed yet.

#### Check the CloudFront Free plan

`TennisDev-App` subscribes its distribution and web ACL to the CloudFront Free plan in the same deploy. Until the
plan is active, the web ACL is billed at pay-as-you-go rates. After a deploy, check it:

```bash
aws-vault exec tennis -- aws pricing-plan-manager get-subscription --arn '<subscription ARN>' --region us-east-1 \
  --query 'subscription.[planFamily,planTier,status,resourceArns]'
```

Expect `CloudFront`, `FREE`, `ACTIVE` and exactly the distribution's and the web ACL's ARNs. On `SYNC_IN_PROGRESS`,
wait 5 minutes and run it again; if it still isn't `ACTIVE` 10 minutes after the deploy, find out why before leaving
the stacks deployed. The subscription ARN is the physical ID of `WebHostingFreePlanBD73FED5` in
`aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-App --region eu-west-2`.

#### Tear down the dev App stack

The web bucket has no `autoDeleteObjects` (S09 D10), so `cdk destroy` can't delete it while it holds files. Empty it
first, then destroy the stack from `infrastructure/`:

```bash
aws-vault exec tennis -- aws s3 rm 's3://<bucket>' --recursive --region eu-west-2
aws-vault exec tennis -- npx cdk destroy TennisDev-App
```

`<bucket>` is the physical ID of `WebHostingBucket99388AAB` in `TennisDev-App`. The destroy cancels the Free plan
first, then deletes the distribution. The next deploy writes the site's files again from git. Destroy `TennisDev-App`
before `TennisDev-Edge`, because ACM and WAF refuse to delete a certificate or web ACL that a distribution still uses.

### Run the dev pipeline on demand (user-run)

With the dev stacks deployed, run this from the repository root (not from `infrastructure/`):

```bash
aws-vault exec tennis -- npm run trigger:dev                 # waits 30 s for the workers
aws-vault exec tennis -- npm run trigger:dev -- --wait 90    # --wait takes an integer from 0 to 600
```

Use `--wait 90` whenever the run may send an email. The stream handler collects records for up to 30 s before it
runs, and the notifier runs after it, so with the default 30 s the notifier's lines usually aren't written yet.

The script (`scripts/trigger-dev.ts`) only reaches `TennisDev-App` in eu-west-2 in account 711801599713. It checks
the account with `sts get-caller-identity`, invokes the orchestrator once with a Scheduler-shaped
`{"scheduledTime": …}` payload, waits, then prints the orchestrator's `court checks queued` line, each worker line,
the stream handler's and the notifier's counts, and the depth of four failure queues: `CourtCheckDlq`,
`ScheduleDlq`, `StreamHandlerFailures` and `UserNotificationDlq` (it doesn't read the subscription sync's
`SyncFailures`). `--wait` is the only option; any other argument is a usage error and no AWS command runs. It uses
the credentials of its environment and never calls `aws-vault` itself.

The worker lines are:

- `court checked` with the court ID, `slotsFetched`, `slotsWritten` and `slotsClosed` (open slots that vanished from
  Better and were marked closed).
- `court check skipped` with the SQS message ID and `messageAge` in seconds. The worker skips a court-check message
  more than 15 minutes old instead of checking the court. A skip doesn't fail the run.
- `court check failed` with the SQS message ID and the error.

Then come five counts of log lines, for example `Stream        slot opened          1 line`. They are, in order:
`slot opened` (one line per slot that opened) and `subscribers queued` (one line per stream batch that opened a slot)
from the stream handler, then `user notified` (one per email sent), `notification skipped` (the notifier decided not
to send, for example because the user's last email listed the same slots) and `notification failed` from the
notifier. A skip doesn't fail the run. The summary ends with `Result: OK (exit 0)` or
`Result: FAILED (exit 1)`.

| Exit code | Meaning |
|---|---|
| 0 | The run worked |
| 1 | The run failed: the invoke failed, a worker logged `court check failed`, the notifier logged `notification failed`, or one of the four failure queues isn't empty |
| 2 | The script couldn't run or check: bad arguments, wrong account or no credentials, no `aws` CLI, a missing stack resource, or a failed log or queue read |

A warning means the number of worker lines (skipped lines included) differs from `courtsQueued`, which is 3: fewer
means the workers hadn't finished (try a longer `--wait`), more means a scheduled run fell inside the window. Avoid
the minute around a scheduled run (each quarter-hour, and 22:05). Each run makes 21 Better requests (3 courts × 7
dates), so run it when needed rather than in a loop. It needs credentials, so it isn't a `verify` step.

### Preferences API (dev, user-run)

`TennisDev-App` serves an HTTP API with three routes. Every request needs an ID token from the `TennisDev-Stateful`
user pool in the `Authorization` header, sent as the raw token with no `Bearer` prefix. API Gateway answers a missing,
expired or foreign token with 401 before any Lambda runs, and the handlers answer an access token with 401
`{"message":"an ID token is required"}`. The caller is always the token's `sub`; no request names a user ID.

| Route | What it does | Responses |
|---|---|---|
| `GET /me/preferences` | Reads your saved preferences, paused ones included | 200 with the preferences; 404 if you have never saved any |
| `PUT /me/preferences` | Replaces your preferences with the body's `courts`, `dayTimeWindows` and `active`. The email and name come from the token, not the body | 200 with the saved preferences; 400 with a `details` list if the body is invalid; 403 if the email isn't verified |
| `GET /me/notifications[?cursor=…]` | Lists the emails sent to you, newest first, 20 a page. For the next page, pass the previous page's `nextCursor` as `cursor` | 200 with `items` and `nextCursor` (null on the last page); 400 if the cursor isn't one this API gave you |

In a PUT body, `courts` holds up to 10 IDs from `backend/src/domain/courts/courts.ts`. Each window has a `day` from 0
(Sunday) to 6 (Saturday) and covers slots starting from `hourStart` up to, but not including, `hourEnd`. Each court
and each hour of each window makes one subscription row, and a body may make 50 at most. Within about a minute of a
save, the subscription sync makes the CourtSubscription table match it; `"active": false` removes the rows but keeps
the preferences. The stage allows 2 requests a second with a burst of 10 and answers 429 above that.

#### Get a dev ID token

Run these in one shell (zsh or bash). Look the IDs up each time instead of copying them from elsewhere, because they
change if a stack is recreated:

```bash
POOL=$(aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-Stateful --region eu-west-2 \
  --query "Stacks[0].Outputs[?starts_with(OutputKey, 'PublishOutputRefUserAuthUserPool')].OutputValue" --output text)
CLIENT=$(aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-Stateful --region eu-west-2 \
  --query "Stacks[0].Outputs[?starts_with(OutputKey, 'PublishOutputRefUserAuthSpaClient')].OutputValue" --output text)
API_ID=$(aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-App \
  --region eu-west-2 --logical-resource-id PreferencesApi76527AEA \
  --query 'StackResources[0].PhysicalResourceId' --output text)
API="https://$API_ID.execute-api.eu-west-2.amazonaws.com"
EMAIL='<you@example.com>'    # replace with an address whose mail you can read
```

Sign up a user, then confirm it with the code Cognito emails to that address:

```bash
read -rs PW    # type this line as written and press Enter, then type the password and press Enter
aws-vault exec tennis -- aws cognito-idp sign-up --client-id "$CLIENT" --username "$EMAIL" --password "$PW" \
  --user-attributes Name=email,Value="$EMAIL" Name=name,Value='Dev Test' --region eu-west-2
aws-vault exec tennis -- aws cognito-idp confirm-sign-up --client-id "$CLIENT" --username "$EMAIL" \
  --confirmation-code '<code from the email>' --region eu-west-2
```

To confirm without the emailed code, run these two instead of `confirm-sign-up`. The second is needed because
`PUT /me/preferences` answers 403 until `email_verified` is true, and an admin confirmation doesn't set it:

```bash
aws-vault exec tennis -- aws cognito-idp admin-confirm-sign-up --user-pool-id "$POOL" --username "$EMAIL" \
  --region eu-west-2
aws-vault exec tennis -- aws cognito-idp admin-update-user-attributes --user-pool-id "$POOL" --username "$EMAIL" \
  --user-attributes Name=email_verified,Value=true --region eu-west-2
```

`PW` is the name of the shell variable that holds the password, so type `read -rs PW` exactly as written; don't put
the password in place of `PW`. `read -rs` shows nothing while you type the password and keeps it out of the shell
history. Always pass it as `"$PW"`, in double quotes: a password written into a command lands in the history, and
zsh reads characters such as `*`, `?` and `[` in it as a glob pattern. The password needs at least 12 characters,
with an upper-case letter, a lower-case letter, a number and a symbol. Leave out commas and quotes, because
`--auth-parameters` below uses the AWS CLI's shorthand syntax, which splits on commas and reads quotes. `name` is
optional.

Get the tokens:

```bash
read -r ID_TOKEN ACCESS_TOKEN <<< "$(aws-vault exec tennis -- aws cognito-idp admin-initiate-auth \
  --user-pool-id "$POOL" --client-id "$CLIENT" --auth-flow ADMIN_USER_PASSWORD_AUTH \
  --auth-parameters "USERNAME=$EMAIL,PASSWORD=$PW" --region eu-west-2 \
  --query 'AuthenticationResult.[IdToken,AccessToken]' --output text)"
echo "${#ID_TOKEN} ${#ACCESS_TOKEN}"    # prints only the lengths, about 1,100 each
```

- Tokens last 60 minutes. When calls that worked start getting 401, run the `admin-initiate-auth` line again for new
  tokens.
- `ADMIN_USER_PASSWORD_AUTH` is enabled only on the dev client. It needs IAM credentials, hence `aws-vault`. The prod
  client allows only SRP, which the AWS CLI can't do, so these steps don't work against prod.
- Never print, paste or commit a token or the password.
- If you forget the password, set a new one. `--permanent` keeps the user `CONFIRMED`; without it the user must
  change the password before `admin-initiate-auth` returns tokens.

  ```bash
  read -rs PW
  aws-vault exec tennis -- aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$EMAIL" \
    --password "$PW" --permanent --region eu-west-2
  ```

#### Call the API with curl

`-w '\n%{http_code}\n'` prints the status code after the body.

```bash
# Your preferences (404 until the first save)
curl -sS -w '\n%{http_code}\n' -H "Authorization: $ID_TOKEN" "$API/me/preferences"

# Save two courts on Saturday and Sunday, for slots starting 10:00 to 13:00
curl -sS -w '\n%{http_code}\n' -X PUT -H "Authorization: $ID_TOKEN" -H 'content-type: application/json' \
  --data '{"courts":["highbury-tennis","tufnell-park-tennis"],"dayTimeWindows":[{"day":6,"hourStart":10,"hourEnd":14},{"day":0,"hourStart":10,"hourEnd":14}],"active":true}' \
  "$API/me/preferences"

# Notification history: the first page, then the next one
curl -sS -w '\n%{http_code}\n' -H "Authorization: $ID_TOKEN" "$API/me/notifications"
curl -sS -w '\n%{http_code}\n' -H "Authorization: $ID_TOKEN" "$API/me/notifications?cursor=<nextCursor>"
```

The PUT answers with the saved preferences: the email and name from the token, the courts in the order given and the
windows sorted by day (Sunday first). That body makes 16 subscription rows (2 courts × 2 days × 4 hours).
`ACCESS_TOKEN` is there only to check that the API refuses it: the first GET with `$ACCESS_TOKEN` in place of
`$ID_TOKEN` gets 401.

To clean up, first PUT the same body with `"active": false`, so the sync removes the user's subscription rows. Then
delete the user and clear the shell variables:

```bash
aws-vault exec tennis -- aws cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$EMAIL" --region eu-west-2
unset PW ID_TOKEN ACCESS_TOKEN
```

Deleting the user doesn't delete its UserPreferences row, which holds the email address. Delete that row with
`dynamodb delete-item`, keyed on the user's `sub`.

### Notifications (dev, user-run)

The notification path in dev:

1. The worker saves a slot that is new or was stored closed and is open at Better. The table's stream carries the
   change; closings are filtered out, so they never reach the stream handler.
2. The stream handler collects records for up to 30 s, logs `slot opened` for each opened slot, looks up the
   CourtSubscription rows for each slot's court, day and start hour, and sends one message per subscribed user to
   `UserNotificationQueue`. It logs `subscribers queued` with `slotsOpened`, `keysQueried` and `usersQueued`.
3. The notifier reads the user's preferences and every open slot that matches them in the next 7 days. It skips the
   user (`notification skipped`) if they have no preferences, are paused, have no matching slot, or their last email
   listed exactly the same slots (`already-notified`). Otherwise it sends one email through SES (each notifier instance
   starts its sends at least a second apart) and records it in NotificationHistory (`user notified` with the `sesMessageId`).
4. A message that fails is received again after 180 s and moves to `UserNotificationDlq` after 5 receives
   (`notification failed` each time). Bounces and complaints go to the ops topic, which emails dev's `opsEmail`.

Dev's emails come from `alerts@mail.dev.courtping.net` and may land in the spam folder. The SES account is in the
sandbox, so it delivers only to verified addresses, and the notifier's IAM grant names each address in dev's
`sandboxRecipients` (`infrastructure/lib/config.ts`). A test user must use one of those addresses. To add one,
verify it in SES, add it to `sandboxRecipients`, run `npm run verify` and redeploy `TennisDev-App` (S06 D41); until
then every send to it fails with `AccessDeniedException` and ends in `UserNotificationDlq`. Right after that deploy
the first send can still be refused while IAM catches up; SQS retries it 180 s later.

#### See a dev email and its history item

This uses a controlled reopening: you mark one stored open slot closed, and the next run writes it back open, which
sends a real email without waiting for Better to free a slot. Run it in the same shell as
[Get a dev ID token](#get-a-dev-id-token), with `EMAIL` set to an address in `sandboxRecipients` and a confirmed user
whose `email_verified` is true. Avoid the minutes around a scheduled run, as for the trigger.

Look up the two tables and the user's `sub`:

```bash
SLOTS=$(aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-Stateful \
  --region eu-west-2 --logical-resource-id DataTablesCourtAvailabilityDAB38167 \
  --query 'StackResources[0].PhysicalResourceId' --output text)
HISTORY=$(aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-Stateful \
  --region eu-west-2 --logical-resource-id DataTablesNotificationHistory5A18C1D8 \
  --query 'StackResources[0].PhysicalResourceId' --output text)
SUB=$(aws-vault exec tennis -- aws cognito-idp admin-get-user --user-pool-id "$POOL" --username "$EMAIL" \
  --region eu-west-2 --query "UserAttributes[?Name=='sub'].Value" --output text)
```

Find an open slot in the next 7 days. The commands below use `tennis-court-outdoor` on 2027-01-02 (a Saturday) at
14:00 as the example; replace the court, date and time with real values from the query, typed as plain text:

```bash
aws-vault exec tennis -- aws dynamodb query --table-name "$SLOTS" --key-condition-expression 'courtDate = :k' \
  --filter-expression 'available = :t' \
  --expression-attribute-values '{":k":{"S":"tennis-court-outdoor#2027-01-02"},":t":{"BOOL":true}}' \
  --query 'Items[].startTime.S' --output text --region eu-west-2
```

Save preferences that cover the slot: the court, the date's weekday (0 = Sunday) and a window holding its start hour.
Then wait about a minute for the subscription sync to write the rows:

```bash
curl -sS -w '\n%{http_code}\n' -X PUT -H "Authorization: $ID_TOKEN" -H 'content-type: application/json' \
  --data '{"courts":["tennis-court-outdoor"],"dayTimeWindows":[{"day":6,"hourStart":14,"hourEnd":15}],"active":true}' \
  "$API/me/preferences"
```

Mark the slot closed, run the pipeline, then read the notifier's lines from the last 10 minutes:

```bash
aws-vault exec tennis -- aws dynamodb update-item --table-name "$SLOTS" \
  --key '{"courtDate":{"S":"tennis-court-outdoor#2027-01-02"},"startTime":{"S":"14:00"}}' \
  --update-expression 'SET available = :f' --condition-expression 'attribute_exists(startTime)' \
  --expression-attribute-values '{":f":{"BOOL":false}}' --region eu-west-2
aws-vault exec tennis -- npm run trigger:dev -- --wait 90

NOTIFIER_LOGS=$(aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-App \
  --region eu-west-2 --logical-resource-id NotificationEngineNotifierLogsFEC42BA7 \
  --query 'StackResources[0].PhysicalResourceId' --output text)
aws-vault exec tennis -- aws logs filter-log-events --log-group-name "$NOTIFIER_LOGS" --region eu-west-2 \
  --start-time $(( ($(date +%s) - 600) * 1000 )) \
  --filter-pattern '{ $.message = "user notified" || $.message = "notification skipped" || $.message = "notification failed" }' \
  --query 'events[].message' --output text
```

Closing a slot by hand sends nothing, because closings never reach the stream handler. The trigger should show the
worker's `slotsWritten` at 1 or more for the court, at least 1 `slot opened` and `subscribers queued` line, and 1
`user notified` line. The email lists every open slot that matches your preferences. If the slot was booked at
Better in the meantime, the worker leaves it closed and nothing is sent; pick another slot and repeat.

Keep the key values free of placeholder brackets. `update-item` creates a missing item, so a `startTime` such as
`<14:00>` would add a row the worker can't read, and that court's checks would fail until the row is deleted. The
`--condition-expression` above makes such a typo fail with `ConditionalCheckFailedException` instead.

The email's NotificationHistory item:

```bash
aws-vault exec tennis -- aws dynamodb query --table-name "$HISTORY" --key-condition-expression 'userId = :u' \
  --expression-attribute-values "{\":u\":{\"S\":\"$SUB\"}}" --region eu-west-2
```

Expect one item with `deliveryStatus` `sent`, the `sesMessageId` from the `user notified` line, `slotIds`,
`slotCount`, `sentAt` and a `ttl` 90 days later. `GET /me/notifications` (see
[Call the API with curl](#call-the-api-with-curl)) returns the same email.

Repeat the `update-item` and the trigger on the same slot to see the repeat skipped: the notifier logs
`notification skipped` with `reason` `already-notified`, no second email arrives and NotificationHistory still holds
one item. To clean up, follow the Preferences API clean-up above. NotificationHistory items expire after 90 days;
delete them earlier with `dynamodb delete-item`, keyed on `userId` and `sentAt`.

## Legacy app

The live system. Its commands run inside `legacy/lambda/` and `legacy/infrastructure/`, each with its own
`node_modules` and lockfile (CDK 2.172).

### Setup

1. **Install dependencies:**
   ```bash
   # Lambda dependencies
   cd legacy/lambda
   npm install
   
   # Infrastructure dependencies
   cd ../infrastructure
   npm install
   ```

2. **Configure:**
   ```bash
   # Copy example config (at the repository root)
   cp .env.example .env
   
   # Edit legacy/infrastructure/config.ts
   # Set your SES verified email address
   ```

3. **Build:**
   ```bash
   cd legacy/lambda
   npm run build
   
   cd ../infrastructure
   npm run build
   ```

### Deployment

```bash
cd legacy/infrastructure

# Deploy to AWS with the app's own CDK CLI
aws-vault exec tennis -- npx cdk deploy
```

## User Management

### Add a user:
```bash
aws-vault exec tennis -- aws dynamodb put-item \
  --table-name tennis-court-users \
  --item '{
    "userId": {"S": "user-1"},
    "name": {"S": "Your Name"},
    "email": {"S": "your@email.com"},
    "active": {"BOOL": true},
    "courts": {"L": [
      {"S": "highbury-tennis"},
      {"S": "tennis-court-outdoor"}
    ]},
    "dayTimeWindows": {"L": [
      {"M": {"day": {"N": "6"}, "hourStart": {"N": "10"}, "hourEnd": {"N": "18"}}}
    ]},
    "createdAt": {"S": "2026-11-16T00:00:00Z"}
  }'
```

### Time window format:
- `day`: 0=Sunday, 1=Monday, ..., 6=Saturday
- `hourStart`: Starting hour (0-23) - inclusive
- `hourEnd`: Ending hour (0-23) - **exclusive**
  - Example: `hourEnd: 18` means slots up to 17:00, not 18:00

## Testing

### Run tests:
```bash
# New workspaces
npm test

# Legacy app
cd legacy/lambda
npm test
```

Some legacy tests already failed before the move to `legacy/` (two `userStore` tests, two ClubSpark tests that call the
live API, and four `legacy/infrastructure` stack tests). The baseline is recorded in
[the S01 tasks](./.kiro/specs/01-foundation/tasks.md).

### Manual test notification:
```bash
# Trigger orchestrator manually
aws-vault exec tennis -- aws lambda invoke \
  --function-name tennis-orchestrator \
  --payload '{}' \
  --cli-binary-format raw-in-base64-out \
  response.json

# Check logs
aws-vault exec tennis -- aws logs tail /aws/lambda/tennis-notifier --since 2m
```

### Test false→true detection:
```bash
# Mark a slot unavailable
aws-vault exec tennis -- aws dynamodb update-item \
  --table-name tennis-court-availability-state \
  --key '{"courtDate": {"S": "tennis-court-outdoor#2026-11-15"}, "startTime": {"S": "13:00"}}' \
  --update-expression "SET available = :false" \
  --expression-attribute-values '{":false": {"BOOL": false}}'

# Trigger orchestrator (will mark it available again)
aws-vault exec tennis -- aws lambda invoke \
  --function-name tennis-orchestrator \
  --payload '{}' \
  --cli-binary-format raw-in-base64-out \
  response.json

# Wait 25 seconds, then check logs
sleep 25
aws-vault exec tennis -- aws logs tail /aws/lambda/tennis-stream-handler --since 2m
```

## Monitoring

### Check queue depths:
```bash
aws-vault exec tennis -- aws sqs get-queue-attributes \
  --queue-url $(aws-vault exec tennis -- aws sqs get-queue-url --queue-name tennis-court-check-queue --query 'QueueUrl' --output text) \
  --attribute-names ApproximateNumberOfMessages
```

### Check Lambda errors:
```bash
aws-vault exec tennis -- aws logs tail /aws/lambda/tennis-worker --since 10m --filter-pattern "ERROR"
```

### Check notification history:
```bash
aws-vault exec tennis -- aws dynamodb scan \
  --table-name tennis-court-users \
  --projection-expression "userId, email, lastNotifiedAt, lastNotifiedSlots"
```

## Costs

**Current usage (1 user, 137 courts, every 15 min):**
- Lambda: ~$0.50/month (free tier)
- DynamoDB: ~$0.25/month (free tier)
- SQS: Free tier
- SES: $0.10 per 1000 emails (~$0.20/month)
- EventBridge: Free tier

**Total: < $1/month**

The new dev stacks (S02) add about $0–$0.30 a month. Lambda, Scheduler, DynamoDB, CloudWatch Logs and X-Ray stay
inside the free tier; the uncertain part is SQS, because the event source mapping long-polls the court-check queue
even when idle and shares the account's 1 million free requests with the legacy queues. Dev also adds 21 Better
requests per run (3 courts × 7 dates), 69 runs a day since S05.

S07's auth and API add about $0.01 a month in normal use. Cognito Essentials is free under 10,000 monthly active
users. It breaks the £5 budget under abuse, though: sign-up is open, so anyone can get a token, and sustained use at
the stage throttle (2 requests a second, burst 10) costs about $21 a month in API and X-Ray charges. A script that
alternates its saves between two preference sets also makes the sync rewrite up to about 100 subscription rows a save
(`MAX_SUBSCRIPTION_ROWS` caps a body at 50), bounded only by the PUT throttle. The user accepted this risk for now,
with S08's budget alert as the backstop.

S06's notification path adds about $0.10–$0.75 a month at 10 dev users. SES costs $0.10 per 1,000 emails (about
900 a month; the sandbox caps dev at 200 a day). The notifier's event source mapping long-polls
`UserNotificationQueue` even when idle, about 260,000 to 650,000 requests a month, which with the other queues may
use up the account's 1 million free SQS requests. Lambda, DynamoDB, SNS, CloudWatch Logs and X-Ray stay inside the
free tiers. The `courtping.net` hosted zone ($0.50 a month) and the domain's yearly registration started when the
domain was registered, not with S06.

**£5 flag (S06): open sign-up exceeds £5.** A scripted user can subscribe to 50 court-hours and be queued on almost
every opening. In the sandbox, sends to unverified addresses fail and are retried 5 times into the DLQ; at the
notifier's limit (`maxConcurrency` 2, sends a second apart) that is about $45–$65 a month in DynamoDB, Lambda, X-Ray
and SQS charges. After SES production access (S11), sends succeed and the SES quota is the bound: about $150 a month
in SES alone. Both apply only under attack or abuse. The user accepted this for S06 as is, with S08's budget alert
as the backstop and two controls for S11 to add before production access: a per-user daily email cap, and recording
a permanent SES rejection as a failed notification instead of retrying it. See
[INFRASTRUCTURE.md §11](./docs/architecture/INFRASTRUCTURE.md#11-cost-summary).

## Known Issues & Solutions

### Issue: Slots never go unavailable
**Cause:** Better.org.uk API only returns available slots, not unavailable ones.

**Solution:** Diff-based detection in worker Lambda: slots stored in the state table but missing from the latest API response are marked `available: false` (`legacy/lambda/src/worker.ts`).

### Issue: Time window includes 6pm-7pm slot when set to 10am-6pm
**Cause:** Off-by-one error in time comparison (`<=` instead of `<`)

**Solution:** Fixed in `userStore.ts` - `hourEnd` is now exclusive.

## Documentation

- [docs/architecture/component-architecture.drawio](./docs/architecture/component-architecture.drawio) - Component diagram of the target design
- [docs/architecture/DATA_MODEL.md](./docs/architecture/DATA_MODEL.md) - DynamoDB tables, access patterns and query plans
- [docs/architecture/SOFTWARE_ARCHITECTURE.md](./docs/architecture/SOFTWARE_ARCHITECTURE.md) - Code layers, repositories, folder structure, testing, build order
- [docs/architecture/INFRASTRUCTURE.md](./docs/architecture/INFRASTRUCTURE.md) - CDK stacks and constructs, settings for each component, IAM, cdk-nag, deployment, cost
- [docs/development/AGENTIC_WORKFLOW.md](./docs/development/AGENTIC_WORKFLOW.md) - How the project is built with Kiro agents: lifecycle, approval gates, verification, steering, hooks, agents, skills, permissions
- [docs/development/SPEC_IMPLEMENTATION_PLAN.md](./docs/development/SPEC_IMPLEMENTATION_PLAN.md) - The Kiro specs (S00–S11) that implement the architecture
- [docs/reference/](./docs/reference/) - Research notes: Better ToS, ClubSpark API, court configuration, WhatsApp options, booking automation (out of scope)
- [ARCHITECTURE.md](./ARCHITECTURE.md) - The legacy system's architecture (out of date; the target design is in `docs/architecture/`)

## Contributing

When adding new courts to the legacy app:
1. Add court ID to `legacy/lambda/types/court-ids.ts`
2. Add configuration to `legacy/lambda/src/config.ts`
3. Run tests: `npm test` in `legacy/lambda/`
4. Deploy: `aws-vault exec tennis -- npx cdk deploy` in `legacy/infrastructure/`

For work on the new workspaces, run `npm run verify` before every commit.

## License

Private project - not open source.

## Author

James Winsey
