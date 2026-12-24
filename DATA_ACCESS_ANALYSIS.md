# Data Access Pattern Analysis & Optimization

**Date:** December 2024  
**Purpose:** Analyze current data structures, identify inefficiencies, and propose optimizations for the Amplify Gen 3 migration

---

## Current Data Model

### **Table 1: `tennis-court-users`**

**Purpose:** Store user notification preferences

**Keys:**
- Partition Key: `userId` (String) - Currently UUID, will become Cognito sub

**Attributes:**
```typescript
{
  userId: string;              // PK: UUID → Cognito sub
  email: string;
  name: string;
  whatsapp?: string;          // Optional WhatsApp number
  courts: CourtId[];          // Array of court IDs (empty = all courts)
  dayTimeWindows: Array<{     // Day/time preferences
    day: number;              // 0=Sunday, 6=Saturday
    hourStart: number;        // 0-23 (inclusive)
    hourEnd: number;          // 0-23 (exclusive)
  }>;
  active: boolean;            // Pause notifications without deleting
  createdAt: string;          // ISO 8601
  lastNotifiedSlots?: string[]; // Sorted slot IDs for idempotency
  lastNotifiedAt?: string;    // ISO 8601 timestamp
}
```

**Indexes:** None (table scan for active users)

**Size:** ~300 bytes per user × 10 users = 3KB

---

### **Table 2: `tennis-court-availability-state`**

**Purpose:** Track court availability for change detection (false → true triggers notification)

**Keys:**
- Partition Key: `courtDate` (String) - Format: `{courtId}#{YYYY-MM-DD}`
- Sort Key: `startTime` (String) - Format: `HH:mm`

**Attributes:**
```typescript
{
  courtDate: string;          // PK: "highbury-tennis#2024-12-20"
  startTime: string;          // SK: "09:00"
  available: boolean;         // Current availability
  spaces: number;             // Number of spaces
  cost: number;               // Cost in pounds
  courtId: string;            // Denormalized for querying
  date: string;               // Denormalized: "2024-12-20"
  ttl: number;                // Unix timestamp (auto-delete after 7 days)
  updatedAt: string;          // ISO 8601
  
  // Legacy fields (kept for backward compatibility)
  endTime?: string;
  costPence?: number;
  bookingUrl?: string;
  lastSeen?: string;
  checkRunId?: string;
}
```

**Indexes:** 
- DynamoDB Streams enabled (NEW_AND_OLD_IMAGES) for change detection

**Size:** ~200 bytes per slot × 7 courts × 7 days × 15 slots/day ≈ 150KB

---

## Current Access Patterns

### **Pattern 1: Stream Handler - Find Users for Available Slot** ⚠️ INEFFICIENT

**Frequency:** Every time a slot becomes available (~10-50 times per 15-min cycle)

**Query:**
```typescript
// 1. Scan ALL active users (no index)
const users = await docClient.send(
  new ScanCommand({
    TableName: "tennis-court-users",
    FilterExpression: "#active = :true",
  })
);

// 2. Loop through ALL users (in-memory filtering)
for (const user of users) {
  // Check if user watches this court
  if (!user.courts.includes(courtId) && user.courts.length > 0) continue;
  
  // Check if user wants this day/time
  for (const window of user.dayTimeWindows) {
    if (window.day === dayOfWeek && hour >= window.hourStart && hour < window.hourEnd) {
      affectedUsers.add(user.userId);
    }
  }
}
```

**Problem:**
- 🔴 **Full table scan** every time (no GSI)
- 🔴 **In-memory filtering** of courts and time windows
- 🔴 **Scales linearly with user count** (O(n) per slot change)

**Current cost:** 
- 10 users: ~1 RCU per scan × 50 scans/15min = 50 RCU/15min = 200 RCU/hour
- 100 users: ~10 RCU per scan × 50 scans/15min = 500 RCU/15min = 2000 RCU/hour

---

### **Pattern 2: Notifier - Query Available Slots for User** ✅ EFFICIENT

