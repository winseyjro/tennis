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

## Architecture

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

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed architecture.

## Project Structure

```
tennis_app/
├── infrastructure/          # CDK infrastructure code
│   ├── lib/
│   │   └── tennis-notifier-stack.ts
│   └── bin/
│       └── tennis-notifier.ts
├── lambda/                  # Lambda function code
│   ├── src/
│   │   ├── orchestrator.ts  # Sends court IDs to queue
│   │   ├── worker.ts        # Fetches availability, stores state
│   │   ├── stream-handler.ts # Detects availability changes
│   │   └── notifier.ts      # Sends email notifications
│   ├── types/
│   │   ├── better-api.ts    # Better.org.uk API types
│   │   ├── clubspark-api.ts # ClubSpark API types
│   │   └── court-ids.ts     # Court configuration
│   └── tests/               # Jest tests
└── docs/                    # Documentation
```

## Prerequisites

- Node.js 22.x
- AWS CLI configured with credentials
- AWS Vault (for credential management)
- SES verified sender email address

## Setup

1. **Install dependencies:**
   ```bash
   # Lambda dependencies
   cd lambda
   npm install
   
   # Infrastructure dependencies
   cd ../infrastructure
   npm install
   ```

2. **Configure:**
   ```bash
   # Copy example config
   cp .env.example .env
   
   # Edit infrastructure/config.ts
   # Set your SES verified email address
   ```

3. **Build:**
   ```bash
   cd lambda
   npm run build
   
   cd ../infrastructure
   npm run build
   ```

## Deployment

```bash
cd infrastructure

# Deploy to AWS
aws-vault exec tennis -- cdk deploy

# Or without aws-vault
cdk deploy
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
cd lambda
npm test
```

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

## Known Issues & Solutions

### Issue: Slots never go unavailable
**Cause:** Better.org.uk API only returns available slots, not unavailable ones.

**Solution:** Diff-based detection in worker Lambda: slots stored in the state table but missing from the latest API response are marked `available: false` (`lambda/src/worker.ts`).

### Issue: Time window includes 6pm-7pm slot when set to 10am-6pm
**Cause:** Off-by-one error in time comparison (`<=` instead of `<`)

**Solution:** Fixed in `userStore.ts` - `hourEnd` is now exclusive.

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) - Detailed system architecture
- [docs/architecture/component-architecture.drawio](./docs/architecture/component-architecture.drawio) - Component diagram of the target design
- [docs/architecture/DATA_MODEL.md](./docs/architecture/DATA_MODEL.md) - DynamoDB tables, access patterns and query plans
- [docs/architecture/SOFTWARE_ARCHITECTURE.md](./docs/architecture/SOFTWARE_ARCHITECTURE.md) - Code layers, repositories, folder structure, testing, build order
- [docs/architecture/INFRASTRUCTURE.md](./docs/architecture/INFRASTRUCTURE.md) - CDK stacks and constructs, settings for each component, IAM, cdk-nag, deployment, cost
- [docs/development/AGENTIC_WORKFLOW.md](./docs/development/AGENTIC_WORKFLOW.md) - How the project is built with Kiro agents: lifecycle, approval gates, verification, steering, hooks, agents, skills, permissions
- [docs/development/SPEC_IMPLEMENTATION_PLAN.md](./docs/development/SPEC_IMPLEMENTATION_PLAN.md) - The Kiro specs (S00–S11) that implement the architecture
- [docs/reference/](./docs/reference/) - Research notes: Better ToS, ClubSpark API, court configuration, WhatsApp options, booking automation (out of scope)

## Contributing

When adding new courts:
1. Add court ID to `lambda/types/court-ids.ts`
2. Add configuration to `lambda/src/config.ts`
3. Run tests: `npm test`
4. Deploy: `cdk deploy`

## License

Private project - not open source.

## Author

James Winsey
