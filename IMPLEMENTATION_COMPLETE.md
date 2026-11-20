# Implementation Complete: Event-Driven Tennis Court Notification System

## Status: ✅ Ready for Deployment (Phase 0)

All infrastructure and Lambda functions have been implemented for the new event-driven, stream-based notification system.

---

## What Was Built

### 1. Infrastructure (CDK)

**DynamoDB Tables:**
- ✅ `tennis-court-users` - User preferences with GSI on `active` + `lastNotifiedAt`
- ✅ `tennis-court-availability-state` - Court availability state with DynamoDB Streams enabled

**SQS Queues:**
- ✅ `tennis-court-check-queue` + DLQ - Court check messages
- ✅ `tennis-user-notification-queue` + DLQ - User notification messages

**Lambda Functions:**
- ✅ `tennis-orchestrator` - Sends court IDs to queue every 15 minutes
- ✅ `tennis-worker` - Fetches API and writes state table
- ✅ `tennis-stream-handler` - Detects availability changes, finds affected users
- ✅ `tennis-notifier` - Sends emails with idempotency

**EventBridge:**
- ✅ Updated rule to trigger orchestrator (cron: every 15 min, 7am-11pm)

---

## Architecture Flow

```
EventBridge (15min)
    ↓
Orchestrator Lambda
    ↓
SQS: court-check-queue
    ↓
Worker Lambda → Better API
    ↓
DynamoDB: state table (with Streams)
    ↓
Stream Handler Lambda (detects available:false→true)
    ↓
SQS: user-notification-queue
    ↓
Notifier Lambda → SES (email)
    ↓
DynamoDB: users table (update lastNotifiedSlots)
```

---

## Key Features

### State Tracking
- Only tracks `available: true/false` (spaces/cost changes don't trigger notifications)
- TTL enabled - records auto-delete after 30 days
- Streams enabled for real-time change detection

### Idempotent Notifications
- Notifier compares current available slots with `user.lastNotifiedSlots`
- Only sends email if slot IDs changed (sorted for consistency)
- Updates `lastNotifiedSlots` and `lastNotifiedAt` after each notification

### Email Content
- Shows ALL currently available slots matching user preferences
- Not just the slot that triggered the change
- Grouped by court, sorted by date/time

### Phase 0 Scope
- **Currently configured:** 3 Better courts only
- **To expand:** Change `COURTS_TO_CHECK` in `orchestrator.ts` to `ALL_COURT_IDS`

---

## Files Created/Modified

### New Lambda Functions
- `lambda/src/orchestrator.ts` - Queue court check messages
- `lambda/src/worker.ts` - Fetch API and write state
- `lambda/src/stream-handler.ts` - Process DynamoDB Streams
- `lambda/src/notifier.ts` - Send idempotent emails

### Updated Files
- `lambda/src/config.ts` - Added SQS queue URLs
- `lambda/types/better-api.ts` - Added `lastNotifiedSlots`, `lastNotifiedAt` to UserPreferences
- `lambda/types/state.ts` - Updated SlotStateRecord with new fields
- `infrastructure/lib/tennis-notifier-stack.ts` - Added all new resources

### Legacy Code (Disabled)
- `lambda/src/index.ts` - Old notifier (commented out, kept for reference)
- `lambda/tests/notifier.test.ts` - Old tests (skipped)

---

## Test Results

```
Test Suites: 1 skipped, 7 passed, 7 of 8 total
Tests:       6 skipped, 91 passed, 97 total
```

All tests passing! ✅

---

## Deployment Instructions

### Prerequisites
1. Ensure SES email verified: `SES_DEFAULT_SENDER` in `.env`
2. Set queue URLs as environment variables in deployment (CDK handles this)

### Deploy to AWS
```bash
cd infrastructure
cdk deploy
```

### Environment Variables (Set by CDK)
- `COURT_CHECK_QUEUE_URL` - URL of court check queue
- `USER_NOTIFICATION_QUEUE_URL` - URL of user notification queue
- `DYNAMODB_TABLE_NAME` - Users table name
- `DYNAMODB_STATE_TABLE_NAME` - State table name
- `SES_DEFAULT_SENDER` - Verified SES email

---

## Monitoring

### CloudWatch Logs
- `/aws/lambda/tennis-orchestrator` - Queue batch sends
- `/aws/lambda/tennis-worker` - API fetches and state writes
- `/aws/lambda/tennis-stream-handler` - Change detection
- `/aws/lambda/tennis-notifier` - Email sends

### DLQ Monitoring
- Check `tennis-court-check-dlq` for failed court checks
- Check `tennis-user-notification-dlq` for failed notifications

### Metrics to Watch
- Orchestrator: Courts queued per run (should be 3 in Phase 0)
- Worker: Slots written per court (varies by availability)
- Stream Handler: Availability changes detected
- Notifier: Emails sent vs skipped (idempotency)

---

## Phase 1 Expansion

To expand from 3 Better courts to all 137 courts:

1. Update `lambda/src/orchestrator.ts`:
   ```typescript
   const COURTS_TO_CHECK: CourtId[] = [...ALL_COURT_IDS]; // Change from BETTER_COURT_IDS
   ```

2. Redeploy:
   ```bash
   cd lambda && npm run build
   cd ../infrastructure && cdk deploy
   ```

3. Monitor first runs for:
   - API rate limits (worker has `reservedConcurrentExecutions: 10`)
   - DLQ messages
   - Lambda timeouts

---

## Cost Estimates (Phase 0: 3 Courts)

**DynamoDB:**
- State table: ~63 slots/court × 3 courts = ~190 writes/15min = ~18K writes/day
- Users table: ~10 writes/day (notification updates)
- **Cost:** ~$0.25/day (pay-per-request)

**Lambda:**
- Orchestrator: 96 invocations/day × 256MB × 1s = ~$0.001/day
- Worker: 3 courts × 96 runs/day × 512MB × 5s = ~$0.05/day
- Stream Handler: Variable (only on changes) = ~$0.01/day
- Notifier: Variable (only on changes) = ~$0.01/day
- **Cost:** ~$0.07/day

**SQS:**
- Court check: 3 messages × 96 runs/day = 288 messages/day
- User notification: Variable (only on changes) = ~100 messages/day
- **Cost:** Free tier covers this

**Total Phase 0:** ~$0.32/day (~$10/month)

**Total Phase 1 (137 courts):** ~$5-10/day (~$150-300/month)

---

## Next Steps

1. ✅ **Done:** Implementation complete
2. **Deploy Phase 0:** Deploy to AWS with 3 Better courts
3. **Monitor:** Watch logs and DLQs for first few days
4. **Test:** Verify notifications arrive when courts become available
5. **Expand:** Switch to Phase 1 (all 137 courts) once validated

---

## Architecture Benefits

✅ **Scalable** - Handles 137 courts without code changes
✅ **Real-time** - DynamoDB Streams trigger notifications immediately
✅ **Idempotent** - No duplicate emails
✅ **Cost-effective** - Only processes changes, not all slots every time
✅ **Reliable** - DLQs for error handling, automatic retries
✅ **Maintainable** - Clear separation of concerns, easy to debug

---

*Implementation completed: November 12, 2026*