**Frequency:** When user is queued for notification (~1-10 times per 15-min cycle)

**Query:**
```typescript
// For each court the user watches, query by courtDate
for (const courtId of user.courts) {
  for (const date of next7Days) {
    const slots = await docClient.send(
      new QueryCommand({
        TableName: "tennis-court-availability-state",
        KeyConditionExpression: "courtDate = :courtDate",
        FilterExpression: "available = :true",
        ExpressionAttributeValues: {
          ":courtDate": `${courtId}#${date}`,
          ":true": true,
        },
      })
    );
  }
}
```

**Problem:**
- ⚠️ **N×M queries** where N = courts watched, M = 7 days
- ⚠️ If user watches 3 courts: 3×7 = **21 queries per notification**
- ⚠️ FilterExpression scans all slots (not indexed on `available`)

**Current cost:**
- 1 user, 3 courts, 7 days: 21 queries × 1 RCU = 21 RCU per notification
- 10 users: 210 RCU per notification cycle

---

### **Pattern 3: Worker - Write All Slots for Court+Date** ✅ EFFICIENT

**Frequency:** Every 15 minutes per court (7 courts × 7 days = 49 writes per cycle)

**Query:**
```typescript
// 1. Query existing slots for this courtDate
const existing = await docClient.send(
  new QueryCommand({
    TableName: "tennis-court-availability-state",
    KeyConditionExpression: "courtDate = :courtDate",
  })
);

// 2. Write all slots returned by API
for (const slot of apiSlots) {
  await docClient.send(
    new PutCommand({
      TableName: "tennis-court-availability-state",
      Item: { courtDate, startTime, available: true, ... },
    })
  );
}

// 3. Mark missing slots as unavailable
for (const existing of existingSlots) {
  if (!apiSlotTimes.has(existing.startTime)) {
    await docClient.send(
      new UpdateCommand({
        Key: { courtDate, startTime },
        UpdateExpression: "SET available = :false",
      })
    );
  }
}
```

**Problem:**
- ✅ Efficient key-based queries
- ⚠️ Could batch writes (currently individual PutCommand)

**Current cost:**
- 7 courts × 7 days × 15 slots = 735 writes per cycle = 735 WCU per 15 min

---

### **Pattern 4: User Updates Preferences (Future - Amplify Gen 3)** 🆕

**Frequency:** Ad-hoc (user-initiated, ~1-10 times per day across all users)

**Query:**
```typescript
// GraphQL query (AppSync → DynamoDB)
await client.models.UserPreferences.update({
  id: userId,
  courts: ["highbury-tennis", "battersea-park-tennis"],
});
```

**Expected cost:**
- 1 WCU per update × 10 updates/day = 10 WCU/day

---

## Access Pattern Summary

| Pattern | Component | Frequency | Type | Efficiency | RCU/WCU per 15min |
|---------|-----------|-----------|------|------------|-------------------|
| Find users for slot | Stream Handler | ~50×/cycle | Scan | 🔴 Poor | 50-500 RCU |
| Query slots for user | Notifier | ~10×/cycle | Query | ⚠️ OK | 210 RCU |
| Write slot state | Worker | 49×/cycle | Put | ✅ Good | 735 WCU |
| Update preferences | Frontend | ~10×/day | Put | ✅ Good | <1 WCU |

**Total per 15-min cycle:**
- Reads: 260-710 RCU
- Writes: 735 WCU

**Monthly cost (pay-per-request):**
- Reads: (260+710)/2 × 4 cycles/hr × 24 hr × 30 days = **1.4M RCU/month** = **£0.35**
- Writes: 735 × 4 × 24 × 30 = **2.1M WCU/month** = **£2.60**
- **Total: £2.95/month** (within budget, but can be optimized)

---

## Problem Analysis

### **🔴 Critical Issue: Stream Handler Table Scan**

**Current approach:**
```
Slot becomes available → Stream Handler triggered
  → Scan ALL users (expensive)
    → Filter in memory (CPU-intensive)
      → Queue affected users
