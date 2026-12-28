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
  preferences (see [Preferences API](#preferences-api-dev-user-run)). It sends no notifications yet; the other
  features move across in later specs. See [Workspaces](#workspaces).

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
│   │                        # adapters: DynamoDB, streams, Better, SQS, clock
│   │                        # entrypoints/engine: orchestrator, worker, stream-handler, subscription-sync
│   │                        # entrypoints/api: get-preferences, put-preferences, list-notifications,
│   │                        #   their three create*Handler factories, mappers.ts
│   │                        # entrypoints/shared: auth, httpErrors, observability
│   │                        # composition: builders for checkCourtAvailability, queueCourtChecks,
│   │                        #   getPreferences, savePreferences, listNotifications, syncSubscriptions
│   └── test/{unit,integration,contract,fakes,fixtures}/
├── packages/
│   └── api-contracts/       # Zod schemas and types shared by the API and the SPA: routes, preferences,
│                            #   notifications, errors
├── infrastructure/          # new CDK app
│   ├── bin/app.ts           # reads lib/config.ts, calls buildApp
│   └── lib/
│       ├── app.ts           # buildApp: stacks, tags, aspects, cdk-nag
│       ├── config.ts        # stages: prod and dev, account 711801599713, eu-west-2
│       ├── stacks/          # StatefulStack, AppStack, AccountStack
│       ├── constructs/
│       │   ├── TennisFunction.ts      # shared Lambda defaults
│       │   ├── DataTables.ts          # CourtAvailability, UserPreferences, CourtSubscription, NotificationHistory (StatefulStack)
│       │   ├── UserAuth.ts            # Cognito user pool and SPA client (StatefulStack)
│       │   ├── PreferencesApi.ts      # HTTP API, JWT authorizer, the three API functions (AppStack)
│       │   └── NotificationEngine.ts  # schedule, orchestrator, queues, worker, stream handler, subscription sync (AppStack)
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
if it passes. Run both commands from `infrastructure/` (not from `infrastructure/cdk.out/`), so they use the pinned
CDK CLI and the app's `cdk.json`.

```bash
cd infrastructure

# Upgrade the CDK bootstrap in eu-west-2 (already done once in S01)
aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/eu-west-2 --termination-protection

# Deploy the dev stacks
aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App
```

Don't add `--bootstrap-customer-key` to the bootstrap command: it creates a KMS key at about $1 a month. The prod
stacks (`TennisProd-Stateful`, `TennisProd-App`) and `TennisAccount` are not deployed yet.

### Run the dev pipeline on demand (user-run)

With the dev stacks deployed, run this from the repository root (not from `infrastructure/`):

```bash
aws-vault exec tennis -- npm run trigger:dev                 # waits 30 s for the workers
aws-vault exec tennis -- npm run trigger:dev -- --wait 60    # --wait takes an integer from 0 to 600
```

The script (`scripts/trigger-dev.ts`) only reaches `TennisDev-App` in eu-west-2 in account 711801599713. It checks
the account with `sts get-caller-identity`, invokes the orchestrator once with a Scheduler-shaped
`{"scheduledTime": …}` payload, waits, then prints the orchestrator's `court checks queued` line, each worker line,
the number of `slot opened` lines and the depth of the three failure queues. `--wait` is the only option; any other
argument is a usage error and no AWS command runs. It uses the credentials of its environment and never calls
`aws-vault` itself.

The worker lines are:

- `court checked` with the court ID, `slotsFetched`, `slotsWritten` and `slotsClosed` (open slots that vanished from
  Better and were marked closed).
- `court check skipped` with the SQS message ID and `messageAge` in seconds. The worker skips a court-check message
  more than 15 minutes old instead of checking the court. A skip doesn't fail the run.
- `court check failed` with the SQS message ID and the error.

| Exit code | Meaning |
|---|---|
| 0 | The run worked |
| 1 | The run failed: the invoke failed, a worker logged `court check failed`, or a failure queue isn't empty |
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
with S08's budget alert as the backstop. See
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
