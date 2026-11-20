# Scalable Architecture Design - Tennis Court Notifier

**Date:** November 12, 2026  
**Status:** Design Document (Not Yet Implemented)  
**Purpose:** Scale to 137+ London tennis courts with event-driven, change-based notifications

---

## Table of Contents

1. [Overview](#overview)
2. [Core Principles](#core-principles)
3. [Architecture Diagram](#architecture-diagram)
4. [Workflow 1: State Maintenance](#workflow-1-state-maintenance)
5. [Workflow 2: User Notifications](#workflow-2-user-notifications)
6. [AWS Resources](#aws-resources)
7. [Data Schemas](#data-schemas)
8. [Implementation Details](#implementation-details)
9. [Migration Path](#migration-path)
10. [Cost Estimates](#cost-estimates)

---

## Overview

### Current Problem

- Monolithic Lambda checks 7 courts sequentially
- Users get notified every 15 minutes even if nothing changed
- Cannot scale to 137 courts (would take 20+ minutes)
- No parallelism, no change detection

### Proposed Solution

Two independent, event-driven workflows:

1. **State Maintenance Workflow**: Check ALL 137 courts in parallel every 15 minutes, update state table
2. **Notification Workflow**: DynamoDB Streams detect changes, trigger real-time notifications only when courts become available

---

## Core Principles

### 1. Separation of Concerns
- **State maintenance** has no knowledge of users
- **Notifications** are driven by state changes, not scheduled checks

### 2. Check Everything
- All 137 courts checked every 15 minutes regardless of subscriptions
- Simpler logic, complete data coverage
- Enables future features (trending, analytics)

### 3. Notify on Change Only
- Track availability state: `available: true/false`
- Only notify when `available` changes from `false` → `true`
- Changes in spaces/price don't trigger notifications

### 4. Group by User
- When notifying, show ALL currently available slots user cares about
- Not just the one that triggered the notification
- One email per user per change event

### 5. Idempotent Notifications
- Compare current state with last notified state
- Don't send duplicate emails if state unchanged
- Natural deduplication via state comparison

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        WORKFLOW 1: STATE MAINTENANCE                     │
│                     (Independent of user subscriptions)                  │
└─────────────────────────────────────────────────────────────────────────┘

EventBridge Scheduler (every 15 min: 0,15,30,45 past the hour, 7am-11pm)
                                    ↓
        ┌───────────────────────────────────────────────┐
        │  Orchestrator Lambda                          │
        │  - Generate list of all 137 courts            │
        │  - Create checkRunId (UUID)                   │
        │  - Send 137 messages to SQS                   │
        │    Message: { courtId, venueId, provider }    │
        └────────────────────┬──────────────────────────┘
                             ↓
        ┌───────────────────────────────────────────────┐
        │  SQS Queue: court-check-queue                 │
        │  - 137 messages per run                       │
        │  - Standard queue (ordering not needed)       │
        └────────────────────┬──────────────────────────┘
                             ↓
        ┌───────────────────────────────────────────────┐
        │  Worker Lambda Pool (parallel)                │
        │  - Triggered by SQS (batch: 10 courts)        │
        │  - Concurrency: 10-20 executions              │
        │  - For each court:                            │
        │    1. Fetch API (Better or ClubSpark)         │
        │    2. For each slot:                          │
        │       Write to state table:                   │
        │       PK: courtId#date#time                   │
        │       available: true/false                   │
        │       (+ spaces, cost, url, etc.)             │
        │  - Duration: ~3 min for all courts            │
        └────────────────────┬──────────────────────────┘
                             ↓
        ┌───────────────────────────────────────────────┐
        │  State Table: tennis-court-availability-state │
        │  - All slots for all courts                   │
        │  - Updated every 15 minutes                   │
        └───────────────────────────────────────────────┘


┌─────────────────────────────────────────────────────────────────────────┐
│                     WORKFLOW 2: USER NOTIFICATIONS                       │
│                        (Event-driven, real-time)                         │
└─────────────────────────────────────────────────────────────────────────┘

        ┌───────────────────────────────────────────────┐
        │  State Table: Slot availability changes       │
        │  - Event: available: false → true             │
        │  - Event: New slot appears with available=true│
        └────────────────────┬──────────────────────────┘
                             ↓
        ┌───────────────────────────────────────────────┐
        │  DynamoDB Stream (filtered)                   │
        │  Filter:                                      │
        │    - available = true AND                     │
        │    - (INSERT OR OldImage.available = false)   │
        └────────────────────┬──────────────────────────┘
                             ↓
        ┌───────────────────────────────────────────────┐
        │  Stream Handler Lambda                        │
        │  Parse: courtId, date, time from PK           │
        │                                               │
        │  Query users table (scan with filter):        │
        │    - active = true                            │
        │    - courts contains courtId                  │
        │    - day/time matches user preferences        │
        │                                               │
        │  For each matching user:                      │
        │    Send to notification queue:                │
        │    { userId, triggeredBy: {court,date,time} } │
        └────────────────────┬──────────────────────────┘
                             ↓
        ┌───────────────────────────────────────────────┐
        │  SQS Queue: user-notification-queue           │
        │  - Message per affected user                  │
        │  - May have multiple msgs per user            │
        │    (if multiple slots change rapidly)         │
        └────────────────────┬──────────────────────────┘
                             ↓
        ┌───────────────────────────────────────────────┐
        │  Notifier Lambda                              │
        │  Receives: { userId, triggeredBy }            │
        │                                               │
        │  1. Load user record                          │
        │  2. Query state table for ALL user's          │
        │     available slots (current state)           │
        │  3. Compare with user.lastNotifiedSlots       │
        │  4. If different:                             │
        │     - Send email with ALL available slots     │
        │     - Update user.lastNotifiedSlots           │
        │  5. If same:                                  │
        │     - Skip (already notified)                 │
        │                                               │
        │  ← Idempotent: prevents duplicate emails      │
        └───────────────────────────────────────────────┘
```

---

## Workflow 1: State Maintenance

### Purpose
Maintain up-to-date availability state for all 137 London tennis courts.

### Schedule
EventBridge: `0,15,30,45 7-23 * * ? *` (every 15 min, 7am-11pm London time)

### Components

#### 1. Orchestrator Lambda

**Trigger:** EventBridge (every 15 min)  
**Memory:** 128MB  
**Timeout:** 30 seconds  
**Concurrency:** 1 (scheduled)

**Logic:**
```typescript
export async function orchestratorHandler() {
  const checkRunId = uuidv4();
  
  // Get all 137 courts from CLUBSPARK_COURT_IDS + BETTER_COURT_IDS
  const allCourts = getAllCourtConfigs();
  
  // Send one SQS message per court
  for (const court of allCourts) {
    await sendToQueue({
      courtId: court.id,
      venueIdentifier: court.venueIdentifier,
      provider: court.provider.name, // "better" or "clubspark"
      checkRunId
    });
  }
  
  console.log(`Sent ${allCourts.length} courts to queue for check run ${checkRunId}`);
}
```

**Responsibilities:**
- Generate unique checkRunId for tracing
- Enumerate all courts (no user table access needed)
- Send messages to SQS queue
- Log metrics

---

#### 2. Court Check Queue (SQS)

**Type:** Standard (ordering not required)  
**Visibility Timeout:** 5 minutes  
**Message Retention:** 4 hours  
**Max Receives:** 3  
**Dead Letter Queue:** Yes (for persistent failures)

**Message Schema:**
```json
{
  "courtId": "battersea-park-tennis",
  "venueIdentifier": "BatterseaParkTennisCourts",
  "provider": "clubspark",
  "checkRunId": "a1b2c3d4-5678-90ab-cdef-1234567890ab"
}
```

---

#### 3. Worker Lambda Pool

**Trigger:** SQS (batch size: 10 courts per invocation)  
**Memory:** 256MB  
**Timeout:** 5 minutes  
**Concurrency:** 10-20 concurrent executions  
**Reserved Concurrency:** None (use account default)

**Logic:**
```typescript
export async function workerHandler(event: SQSEvent) {
  for (const record of event.Records) {
    const { courtId, venueIdentifier, provider, checkRunId } = 
      JSON.parse(record.body);
    
    try {
      // Fetch from API (6 days ahead)
      const slots = await fetchSlotsFromAPI(
        provider, 
        venueIdentifier, 
        getNext6Days()
      );
      
      // Write all slots to state table
      for (const slot of slots) {
        await stateTable.put({
          PK: `${courtId}#${slot.date}#${slot.startTime}`,
          available: slot.spaces > 0,
          spaces: slot.spaces,
          costPence: slot.costPence,
          bookingUrl: slot.bookingUrl,
          lastChecked: new Date().toISOString(),
          checkRunId,
          ttl: getSevenDaysFromNow() // Auto-cleanup
        });
      }
      
      console.log(`✓ ${courtId}: wrote ${slots.length} slots`);
      
    } catch (error) {
      console.error(`✗ ${courtId}: ${error.message}`);
      throw error; // Let SQS retry
    }
  }
}
```

**Responsibilities:**
- Fetch availability from Better or ClubSpark APIs
- Parse all slots (available + booked)
- Write every slot to state table
- Handle retries (SQS automatic)
- Send failures to DLQ after 3 attempts

**Performance:**
- 137 courts ÷ 10 batch size = ~14 Lambda invocations
- With concurrency of 10: completes in ~3 minutes
- API rate limiting handled by Lambda concurrency limit

---

## Workflow 2: User Notifications

### Purpose
Notify users in real-time when courts they're watching become available.

### Trigger
DynamoDB Stream on state table (filtered to availability changes only)

### Components

#### 1. DynamoDB Stream Configuration

**Stream Type:** NEW_AND_OLD_IMAGES  
**Batch Size:** 100 records  
**Batch Window:** 5 seconds  
**Starting Position:** LATEST  
**Maximum Retry:** 3

**Stream Filter:**
```json
{
  "eventName": ["INSERT", "MODIFY"],
  "dynamodb": {
    "NewImage": {
      "available": {
        "BOOL": [true]
      }
    }
  }
}
```

**Additional Logic Filter in Lambda:**
```typescript
function shouldNotify(record: DynamoDBRecord): boolean {
  const eventName = record.eventName;
  
  if (eventName === 'INSERT') {
    const newImage = unmarshall(record.dynamodb.NewImage);
    return newImage.available === true;
  }
  
  if (eventName === 'MODIFY') {
    const oldImage = unmarshall(record.dynamodb.OldImage);
    const newImage = unmarshall(record.dynamodb.NewImage);
    // Only notify on false → true transition
    return oldImage.available === false && newImage.available === true;
  }
  
  return false;
}
```

---

#### 2. Stream Handler Lambda

**Trigger:** DynamoDB Stream  
**Memory:** 256MB  
**Timeout:** 5 minutes  
**Batch Size:** 100  
**Concurrency:** 10

**Logic:**
```typescript
export async function streamHandler(event: DynamoDBStreamEvent) {
  for (const record of event.Records) {
    if (!shouldNotify(record)) continue;
    
    const slot = unmarshall(record.dynamodb.NewImage);
    const { courtId, date, time } = parseSlotKey(slot.PK);
    
    // Find users watching this court
    const interestedUsers = await findUsersWatchingCourt(
      courtId, 
      date, 
      time
    );
    
    // Send notification trigger for each user
    for (const user of interestedUsers) {
      await sendToNotificationQueue({
        userId: user.userId,
        triggeredBy: {
          courtId,
          date,
          time,
          timestamp: new Date().toISOString()
        }
      });
    }
    
    console.log(
      `Slot ${courtId} ${date} ${time} → ${interestedUsers.length} users notified`
    );
  }
}

async function findUsersWatchingCourt(
  courtId: string, 
  date: string, 
  time: string
): Promise<User[]> {
  const dayOfWeek = getDayOfWeek(date); // "saturday"
  const hour = parseInt(time.split(':')[0]);
  
  // Scan users table with filter
  // (Future: use GSI or mapping table for better performance)
  const result = await dynamodb.scan({
    TableName: 'tennis-court-users',
    FilterExpression: `
      active = :true AND
      contains(courts, :courtId) AND
      (size(days) = :zero OR contains(days, :day)) AND
      hourStart <= :hour AND
      hourEnd >= :hour
    `,
    ExpressionAttributeValues: {
      ':true': true,
      ':courtId': courtId,
      ':day': dayOfWeek,
      ':hour': hour,
      ':zero': 0
    }
  });
  
  return result.Items as User[];
}
```

**Responsibilities:**
- Parse stream events
- Filter to relevant changes (false → true)
- Find affected users via scan/query
- Send notification triggers to queue
- Handle errors gracefully (log but continue)

**Performance Consideration:**
- User table scan is acceptable for small user base (<1000 users)
- For scale, add GSI or separate court-to-users mapping table

---

#### 3. User Notification Queue (SQS)

**Type:** Standard  
**Visibility Timeout:** 60 seconds  
**Message Retention:** 1 hour  
**Max Receives:** 2  
**Dead Letter Queue:** Yes

**Message Schema:**
```json
{
  "userId": "james-123",
  "triggeredBy": {
    "courtId": "battersea-park-tennis",
    "date": "2026-11-15",
    "time": "09:00",
    "timestamp": "2026-11-12T10:05:23Z"
  }
}
```

**Note:** Multiple messages for same user may arrive rapidly if multiple slots change. This is expected and handled by notifier idempotency.

---

#### 4. Notifier Lambda

**Trigger:** SQS (batch size: 10)  
**Memory:** 256MB  
**Timeout:** 2 minutes  
**Concurrency:** 5

**Logic:**
```typescript
export async function notifierHandler(event: SQSEvent) {
  for (const record of event.Records) {
    const { userId, triggeredBy } = JSON.parse(record.body);
    
    try {
      // 1. Load user
      const user = await getUser(userId);
      if (!user.active) {
        console.log(`User ${userId} inactive, skipping`);
        continue;
      }
      
      // 2. Query ALL currently available slots for this user
      const availableSlots = await queryUserAvailableSlots(user);
      
      // 3. Create sorted slot ID list for comparison
      const currentSlotIds = availableSlots
        .map(s => s.PK)
        .sort()
        .join('|');
      
      const previousSlotIds = (user.lastNotifiedSlots || [])
        .sort()
        .join('|');
      
      // 4. Compare states (idempotency check)
      if (currentSlotIds === previousSlotIds) {
        console.log(`User ${userId} already notified of current state, skipping`);
        continue;
      }
      
      // 5. Send email with ALL available slots
      await sendEmail({
        to: user.email,
        subject: buildSubject(availableSlots),
        body: buildEmailBody(user, availableSlots)
      });
      
      // 6. Update user's last notified state
      await updateUser(userId, {
        lastNotifiedSlots: availableSlots.map(s => s.PK),
        lastNotifiedAt: new Date().toISOString()
      });
      
      console.log(`✓ Sent email to ${user.email} (${availableSlots.length} slots)`);
      
    } catch (error) {
      console.error(`✗ Failed to notify user ${userId}:`, error);
      throw error; // Let SQS retry
    }
  }
}

async function queryUserAvailableSlots(user: User): Promise<Slot[]> {
  const slots: Slot[] = [];
  
  // Query state table for each court user watches
  for (const courtId of user.courts) {
    for (const date of getNext6Days()) {
      // Check if date matches user's day preferences
      if (!matchesUserDay(user, date)) continue;
      
      // Query: PK starts with courtId#date, available=true
      const result = await dynamodb.query({
        TableName: 'tennis-court-availability-state',
        KeyConditionExpression: 'begins_with(PK, :prefix)',
        FilterExpression: 'available = :true',
        ExpressionAttributeValues: {
          ':prefix': `${courtId}#${date}`,
          ':true': true
        }
      });
      
      // Filter by user's hour range
      const filtered = result.Items.filter(slot => {
        const hour = parseInt(slot.PK.split('#')[2].split(':')[0]);
        return hour >= user.hourStart && hour <= user.hourEnd;
      });
      
      slots.push(...filtered);
    }
  }
  
  return slots;
}
```

**Responsibilities:**
- Load user preferences
- Query ALL currently available slots matching user's preferences
- Compare with last notified state (idempotency)
- Send email only if state changed
- Update user's last notified state
- Handle SES errors with retry

**Idempotency:** 
If multiple messages arrive for same user, the second+ invocations will see that `currentSlotIds === previousSlotIds` and skip sending duplicate email.

---

## AWS Resources

### DynamoDB Tables (2)

#### 1. tennis-court-users (modified)

**Existing attributes:**
- `userId` (PK)
- `email`
- `name`
- `courts: string[]`
- `days: string[]`
- `hourStart: number`
- `hourEnd: number`
- `active: boolean`
- `createdAt: string`

**New attributes:**
```typescript
lastNotifiedSlots: string[]  // ["battersea-park-tennis#2026-11-15#09:00", ...]
lastNotifiedAt: string       // ISO timestamp
```

**Billing:** On-demand  
**Backup:** Point-in-time recovery disabled  
**TTL:** None  
**Removal Policy:** RETAIN

---

#### 2. tennis-court-availability-state (NEW)

**Schema:**
```typescript
{
  PK: string                 // "battersea-park-tennis#2026-11-15#09:00"
  available: boolean         // true if spaces > 0, false if booked
  spaces: number             // 0-20
  costPence: number          // 1285 = £12.85
  bookingUrl: string         // Direct booking link
  lastChecked: string        // ISO timestamp
  checkRunId: string         // UUID for tracing
  ttl: number               // Unix timestamp (7 days from check)
}
```

**Key Structure:**
- PK only (no sort key)
- PK format: `{courtId}#{date}#{time}`
- Example: `battersea-park-tennis#2026-11-15#09:00`

**Indexes:** None

**DynamoDB Stream:** 
- Enabled: YES
- View Type: NEW_AND_OLD_IMAGES
- Shard Iterator Type: LATEST

**Billing:** On-demand  
**TTL:** Enabled on `ttl` attribute (auto-cleanup after 7 days)  
**Removal Policy:** DESTROY (safe to delete, just cached state)

---

### SQS Queues (4)

#### 1. court-check-queue
- Type: Standard
- Visibility: 5 minutes
- Retention: 4 hours
- Max receives: 3
- DLQ: court-check-dlq

#### 2. court-check-dlq
- Type: Standard
- Retention: 14 days
- CloudWatch alarm: Alert on messages received

#### 3. user-notification-queue
- Type: Standard
- Visibility: 60 seconds
- Retention: 1 hour
- Max receives: 2
- DLQ: user-notification-dlq

#### 4. user-notification-dlq
- Type: Standard
- Retention: 7 days
- CloudWatch alarm: Alert on messages received

---

### Lambda Functions (4)

#### 1. orchestrator-lambda
- Runtime: Node.js 22
- Memory: 128MB
- Timeout: 30s
- Trigger: EventBridge (cron)
- Permissions: Write to SQS

#### 2. worker-lambda
- Runtime: Node.js 22
- Memory: 256MB
- Timeout: 5 minutes
- Trigger: SQS (court-check-queue)
- Batch: 10
- Concurrency: 10-20
- Permissions: Read SQS, Write DynamoDB (state table), Call external APIs

#### 3. stream-handler-lambda
- Runtime: Node.js 22
- Memory: 256MB
- Timeout: 5 minutes
- Trigger: DynamoDB Stream (state table)
- Batch: 100
- Batch window: 5 seconds
- Concurrency: 10
- Permissions: Read DynamoDB Stream, Scan users table, Write to SQS

#### 4. notifier-lambda
- Runtime: Node.js 22
- Memory: 256MB
- Timeout: 2 minutes
- Trigger: SQS (user-notification-queue)
- Batch: 10
- Concurrency: 5
- Permissions: Read SQS, Read users table, Read state table, Update users table, Send SES emails

---

### EventBridge Rules (1)

#### court-check-schedule
```
Cron: 0,15,30,45 7-23 * * ? *
Description: Trigger court availability checks every 15 minutes (7am-11pm)
Target: orchestrator-lambda
```

---

## Data Schemas

### State Table Record Example

```json
{
  "PK": "battersea-park-tennis#2026-11-15#09:00",
  "available": true,
  "spaces": 3,
  "costPence": 1285,
  "bookingUrl": "https://clubspark.lta.org.uk/BatterseaParkTennisCourts/Booking/BookByDate#?date=2026-11-15&time=09:00",
  "lastChecked": "2026-11-12T10:05:23.456Z",
  "checkRunId": "a1b2c3d4-5678-90ab-cdef-1234567890ab",
  "ttl": 1731398400
}
```

### User Record Example

```json
{
  "userId": "james-123",
  "email": "james@example.com",
  "name": "James",
  "courts": [
    "battersea-park-tennis",
    "wimbledon-park-tennis",
    "hyde-park-tennis"
  ],
  "days": ["saturday", "sunday"],
  "hourStart": 8,
  "hourEnd": 14,
  "active": true,
  "createdAt": "2026-11-01T00:00:00Z",
  "lastNotifiedSlots": [
    "battersea-park-tennis#2026-11-15#09:00",
    "wimbledon-park-tennis#2026-11-15#14:00"
  ],
  "lastNotifiedAt": "2026-11-12T10:05:30Z"
}
```

---

## Implementation Details

### Phase 0: Pilot with Better Courts (RECOMMENDED START)

**Scope:** Implement full architecture but only check 3 Better.org.uk courts
- Highbury Fields Tennis
- Islington Outdoor Tennis  
- Tufnell Park Tennis

**Why start small:**
- ✅ Validate architecture with real traffic
- ✅ Test DynamoDB Streams + idempotency logic
- ✅ Verify notification quality (no spam)
- ✅ Lower risk if issues arise
- ✅ Can iterate quickly on 3 courts vs 137

**Implementation:**
1. Deploy all infrastructure (state table, queues, Lambdas)
2. Orchestrator only sends 3 messages (Better courts)
3. Workers handle Better API only initially
4. Test full workflow end-to-end
5. Monitor for 1-2 weeks

**Expansion:**
Once proven, simply update orchestrator to send all 137 courts. No other code changes needed!

### Phase 1: Infrastructure Setup

1. **Create state table** with DynamoDB Stream enabled
2. **Create SQS queues** (court-check, notification, DLQs)
3. **Update users table schema** (add lastNotifiedSlots, lastNotifiedAt)
4. **Set up EventBridge rule** (court check schedule)

### Phase 2: State Maintenance Workflow

1. **Implement orchestrator Lambda**
   - Enumerate all courts
   - Send to SQS
   
2. **Implement worker Lambda**
   - Fetch from APIs (reuse existing clients)
   - Write to state table
   
3. **Deploy and test** state maintenance independently
   - Verify state table populated correctly
   - Check all 137 courts processed in ~5 min

### Phase 3: Notification Workflow

1. **Enable DynamoDB Stream** on state table with filter

2. **Implement stream handler Lambda**
   - Parse stream events
   - Find affected users
   - Send to notification queue

3. **Implement notifier Lambda**
   - Query user's available slots
   - Idempotency check
   - Send email

4. **Deploy and test** end-to-end
   - Manually mark slot as available
   - Verify notification sent
   - Test idempotency (duplicate messages)

### Phase 4: Deploy to Production

1. **Deploy via CDK**
   ```bash
   cd infrastructure
   cdk deploy
   ```

2. **Verify deployment**
   - Check all resources created
   - Verify EventBridge rule enabled
   - Check Lambda permissions

3. **Monitor first runs**
   - Watch CloudWatch logs
   - Verify state table populated
   - Check for any errors

4. **Test notifications**
   - Wait for a court to become available
   - Verify email sent
   - Check idempotency (no duplicates)

**Note:** This is a complete replacement of the existing system. No migration or rollback needed - just deploy and go!

---

## Cost Estimates

### Current System (7 courts)
- Lambda: $0.20/month
- DynamoDB: $0.50/month
- SES: $0.01/month
- **Total: ~$0.71/month**

### New System (137 courts)

**State Maintenance:**
- Orchestrator Lambda: 2,880 invocations/month × 1s = $0.01
- Worker Lambda: 39,456 invocations × 30s × 256MB = $3.30
- Court Check SQS: 394,560 requests = $0.16
- State Table Writes: ~400K writes/month = $2.00

**Notifications:**
- Stream Handler Lambda: ~1,000 invocations × 5s = $0.01
- Notifier Lambda: ~500 invocations × 10s = $0.01
- Notification SQS: ~1,000 requests = $0.01
- User Table Reads/Updates: ~1,000 ops = $0.01
- SES: ~500 emails = $0.05

**DynamoDB Streams:** $0.50

**Total Estimate: ~$6.50/month**

**Scaling:**
- At 1,000 users: ~$12/month
- At 10,000 users: ~$45/month

Still very affordable!

---

## Success Metrics

### Performance
- [ ] All 137 courts checked within 5 minutes
- [ ] Notification latency < 30 seconds from availability change
- [ ] Zero duplicate emails per change event

### Reliability
- [ ] Worker Lambda success rate > 99%
- [ ] Notification delivery rate > 99.5%
- [ ] DLQ messages < 0.1% of total

### Business
- [ ] User satisfaction (no spam complaints)
- [ ] Email open rate maintained or improved
- [ ] Click-through rate (booking links) maintained or improved

---

## Future Enhancements

### Near-term
- [ ] Add court-to-users mapping table (eliminate scan)
- [ ] Implement CloudWatch dashboards
- [ ] Add retry with exponential backoff for API failures
- [ ] Implement API rate limiting (Better.org.uk may have limits)

### Long-term
- [ ] Support more cities (Birmingham, Manchester)
- [ ] Add SMS notifications (via SNS)
- [ ] Trending/analytics dashboard (popular courts, peak times)
- [ ] User-facing web app (self-service subscription management)
- [ ] Predictive notifications (ML-based availability forecasting)

---

## References

- Current Architecture: `ARCHITECTURE.md`
- Court IDs: `lambda/types/court-ids.ts` (137 courts enumerated)
- Existing Better Client: `lambda/src/betterClient.ts`
- Existing ClubSpark Client: `lambda/src/clubsparkClient.ts`

---

**End of Document**