```

**Why this is bad:**
1. **Scales linearly with users** - 10 users = 10KB scan, 1000 users = 1MB scan
2. **No indexes** - can't filter by court or day without scanning
3. **CPU-intensive** - in-memory loop over users × dayTimeWindows × courts

**Impact:**
- With 100 users: ~500 RCU per 15-min cycle = £12/month just for this pattern
- With 1000 users: ~5000 RCU per 15-min cycle = £120/month (exceeds budget!)

---

### **⚠️ Medium Issue: Notifier N×M Queries**

**Current approach:**
```
User queued for notification
  → For each court (3 courts)
    → For each day (7 days)
      → Query courtDate partition
        → Filter available = true (not indexed)
```

**Why this is suboptimal:**
1. **21 queries per user** (3 courts × 7 days)
2. **FilterExpression not indexed** - scans all slots in partition
3. **Could be batched** - BatchGetItem or fewer queries

**Impact:**
- With 10 users: 210 RCU per cycle = £5/month
- Could reduce to ~30 RCU per cycle with optimization

---

## Proposed Optimizations

### **Optimization 1: GSI for User Queries by Court + Day** 🎯

**Goal:** Eliminate table scan in Stream Handler

**New GSI:** `CourtDayIndex`
- Partition Key: `courtDay` (String) - Format: `{courtId}#{dayOfWeek}`
- Sort Key: `hourStart` (Number)

**Example:**
```typescript
{
  userId: "a1b2c3d4",
  email: "user@example.com",
  courts: ["highbury-tennis", "battersea-park-tennis"],
  dayTimeWindows: [
    { day: 6, hourStart: 10, hourEnd: 14 }, // Saturday 10am-2pm
  ],
  active: true,
  
  // NEW: Denormalized GSI keys
  courtDayKeys: [
    "highbury-tennis#6",
    "battersea-park-tennis#6",
  ],
}
```

**New Stream Handler query:**
```typescript
// Instead of scanning all users
const courtDay = `${courtId}#${dayOfWeek}`;
const hour = parseInt(slotStartTime.split(":")[0]);

const users = await docClient.send(
  new QueryCommand({
    TableName: "tennis-court-users",
    IndexName: "CourtDayIndex",
    KeyConditionExpression: "courtDay = :courtDay AND hourStart <= :hour",
    FilterExpression: "hourEnd > :hour AND #active = :true",
    ExpressionAttributeValues: {
      ":courtDay": courtDay,
      ":hour": hour,
      ":true": true,
    },
  })
);
```

**Result:**
- 🎯 **Targeted query** instead of full scan
- ✅ **O(log n) instead of O(n)**
- ✅ **1-2 RCU per slot** instead of 50-500 RCU

**Tradeoff:**
- ❌ **Data duplication** - `courtDayKeys` array
- ❌ **More complex writes** - need to maintain denormalized keys
- ❌ **More storage** - ~50 bytes extra per user

**Is it worth it?**
- With 100 users: Saves **£11/month** (500 RCU → 10 RCU per cycle)
- With 1000 users: Saves **£118/month** (5000 RCU → 100 RCU per cycle)

**Verdict:** ✅ **YES** - implement when scaling past 50 users

---

### **Optimization 2: Composite Key for Available Slots** 🎯

**Goal:** Avoid FilterExpression on `available` in Notifier queries

**New composite sort key:** `startTime#available`
- Format: `{HH:mm}#{true|false}`
- Example: `09:00#true`, `10:00#false`

**Example:**
```typescript
{
  courtDate: "highbury-tennis#2024-12-20",  // PK
  startTime: "09:00#true",                  // SK (composite)
  available: true,                          // Still keep for readability
  spaces: 3,
  cost: 12.85,
  ...
}
```

**New Notifier query:**
```typescript
// Query only available slots
const slots = await docClient.send(
  new QueryCommand({
    TableName: "tennis-court-availability-state",
    KeyConditionExpression: 
      "courtDate = :courtDate AND begins_with(startTime, :prefix)",
    ExpressionAttributeValues: {
      ":courtDate": `${courtId}#${date}`,
      ":prefix": "", // All times
    },
  })
);

// Filter in application (or use separate queries for available/unavailable)
const availableSlots = slots.Items.filter(s => s.startTime.endsWith("#true"));
```

**Better approach:** Use GSI with `available` as partition key

**New GSI:** `AvailableSlotIndex`
- Partition Key: `courtDate` (String)
- Sort Key: `availableStartTime` (String) - Format: `{available}#{startTime}`

**Example:**
```typescript
{
  courtDate: "highbury-tennis#2024-12-20",  // PK
  startTime: "09:00",                       // SK (original)
  availableStartTime: "true#09:00",         // GSI SK
  available: true,
  ...
}
```

**Query:**
```typescript
const slots = await docClient.send(
  new QueryCommand({
    TableName: "tennis-court-availability-state",
    IndexName: "AvailableSlotIndex",
    KeyConditionExpression: 
      "courtDate = :courtDate AND begins_with(availableStartTime, :true)",
    ExpressionAttributeValues: {
      ":courtDate": `${courtId}#${date}`,
      ":true": "true#",
    },
  })
);
```

**Result:**
- ✅ **No FilterExpression** - indexed query only
- ✅ **Faster queries** - no post-filtering
- ✅ **Lower RCU cost** - only reads matching items

**Tradeoff:**
- ❌ **Extra GSI** - doubles storage (~150KB → 300KB)
- ❌ **Extra writes** - 2× WCU per slot update

**Is it worth it?**
- Saves ~30% on Notifier reads (210 RCU → 150 RCU per cycle)
- Adds ~£1.30/month in GSI writes
- Net savings: **~£0.50/month**

**Verdict:** ⚠️ **MAYBE** - only worth it if notifier queries become a bottleneck

---

### **Optimization 3: Batch Queries in Notifier** 🎯

**Goal:** Reduce 21 queries to 1 query per user

**Current approach:**
```typescript
// 3 courts × 7 days = 21 queries
for (const courtId of user.courts) {
  for (const date of next7Days) {
    await querySlots(courtId, date);
  }
}
```

**New approach:** Use BatchGetItem with pre-computed keys

**Problem:** BatchGetItem doesn't support ranges - need exact keys

**Better approach:** Use parallel queries
```typescript
// Parallel queries instead of sequential
const promises = [];
for (const courtId of user.courts) {
  for (const date of next7Days) {
    promises.push(querySlots(courtId, date));
  }
}
const results = await Promise.all(promises);
```

**Result:**
- ✅ **Same RCU cost** but faster latency
- ✅ **Parallel execution** - 21 queries in ~200ms instead of 2 seconds

**Tradeoff:**
- ❌ **Higher Lambda memory** (concurrent connections)

**Verdict:** ✅ **YES** - simple change, no cost increase, better UX

---

### **Optimization 4: Reduce Slot Storage Duplication** 💾

**Goal:** Remove legacy fields, reduce storage by ~30%

**Current state record:** ~200 bytes
```typescript
{
  courtDate: "...",
  startTime: "...",
  available: true,
  spaces: 3,
  cost: 12.85,
  courtId: "...",        // DUPLICATE (already in courtDate)
  date: "...",           // DUPLICATE (already in courtDate)
  ttl: 123456,
  updatedAt: "...",
  endTime: "...",        // LEGACY (not used)
  costPence: 1285,       // LEGACY (duplicates cost)
  bookingUrl: "...",     // LEGACY (can be computed)
  lastSeen: "...",       // LEGACY (duplicates updatedAt)
  checkRunId: "...",     // LEGACY (debugging only)
}
```

**Optimized state record:** ~140 bytes (-30%)
```typescript
{
  courtDate: "highbury-tennis#2024-12-20",  // PK (contains courtId + date)
  startTime: "09:00",                        // SK
  available: true,
  spaces: 3,
  cost: 12.85,
  ttl: 123456,
  updatedAt: "2024-12-20T09:15:00Z",
}
```

**Extract courtId and date from partition key when needed:**
```typescript
const [courtId, date] = record.courtDate.split("#");
```

**Result:**
- ✅ **30% storage reduction** (150KB → 105KB)
- ✅ **30% write cost reduction** (item size affects WCU)
- ✅ **Cleaner schema**

**Tradeoff:**
- ❌ **Breaking change** - need migration
- ❌ **Parsing overhead** (minimal - once per read)

**Verdict:** ✅ **YES** - implement during Amplify migration

---

## Amplify Gen 3 Data Model Design

### **Table 1: User Preferences (Amplify-managed)**

```typescript
// amplify/data/resource.ts
const schema = a.schema({
  UserPreferences: a.model({
    // Core fields
    userId: a.id().required(),
    email: a.email().required(),
    name: a.string().required(),
    whatsapp: a.phone(),
    active: a.boolean().default(true),
    
    // Preferences (stored as JSON)
    courts: a.json(),  // CourtId[]
    dayTimeWindows: a.json(),  // Array<{day, hourStart, hourEnd}>
    
    // Notification state
    lastNotifiedSlots: a.string().array(),
    lastNotifiedAt: a.datetime(),
    
    // NEW: Denormalized for GSI
    courtDayKeys: a.string().array(),  // For optimization 1
    
    // Timestamps (auto-managed by Amplify)
    createdAt: a.datetime(),
    updatedAt: a.datetime(),
  })
  .authorization((allow) => [
    allow.owner(),  // Users can only access their own data
  ]),
});
```

**GSI for optimization 1:**
```typescript
// Can't define GSI in Amplify schema directly - use CDK escape hatch
const userTable = backend.data.resources.tables['UserPreferences'];
userTable.addGlobalSecondaryIndex({
  indexName: 'CourtDayIndex',
  partitionKey: { name: 'courtDay', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'hourStart', type: dynamodb.AttributeType.NUMBER },
  projectionType: dynamodb.ProjectionType.ALL,
});
```

---

### **Table 2: Availability State (Existing CDK)**

**Keep as-is in CDK** (not managed by Amplify):

```typescript
// infrastructure/lib/tennis-notifier-stack.ts
this.stateTable = new dynamodb.Table(this, "StateTable", {
  tableName: "tennis-court-availability-state",
  partitionKey: {
    name: "courtDate",
    type: dynamodb.AttributeType.STRING,
  },
  sortKey: {
    name: "startTime",
    type: dynamodb.AttributeType.STRING,
  },
  billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
  timeToLiveAttribute: "ttl",
  stream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES,
  removalPolicy: cdk.RemovalPolicy.DESTROY,
});

// Optimization 2: Add GSI for available slots (optional)
this.stateTable.addGlobalSecondaryIndex({
  indexName: "AvailableSlotIndex",
  partitionKey: {
    name: "courtDate",
    type: dynamodb.AttributeType.STRING,
  },
  sortKey: {
    name: "availableStartTime",
    type: dynamodb.AttributeType.STRING,
  },
  projectionType: dynamodb.ProjectionType.ALL,
});
```

---

### **Table 3: Notification History (NEW)**

```typescript
// amplify/data/resource.ts
const schema = a.schema({
  NotificationHistory: a.model({
    id: a.id().required(),
    userId: a.id().required(),
    sentAt: a.datetime().required(),
    slotCount: a.integer(),
    courts: a.string().array(),
    deliveryStatus: a.enum(['sent', 'failed', 'bounced']),
    sesMessageId: a.string(),
  })
  .authorization((allow) => [
    allow.owner().to(['read']),  // Read-only for users
  ])
  .secondaryIndexes((index) => [
    index('userId').sortKeys(['sentAt']).queryField('notificationsByUser'),
  ]),
});
```

**Purpose:**
- Audit trail of sent notifications
- User can view notification history in dashboard
- Admin can query failed deliveries

**Cost:**
- ~100 bytes per notification × 10 users × 4 notifications/day = 4KB/day
- With TTL of 90 days: ~360KB total storage = **£0.09/month**

---

## Migration Strategy

### **Phase 1: Add Optimizations to Existing System** (Before Amplify)

**Week 1: Implement Optimization 3 (Parallel Queries)**
```typescript
// lambda/src/notifier.ts
// Change sequential queries to parallel
const queries = user.courts.flatMap(courtId =>
  next7Days.map(date => querySlots(courtId, date))
);
const results = await Promise.all(queries);
```

**Result:** Faster notifications, no schema changes

---

**Week 2: Implement Optimization 4 (Clean Up Schema)**
```typescript
// lambda/types/state.ts
export interface SlotStateRecord {
  courtDate: string;    // PK
  startTime: string;    // SK
  available: boolean;
  spaces: number;
  cost: number;
  ttl: number;
  updatedAt: string;
  // All legacy fields removed
}

// Add helper to parse courtDate
export function parseCourtDate(courtDate: string) {
  const [courtId, date] = courtDate.split("#");
  return { courtId, date };
}
```

**Migration script:**
```bash
# Read all items, rewrite with new schema
aws dynamodb scan --table-name tennis-court-availability-state | \
  jq '.Items[] | {
    courtDate: .courtDate,
    startTime: .startTime,
    available: .available,
    spaces: .spaces,
    cost: .cost,
    ttl: .ttl,
    updatedAt: .updatedAt
  }' | \
  while read item; do
    aws dynamodb put-item --table-name tennis-court-availability-state --item "$item"
  done
```

**Result:** 30% storage and write cost reduction

---

### **Phase 2: Add GSI During Amplify Migration** (Optional)

**When user count > 50:**

**Add GSI to users table:**
```typescript
// amplify/backend.ts
const userTable = backend.data.resources.tables['UserPreferences'];

userTable.addGlobalSecondaryIndex({
  indexName: 'CourtDayIndex',
  partitionKey: { name: 'courtDay', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'hourStart', type: dynamodb.AttributeType.NUMBER },
});
```

**Update user writes to maintain courtDayKeys:**
```typescript
// When user updates courts or dayTimeWindows
const courtDayKeys = user.courts.flatMap(courtId =>
  user.dayTimeWindows.map(window => `${courtId}#${window.day}`)
);

await client.models.UserPreferences.update({
  id: userId,
  courts: newCourts,
  dayTimeWindows: newWindows,
  courtDayKeys,  // Denormalized for GSI
});
```

**Update stream-handler to use GSI:**
```typescript
// lambda/src/stream-handler.ts
const courtDay = `${courtId}#${dayOfWeek}`;
const hour = parseInt(slotStartTime.split(":")[0]);

const users = await docClient.send(
  new QueryCommand({
    TableName: DYNAMODB_TABLE_NAME,
    IndexName: "CourtDayIndex",
    KeyConditionExpression: "courtDay = :courtDay AND hourStart <= :hour",
    FilterExpression: "hourEnd > :hour AND #active = :true",
  })
);
```

**Result:** 10x reduction in Stream Handler RCU cost

---

## Cost Comparison

### **Current System (Unoptimized)**

| Component | RCU/15min | WCU/15min | Monthly Cost |
|-----------|-----------|-----------|--------------|
| Stream Handler (scan) | 50-500 | 0 | £0.03-£0.30 |
| Notifier (queries) | 210 | 0 | £0.13 |
| Worker (writes) | 50 | 735 | £0.03 + £1.84 |
| **Total** | **310-760** | **735** | **£2.03-£2.30** |

---

### **After Optimization 3+4 (Pre-Amplify)**

| Component | RCU/15min | WCU/15min | Monthly Cost | Savings |
|-----------|-----------|-----------|--------------|---------|
| Stream Handler (scan) | 50-500 | 0 | £0.03-£0.30 | £0 |
| Notifier (parallel) | 210 | 0 | £0.13 | £0 (faster, same cost) |
| Worker (smaller items) | 50 | 515 | £0.03 + £1.29 | **£0.55** |
| **Total** | **310-760** | **515** | **£1.45-£1.72** | **£0.58-£0.55** |

---

### **After Optimization 1+3+4 (With GSI, 100 users)**

| Component | RCU/15min | WCU/15min | Monthly Cost | Savings |
|-----------|-----------|-----------|--------------|---------|
| Stream Handler (GSI) | 10 | 0 | £0.01 | **£0.29** |
| Notifier (parallel) | 210 | 0 | £0.13 | £0 |
| Worker (smaller items) | 50 | 515 | £0.03 + £1.29 | £0.55 |
| GSI writes | 0 | 100 | £0.25 | -£0.25 |
| **Total** | **270** | **615** | **£1.71** | **£0.59** |

**Break-even point:** ~30 users (GSI cost < scan cost savings)

---

## Recommendations

### **Immediate Actions (Before Amplify Migration)**

1. ✅ **Implement Optimization 3 (Parallel Queries)** - Week 1
   - Simple code change in `notifier.ts`
   - No schema changes
   - Faster notifications (2s → 200ms)

2. ✅ **Implement Optimization 4 (Clean Schema)** - Week 2
   - Remove legacy fields from `SlotStateRecord`
   - Saves 30% storage and write costs
   - Run migration script on existing data

**Expected savings:** £0.55/month (24% reduction)

---

### **During Amplify Migration**

3. ✅ **Keep state table in CDK** - Don't migrate to Amplify
   - Amplify Gen 3 is for user-facing data (preferences, history)
   - State table is internal (notification engine)
   - CDK gives more control (GSI, streams, TTL)

4. ✅ **Add NotificationHistory table** - In Amplify schema
   - User-facing (dashboard shows history)
   - Amplify handles authorization (users see only their own)
   - 90-day TTL for cost control

---

### **Future Optimizations (When Scaling)**

5. ⏸️ **Add CourtDayIndex GSI** - When users > 50
   - Saves £11/month at 100 users
   - Saves £118/month at 1000 users
   - Requires maintaining denormalized `courtDayKeys`

6. ⏸️ **Add AvailableSlotIndex GSI** - If notifier becomes bottleneck
   - Saves £0.50/month
   - Adds GSI storage cost (~£1.30/month)
   - Only worth it if notifier queries are slow

---

## Summary

### **Data Model Changes**

| Table | Current | Optimized | Amplify Gen 3 |
|-------|---------|-----------|---------------|
| **users** | No indexes | Add CourtDayIndex GSI (optional) | Managed by Amplify, add GSI via CDK |
| **state** | Has legacy fields (200 bytes/item) | Remove legacy (140 bytes/item) | Stay in CDK, not Amplify |
| **history** | Doesn't exist | N/A | NEW: Amplify-managed, with userId GSI |

### **Access Pattern Changes**

| Pattern | Current | Optimized | Improvement |
|---------|---------|-----------|-------------|
| Find users for slot | Full scan (O(n)) | GSI query (O(log n)) | 10-50x faster |
| Query slots for user | Sequential (21 queries) | Parallel (21 queries) | 10x faster latency |
| Write slot state | Individual puts | Same | No change |
| Update preferences | Manual CLI | GraphQL API | User self-service |

### **Cost Impact**

| Scenario | Current | Optimized (3+4) | With GSI (1+3+4) | Savings |
|----------|---------|-----------------|------------------|---------|
| **10 users** | £2.30/mo | £1.72/mo | £1.71/mo | 25% |
| **100 users** | £12.30/mo | £11.72/mo | £1.71/mo | **86%** |
| **1000 users** | £120/mo | £119/mo | £3.50/mo | **97%** |

**Key takeaway:** Optimization 1 (GSI) is critical for scaling past 50 users.

---

## Next Steps

Would you like me to:

1. **Implement Optimization 3+4** in your existing code (before Amplify)?
2. **Create the Amplify Gen 3 schema** with optimized data model?
3. **Write migration scripts** for the schema cleanup?
4. **Show the updated Lambda code** for GSI queries?
5. **Build a cost calculator** for different user counts?

Let me know which you'd like to tackle first!
