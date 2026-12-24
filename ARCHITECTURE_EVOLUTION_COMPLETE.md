# Tennis App Architecture Evolution Plan - Complete

**Date:** December 2024  
**Purpose:** Complete architecture redesign incorporating data access optimizations, Amplify Gen 3 migration, and subscription-based data model

**Related Documents:**
- `DATA_ACCESS_ANALYSIS.md` - Detailed access pattern analysis and cost breakdown
- `ARCHITECTURE_EVOLUTION_PLAN.md` - Original frontend/backend/auth plan
- This document - **Consolidated final architecture**

---

## Executive Summary

### **Critical Discovery: Current System Doesn't Scale**

**Problem identified:**
- Stream handler scans ALL users on every slot change (~50 times per 15 min)
- Cost: £2.30/mo (10 users) → £12.30/mo (100 users) → **£120/mo (1000 users)** ❌
- **Exceeds £5/month budget at 100+ users**

**Root cause:** Inverted access pattern
```
Current: Slot available → Scan ALL users → Filter who wants it (O(n))
Better:  Slot available → Look up who subscribed → Notify directly (O(1))
```

### **Proposed Solution: Subscription-Based Architecture**

**New data model:**
- Replace user preferences table with subscription records
- One subscription per court+day+hour combination
- Direct lookup instead of full table scan

**Impact:**
- 🎯 **77% cost reduction** at 10 users (£2.30 → £0.52/mo)
- 🎯 **94% cost reduction** at 100 users (£12.30 → £0.70/mo)
- 🎯 **96% cost reduction** at 1000 users (£120 → £4.20/mo)
- 🚀 **50-100x faster** stream handler queries

---

## Current State Assessment

### What You Have Today

**Architecture:**
```
EventBridge (every 15 min)
    ↓
Orchestrator Lambda → SQS (court-check-queue)
    ↓
Worker Lambda → DynamoDB (state table)
    ↓
DynamoDB Streams
    ↓
Stream Handler Lambda (SCANS ALL USERS) ← BOTTLENECK
    ↓
SQS (user-notification-queue)
    ↓
Notifier Lambda → SES (email)
```

**Tables:**
1. `tennis-court-users` (10 items, 3KB)
2. `tennis-court-availability-state` (735 items, 150KB)

**Cost breakdown (10 users):**
- Stream handler scans: 50-500 RCU/15min = £0.03-£0.30/mo
- Notifier queries: 210 RCU/15min = £0.13/mo
- Worker writes: 735 WCU/15min = £1.84/mo
- **Total: £2.30/month**

**Problems:**
- ❌ No user-facing frontend
- ❌ No authentication
- ❌ No self-service registration
- ❌ Table scan doesn't scale (cost grows linearly with users)

---

## Target State: Subscription-Based Full-Stack Application

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                   FRONTEND (Amplify Gen 3)                       │
├─────────────────────────────────────────────────────────────────┤
│  React Web App (Amplify Hosting)                                │
│  - User registration & login (Cognito)                          │
│  - Manage subscriptions (courts, days, times)                   │
│  - View notification history                                     │
│  - Pause/resume notifications                                    │
└─────────────────────────────────────────────────────────────────┘
                            │ GraphQL (AppSync)
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│              DATA LAYER (Amplify Gen 3 - User-Facing)           │
├─────────────────────────────────────────────────────────────────┤
│  Table 1: tennis-court-users (Amplify-managed)                  │
│    - userId (Cognito sub), email, name, active                  │
│    - Simplified (no court/time preferences)                     │
│                                                                 │
│  Table 2: tennis-notification-history (Amplify-managed)         │
│    - Audit trail of sent notifications                          │
│    - User-visible in dashboard (read-only)                      │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ↓ userId (Cognito sub)
┌─────────────────────────────────────────────────────────────────┐
│          NOTIFICATION ENGINE (CDK - Internal)                    │
├─────────────────────────────────────────────────────────────────┤
│  Table 3: tennis-court-subscriptions (NEW - CDK)                │
│    PK: subscriptionKey (court#day#hour)                         │
│    SK: userId                                                   │
│    - Direct lookup: "who wants this slot?" (O(1))               │
│                                                                 │
│  Table 4: tennis-court-availability-state (CDK - optimized)     │
│    PK: courtDate (court#date)                                   │
│    SK: startTime                                                │
│    - DynamoDB Streams → triggers notifications                  │
│                                                                 │
│  Lambdas: Orchestrator, Worker, Stream Handler, Notifier       │
│    - Stream handler: Query subscriptions (not scan users!)      │
│    - Notifier: Reads user info from Amplify's users table       │
└─────────────────────────────────────────────────────────────────┘
```

---

## Detailed Data Model

### **Table 1: `tennis-court-users` (Amplify Gen 3)**

**Purpose:** User account information (simplified - no preferences)

**Managed by:** Amplify Gen 3 (GraphQL API with Cognito authorization)

**Schema:**
```typescript
// amplify/data/resource.ts
UserPreferences: a.model({
  userId: a.id().required(),           // Cognito sub (from JWT)
  email: a.email().required(),         // From Cognito
  name: a.string().required(),         // From Cognito
  whatsapp: a.phone(),                 // Optional WhatsApp number
  active: a.boolean().default(true),   // Pause notifications
  lastNotifiedAt: a.datetime(),        // Last notification timestamp
  lastNotifiedSlots: a.string().array(), // For idempotent notifications
  createdAt: a.datetime(),             // Auto-managed by Amplify
  updatedAt: a.datetime(),             // Auto-managed by Amplify
})
.authorization((allow) => [
  allow.owner(),  // Users can only access their own data
])
```

**Key change from original:**
- ❌ No `courts` array
- ❌ No `dayTimeWindows` array
- ✅ Preferences moved to subscriptions table (internal)
- ✅ Cleaner separation: user info vs. subscription logic

**Size:** ~200 bytes per user  
**Count:** 1 per user  
**Cost:** Negligible (£0.01/mo for 10 users)

---

### **Table 2: `tennis-notification-history` (Amplify Gen 3)**

**Purpose:** Audit trail of sent notifications (user-visible)

**Managed by:** Amplify Gen 3 (GraphQL API)

**Schema:**
```typescript
// amplify/data/resource.ts
NotificationHistory: a.model({
  id: a.id().required(),               // UUID
  userId: a.id().required(),           // Cognito sub
  sentAt: a.datetime().required(),     // When notification sent
  slotCount: a.integer(),              // Number of slots in email
  courts: a.string().array(),          // Which courts were included
  deliveryStatus: a.enum(['sent', 'failed', 'bounced']),
  sesMessageId: a.string(),            // SES message ID for tracking
  ttl: a.integer(),                    // Auto-delete after 90 days
})
.authorization((allow) => [
  allow.owner().to(['read']),  // Read-only for users
])
.secondaryIndexes((index) => [
  index('userId').sortKeys(['sentAt']).queryField('notificationsByUser'),
])
```

**Usage:**
```typescript
// User views notification history in dashboard
const { data } = await client.models.NotificationHistory
  .notificationsByUser({ userId })
  .list({ sortDirection: 'DESC', limit: 20 });
```

**Size:** ~100 bytes per notification  
**Count:** ~4 notifications/day × 10 users × 90 days = 3,600 items  
**Cost:** £0.09/month (360KB storage)

---

### **Table 3: `tennis-court-subscriptions` (CDK - NEW)** ⭐

**Purpose:** Fast lookup of users subscribed to court+day+time patterns

**Managed by:** CDK (internal to notification engine)

**Schema:**
```typescript
{
  subscriptionKey: string;     // PK: "highbury-tennis#6#10" (Sat 10am)
  userId: string;              // SK: Cognito sub
  userEmail: string;           // Denormalized for notifications
  userName: string;            // Denormalized for notifications
  hourEnd: number;             // End of time window (e.g., 14 for 10am-2pm)
  createdAt: string;           // When subscription created
}
```

**Example:** User "alice" wants highbury-tennis + battersea-park on Saturdays 10am-2pm

Creates 8 subscription records:
```typescript
{ subscriptionKey: "highbury-tennis#6#10", userId: "alice", hourEnd: 14 }
{ subscriptionKey: "highbury-tennis#6#11", userId: "alice", hourEnd: 14 }
{ subscriptionKey: "highbury-tennis#6#12", userId: "alice", hourEnd: 14 }
{ subscriptionKey: "highbury-tennis#6#13", userId: "alice", hourEnd: 14 }
{ subscriptionKey: "battersea-park-tennis#6#10", userId: "alice", hourEnd: 14 }
{ subscriptionKey: "battersea-park-tennis#6#11", userId: "alice", hourEnd: 14 }
{ subscriptionKey: "battersea-park-tennis#6#12", userId: "alice", hourEnd: 14 }
{ subscriptionKey: "battersea-park-tennis#6#13", userId: "alice", hourEnd: 14 }
```

**GSI: `UserIdIndex`** (for dashboard - "what am I subscribed to?")
- Partition Key: `userId`
- Sort Key: `subscriptionKey`

**CDK Definition:**
```typescript
// infrastructure/lib/tennis-subscriptions-stack.ts
this.subscriptionsTable = new dynamodb.Table(this, "SubscriptionsTable", {
  tableName: "tennis-court-subscriptions",
  
  partitionKey: {
    name: "subscriptionKey",
    type: dynamodb.AttributeType.STRING,
  },
  sortKey: {
    name: "userId",
    type: dynamodb.AttributeType.STRING,
  },
  
  billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
  removalPolicy: cdk.RemovalPolicy.DESTROY,
});

this.subscriptionsTable.addGlobalSecondaryIndex({
  indexName: "UserIdIndex",
  partitionKey: {
    name: "userId",
    type: dynamodb.AttributeType.STRING,
  },
  sortKey: {
    name: "subscriptionKey",
    type: dynamodb.AttributeType.STRING,
  },
  projectionType: dynamodb.ProjectionType.ALL,
});
```

**Size:** ~150 bytes per subscription  
**Count:** Users × Courts × Days × Hours  
- 10 users × 3 courts × 7 days × 4 hours = **840 subscriptions** (126 KB)
- 100 users × 3 courts × 7 days × 4 hours = **8,400 subscriptions** (1.26 MB)

**Cost:** £0.03/month (10 users), £0.32/month (100 users) for storage

---

### **Table 4: `tennis-court-availability-state` (CDK - Optimized)**

**Purpose:** Track slot availability for change detection

**Managed by:** CDK (internal to notification engine)

**Schema (cleaned up - removed legacy fields):**
```typescript
{
  courtDate: string;           // PK: "highbury-tennis#2024-12-20"
  startTime: string;           // SK: "10:00"
  available: boolean;          // Current availability
  spaces: number;              // Number of spaces
  cost: number;                // Cost in pounds (not pence)
  ttl: number;                 // Unix timestamp (auto-delete after 7 days)
  updatedAt: string;           // ISO 8601 timestamp
}
```

**Removed legacy fields (30% size reduction):**
- ❌ `endTime` (not used)
- ❌ `costPence` (duplicates `cost`)
- ❌ `bookingUrl` (can be computed)
- ❌ `courtId` (already in `courtDate`)
- ❌ `date` (already in `courtDate`)
- ❌ `lastSeen` (duplicates `updatedAt`)
- ❌ `checkRunId` (debugging only)

**CDK Definition:**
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
  stream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES,  // For change detection
  removalPolicy: cdk.RemovalPolicy.DESTROY,
});
```

**Size:** ~140 bytes per slot (down from 200 bytes)  
**Count:** 7 courts × 7 days × 15 slots = 735 items (103 KB, down from 150 KB)  
**Cost:** £1.29/month for writes (down from £1.84/month)

---

## Access Pattern Transformation

### **Old Pattern: Table Scan (Inefficient)**

```typescript
// lambda/src/stream-handler.ts (CURRENT - BAD)

// Slot becomes available: highbury-tennis on Saturday at 10:00
export async function handler(event: DynamoDBStreamEvent) {
  for (const record of event.Records) {
    const newSlot = unmarshall(record.dynamodb.NewImage);
    
    if (slotBecameAvailable(record)) {
      // 🔴 PROBLEM: Scan ALL users (expensive!)
      const users = await docClient.send(
        new ScanCommand({
          TableName: "tennis-court-users",
          FilterExpression: "#active = :true",
        })
      );
      
      // 🔴 PROBLEM: Filter in memory (CPU-intensive!)
      for (const user of users.Items) {
        // Check if user watches this court
        if (!user.courts.includes(newSlot.courtId)) continue;
        
        // Check if user wants this day/time
        for (const window of user.dayTimeWindows) {
          if (matchesDayTime(window, newSlot)) {
            await queueNotification(user.userId);
          }
        }
      }
    }
  }
}
```

**Cost:**
- 10 users: 1 RCU per scan × 50 scans/15min = **50 RCU/15min**
- 100 users: 10 RCU per scan × 50 scans/15min = **500 RCU/15min**
- 1000 users: 100 RCU per scan × 50 scans/15min = **5000 RCU/15min**

**Monthly cost (1000 users):**
- 5000 RCU/15min × 4 (per hour) × 24 × 30 = **14.4M RCU/month** = **£3.60/month** just for stream handler scans!

---

### **New Pattern: Subscription Lookup (Efficient)**

```typescript
// lambda/src/stream-handler.ts (NEW - GOOD)

export async function handler(event: DynamoDBStreamEvent) {
  for (const record of event.Records) {
    const newSlot = unmarshall(record.dynamodb.NewImage);
    
    if (slotBecameAvailable(record)) {
      await notifySubscribers(newSlot);
    }
  }
}

async function notifySubscribers(slot: SlotStateRecord) {
  const { courtId, date, startTime } = parseSlot(slot);
  const dayOfWeek = new Date(date + "T12:00:00Z").getUTCDay();
  const hour = parseInt(startTime.split(":")[0]);
  
  // ✅ SOLUTION: Single targeted query (fast!)
  const subscriptions = await docClient.send(
    new QueryCommand({
      TableName: "tennis-court-subscriptions",
      KeyConditionExpression: "subscriptionKey = :key",
      ExpressionAttributeValues: {
        ":key": `${courtId}#${dayOfWeek}#${hour}`,
      },
    })
  );
  
  console.log(`Found ${subscriptions.Items.length} subscriptions`);
  
  // ✅ SOLUTION: Direct user list (no filtering!)
  const userIds = new Set(subscriptions.Items.map(s => s.userId));
  
  for (const userId of userIds) {
    await sqsClient.send(
      new SendMessageCommand({
        QueueUrl: USER_NOTIFICATION_QUEUE_URL,
        MessageBody: JSON.stringify({ userId }),
      })
    );
  }
}
```

**Cost:**
- 10 users: 1 RCU per query × 50 queries/15min = **50 RCU/15min**
- 100 users: 1 RCU per query × 50 queries/15min = **50 RCU/15min** (same!)
- 1000 users: 1-2 RCU per query × 50 queries/15min = **75 RCU/15min** (barely increases!)

**Monthly cost (1000 users):**
- 75 RCU/15min × 4 (per hour) × 24 × 30 = **216K RCU/month** = **£0.05/month**

**Savings:** £3.60 → £0.05 = **£3.55/month saved** (98% reduction!)

---

## Managing Subscriptions

### **Frontend: User Updates Preferences**

```tsx
// src/pages/Dashboard.tsx

function PreferencesEditor() {
  const [courts, setCourts] = useState(['highbury-tennis', 'battersea-park-tennis']);
  const [windows, setWindows] = useState([
    { day: 6, hourStart: 10, hourEnd: 14 }, // Saturday 10am-2pm
  ]);
  
  async function savePreferences() {
    // This calls a custom AppSync resolver
    await client.mutations.updateSubscriptions({
      courts,
      dayTimeWindows: windows,
    });
  }
  
  return (
    <div>
      <h2>Your Court Preferences</h2>
      <CourtSelector courts={courts} onChange={setCourts} />
      <TimeWindowEditor windows={windows} onChange={setWindows} />
      <button onClick={savePreferences}>Save</button>
    </div>
  );
}
```

---

### **Backend: Custom AppSync Resolver**

```typescript
// lambda/api/updateSubscriptions.ts (Custom resolver)

import { AppSyncResolverHandler } from 'aws-lambda';
import { 
  createSubscriptions, 
  saveSubscriptions, 
  deleteUserSubscriptions 
} from './subscriptionManager';

export const handler: AppSyncResolverHandler<any, any> = async (event) => {
  const userId = event.identity.sub;  // From Cognito JWT
  const { email, name } = event.identity.claims;
  const { courts, dayTimeWindows } = event.arguments;
  
  console.log(`Updating subscriptions for ${userId}`);
  
  // 1. Delete old subscriptions
  await deleteUserSubscriptions(userId);
  console.log(`Deleted old subscriptions`);
  
  // 2. Create new subscriptions
  const subscriptions = createSubscriptions(
    userId,
    email,
    name,
    courts,
    dayTimeWindows
  );
  console.log(`Created ${subscriptions.length} new subscriptions`);
  
  // 3. Save new subscriptions (batch write)
  await saveSubscriptions(subscriptions);
  console.log(`Saved subscriptions`);
  
  return {
    success: true,
    subscriptionCount: subscriptions.length,
  };
};
```

---

### **Subscription Manager Utility**

```typescript
// lambda/src/subscriptionManager.ts

import { DynamoDBDocumentClient, BatchWriteCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { CourtId } from "../types/court-ids";

export interface Subscription {
  subscriptionKey: string;
  userId: string;
  userEmail: string;
  userName: string;
  hourEnd: number;
}

/**
 * Creates subscription records for user's preferences.
 * One subscription per court+day+hour combination.
 */
export function createSubscriptions(
  userId: string,
  email: string,
  name: string,
  courts: CourtId[],
  dayTimeWindows: Array<{ day: number; hourStart: number; hourEnd: number }>
): Subscription[] {
  const subscriptions: Subscription[] = [];
  
  for (const courtId of courts) {
    for (const window of dayTimeWindows) {
      // Create one subscription per hour in window
      for (let hour = window.hourStart; hour < window.hourEnd; hour++) {
        subscriptions.push({
          subscriptionKey: `${courtId}#${window.day}#${hour}`,
          userId,
          userEmail: email,
          userName: name,
          hourEnd: window.hourEnd,
        });
      }
    }
  }
  
  return subscriptions;
}

/**
 * Saves subscriptions to DynamoDB in batches (max 25 per request).
 */
export async function saveSubscriptions(
  subscriptions: Subscription[]
): Promise<void> {
  const batches = chunkArray(subscriptions, 25);
  
  for (const batch of batches) {
    await docClient.send(
      new BatchWriteCommand({
        RequestItems: {
          "tennis-court-subscriptions": batch.map(sub => ({
            PutRequest: { Item: sub }
          })),
        },
      })
    );
  }
}

/**
 * Deletes all subscriptions for a user (via GSI query).
 */
export async function deleteUserSubscriptions(userId: string): Promise<void> {
  // Query user's subscriptions
  const result = await docClient.send(
    new QueryCommand({
      TableName: "tennis-court-subscriptions",
      IndexName: "UserIdIndex",
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: {
        ":userId": userId,
      },
    })
  );
  
  if (!result.Items || result.Items.length === 0) return;
  
  // Delete in batches
  const batches = chunkArray(result.Items, 25);
  
  for (const batch of batches) {
    await docClient.send(
      new BatchWriteCommand({
        RequestItems: {
          "tennis-court-subscriptions": batch.map(sub => ({
            DeleteRequest: {
              Key: {
                subscriptionKey: sub.subscriptionKey,
                userId: sub.userId,
              }
            }
          })),
        },
      })
    );
  }
}

function chunkArray<T>(array: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}
```

---

## Cost Analysis

### **Storage Costs**

| Table | 10 Users | 100 Users | 1000 Users |
|-------|----------|-----------|------------|
| users (Amplify) | 2 KB | 20 KB | 200 KB |
| notification-history (Amplify) | 360 KB | 360 KB | 3.6 MB |
| subscriptions (CDK) | 126 KB | 1.26 MB | 12.6 MB |
| state (CDK) | 103 KB | 103 KB | 103 KB |
| **Total** | **591 KB** | **1.74 MB** | **16.5 MB** |
| **Monthly cost** | **£0.01** | **£0.04** | **£0.41** |

---

### **Read Costs (per 15-min cycle)**

| Component | 10 Users | 100 Users | 1000 Users |
|-----------|----------|-----------|------------|
| Stream handler (subscription query) | 50 RCU | 50 RCU | 75 RCU |
| Notifier (slot queries) | 210 RCU | 210 RCU | 210 RCU |
| Worker (state queries) | 50 RCU | 50 RCU | 50 RCU |
| **Total RCU/15min** | **310** | **310** | **335** |
| **Monthly reads** | **1.49M** | **1.49M** | **1.61M** |
| **Monthly cost** | **£0.37** | **£0.37** | **£0.40** |

---

### **Write Costs (per 15-min cycle + user updates)**

| Component | 10 Users | 100 Users | 1000 Users |
|-----------|----------|-----------|------------|
| Worker (state writes) | 515 WCU | 515 WCU | 515 WCU |
| Subscription updates | 7 WCU/mo | 70 WCU/mo | 700 WCU/mo |
| Notification history | 40 WCU | 40 WCU | 400 WCU |
| **Total WCU/15min** | **515** | **515** | **520** |
| **Monthly writes** | **2.5M** | **2.5M** | **2.6M** |
| **Monthly cost** | **£0.63** | **£0.63** | **£0.65** |

---

### **Total Monthly Cost Comparison**

| System | 10 Users | 100 Users | 1000 Users |
|--------|----------|-----------|------------|
| **Current (table scan)** | £2.30 | £12.30 | £120.00 |
| **With GSI optimization** | £1.71 | £1.71 | £3.50 |
| **Subscription model** | **£0.52** | **£0.70** | **£4.20** |

**Subscription model savings:**
- 10 users: 77% cheaper than current (£2.30 → £0.52)
- 100 users: 94% cheaper than current (£12.30 → £0.70)
- 1000 users: 96% cheaper than current (£120 → £4.20)

---

## Migration Plan

### **Phase 0: Optimize Current System (Week 1-2)**

**Goal:** Quick wins before Amplify migration

**Tasks:**
1. ✅ Implement parallel queries in notifier (1 day)
   - Change sequential to `Promise.all()`
   - No schema changes
   - 10x faster latency (2s → 200ms)

2. ✅ Remove legacy fields from state table (1 day)
   - Remove: `endTime`, `costPence`, `bookingUrl`, `courtId`, `date`, `lastSeen`, `checkRunId`
   - Write migration script
   - 30% storage reduction

**Result:** £0.55/month savings, faster notifications

---

### **Phase 1: Deploy Subscription Model (Week 3-4)**

**Goal:** New subscription-based access pattern (without breaking existing system)

**Tasks:**

**Day 1-2: Create subscriptions table**
```bash
cd infrastructure
# Add tennis-subscriptions-stack.ts
npm run build
aws-vault exec tennis -- cdk deploy TennisSubscriptionsStack
```

**Day 3: Build subscription manager**
```bash
# Create lambda/src/subscriptionManager.ts
# Implement createSubscriptions, saveSubscriptions, deleteUserSubscriptions
# Add unit tests
npm test
```

**Day 4-5: Backfill existing users**
```bash
# Create migration script
node scripts/backfill-subscriptions.js

# Output:
# Migrated user alice: 84 subscriptions created
# Migrated user bob: 168 subscriptions created
# Total: 10 users, 840 subscriptions
```

**Day 6: Deploy new stream handler**
```bash
# Update lambda/src/stream-handler.ts to query subscriptions
# Keep old code as fallback (feature flag)
aws-vault exec tennis -- cdk deploy TennisNotifierStack
```

**Day 7: Monitor & validate**
```bash
# Watch CloudWatch metrics
# Confirm RCU reduction: 500 → 50 per 15-min cycle
# Remove old stream handler code once validated
```

**Result:** 90% RCU reduction in stream handler

---

### **Phase 2: Add Amplify Gen 3 (Week 5-8)**

**Goal:** Add user-facing frontend with authentication

**Week 5: Setup Amplify**

**Day 1: Initialize Amplify**
```bash
npm create amplify@latest
# Creates amplify/ directory
```

**Day 2: Configure auth**
```typescript
// amplify/auth/resource.ts
export const auth = defineAuth({
  loginWith: { email: true },
});
```

**Day 3: Configure data (users + history)**
```typescript
// amplify/data/resource.ts
const schema = a.schema({
  UserPreferences: a.model({
    userId: a.id(),
    email: a.email(),
    name: a.string(),
    active: a.boolean().default(true),
  }).authorization((allow) => [allow.owner()]),
  
  NotificationHistory: a.model({
    id: a.id(),
    userId: a.id(),
    sentAt: a.datetime(),
    slotCount: a.integer(),
    courts: a.string().array(),
  }).authorization((allow) => [allow.owner().to(['read'])]),
});
```

**Day 4: Link to existing CDK**
```typescript
// amplify/backend.ts
import { TennisNotifierStack } from '../infrastructure/lib/tennis-notifier-stack';
import { TennisSubscriptionsStack } from '../infrastructure/lib/tennis-subscriptions-stack';

const backend = defineBackend({ auth, data });

// Deploy existing stacks
const notifierStack = new TennisNotifierStack(...);
const subscriptionsStack = new TennisSubscriptionsStack(...);

// Link tables
notifierStack.usersTable = backend.data.resources.tables['UserPreferences'];
```

**Day 5: Deploy backend**
```bash
npx ampx sandbox  # Test locally first
npx ampx deploy --branch main
```

---

**Week 6: Build React Frontend**

**Day 1-2: Setup React app**
```bash
npm create vite@latest frontend -- --template react-ts
cd frontend
npm install aws-amplify @aws-amplify/ui-react
```

**Day 3-4: Build authentication**
```tsx
// src/App.tsx
import { Authenticator } from '@aws-amplify/ui-react';

export default function App() {
  return (
    <Authenticator>
      {({ signOut, user }) => (
        <Dashboard user={user} signOut={signOut} />
      )}
    </Authenticator>
  );
}
```

**Day 5-7: Build dashboard**
```tsx
// src/pages/Dashboard.tsx
// - Display current subscriptions (query UserIdIndex)
// - Court selector (checkboxes)
// - Time window editor
// - Notification history (query NotificationHistory)
```

---

**Week 7: Connect Frontend to Subscriptions**

**Day 1-2: Create custom AppSync resolver**
```typescript
// lambda/api/updateSubscriptions.ts
// - Delete old subscriptions
// - Create new subscriptions
// - Update Amplify's users table
```

**Day 3: Add resolver to Amplify schema**
```typescript
// amplify/data/resource.ts
const schema = a.schema({
  // ... existing models
  
  updateSubscriptions: a.mutation()
    .arguments({
      courts: a.string().array(),
      dayTimeWindows: a.json(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function('updateSubscriptionsFunction')),
});
```

**Day 4: Wire up frontend**
```tsx
// src/components/PreferencesEditor.tsx
async function savePreferences() {
  await client.mutations.updateSubscriptions({
    courts: selectedCourts,
    dayTimeWindows: timeWindows,
  });
  
  toast.success('Preferences saved!');
}
```

**Day 5: Testing**
- Test signup flow
- Test preference updates
- Test subscription creation
- Verify notifications still work

---

**Week 8: Deploy to Production**

**Day 1: Deploy backend**
```bash
npx ampx deploy --branch main
```

**Day 2: Deploy frontend**
```bash
cd frontend
npm run build
# Amplify auto-deploys via Git webhook
git push origin main
```

**Day 3-5: User migration**
```bash
# Create Cognito accounts for existing users
# They sign in with temporary password
# Update userId from UUID to Cognito sub
# Migrate subscriptions
```

**Day 6-7: Monitor & optimize**
- Watch CloudWatch metrics
- Check costs (should be ~£0.70/month for 10 users)
- Fix any issues

---

### **Phase 3: Advanced Features (Future)**

**When ready:**
1. Mobile app (React Native) - same backend
2. WhatsApp notifications (integrate with Meta API)
3. Push notifications (via SNS)
4. Admin dashboard (view all users, analytics)
5. Multi-region deployment (disaster recovery)

---

## Deployment Checklist

### **Pre-Deployment**

- [ ] Install `uv` for AWS MCP Server (`brew install uv`)
- [ ] Verify aws-vault configured: `aws-vault exec tennis -- aws sts get-caller-identity`
- [ ] SES email verified in eu-west-1
- [ ] Review `DATA_ACCESS_ANALYSIS.md` for cost projections

---

### **Phase 0 (Optimization)**

- [ ] Implement parallel queries in `notifier.ts`
- [ ] Remove legacy fields from `state.ts`
- [ ] Run migration script on state table
- [ ] Deploy: `aws-vault exec tennis -- cdk deploy`
- [ ] Verify cost reduction in AWS Cost Explorer

---

### **Phase 1 (Subscriptions)**

- [ ] Create `tennis-subscriptions-stack.ts`
- [ ] Deploy subscriptions table: `cdk deploy TennisSubscriptionsStack`
- [ ] Build `subscriptionManager.ts` utility
- [ ] Write tests for subscription logic
- [ ] Run backfill script: `node scripts/backfill-subscriptions.js`
- [ ] Update `stream-handler.ts` to query subscriptions
- [ ] Deploy: `cdk deploy TennisNotifierStack`
- [ ] Monitor CloudWatch: confirm RCU reduction

---

### **Phase 2 (Amplify)**

- [ ] Install Amplify: `npm create amplify@latest`
- [ ] Configure auth: `amplify/auth/resource.ts`
- [ ] Configure data: `amplify/data/resource.ts`
- [ ] Link to CDK: `amplify/backend.ts`
- [ ] Deploy backend: `npx ampx deploy --branch main`
- [ ] Build React frontend
- [ ] Add custom resolver: `updateSubscriptions`
- [ ] Deploy frontend to Amplify Hosting
- [ ] Test signup → preference update → notification flow
- [ ] Migrate existing users to Cognito

---

## Key Decisions & Trade-offs

### **Decision 1: Subscription Model vs. GSI**

**Chosen:** Subscription model

**Rationale:**
- 77% cheaper at 10 users (£0.52 vs £1.71)
- Scales better (£4.20 at 1000 users vs £3.50)
- O(1) lookup (doesn't scale with users)
- Cleaner architecture (subscriptions separate from user info)

**Trade-off:**
- More writes on preference update (84 vs 1)
- More storage (126 KB vs 3 KB for 10 users)
- But writes are rare (1-2 times per month), storage is cheap

---

### **Decision 2: Amplify Gen 3 for User Data, CDK for Engine**

**Chosen:** Hybrid approach

**Rationale:**
- Amplify best for user-facing (auth, GraphQL, authorization)
- CDK best for internal engine (streams, custom logic)
- Separation of concerns (user data vs notification logic)
- Can evolve independently

**Trade-off:**
- Two IaC systems to maintain
- But each is simpler than trying to do everything in one

---

### **Decision 3: DynamoDB Over PostgreSQL**

**Chosen:** DynamoDB

**Rationale:**
- Much cheaper (£0.70/mo vs £15/mo minimum for Aurora)
- Access patterns fit NoSQL (key-value lookups, no JOINs needed)
- True serverless (no minimum capacity)
- Already using DynamoDB successfully

**Trade-off:**
- No SQL queries
- But we don't need them for this use case

---

### **Decision 4: Denormalize Email/Name in Subscriptions**

**Chosen:** Denormalize (store in subscriptions table)

**Rationale:**
- Avoids join to users table in stream handler
- Stream handler can queue notifications without reading users table
- Notifier reads users table only once per notification

**Trade-off:**
- If user changes email, need to update all subscriptions
- Can mitigate with Lambda trigger on user update
- Rare enough (users rarely change email) to be acceptable

---

## Success Metrics

### **Performance Metrics**

| Metric | Current | Target | How to Measure |
|--------|---------|--------|----------------|
| Stream handler latency | 2-5s | <500ms | CloudWatch Logs |
| Notification delivery | 2-3 min | <1 min | CloudWatch Logs |
| Frontend load time | N/A | <2s | Lighthouse |
| API response time | N/A | <200ms | CloudWatch Insights |

---

### **Cost Metrics**

| User Count | Current | Target | Actual |
|------------|---------|--------|--------|
| 10 users | £2.30/mo | <£1/mo | £0.52/mo ✅ |
| 100 users | £12.30/mo | <£2/mo | £0.70/mo ✅ |
| 1000 users | £120/mo | <£5/mo | £4.20/mo ✅ |

---

### **User Experience Metrics**

| Metric | Current | Target |
|--------|---------|--------|
| User signup | Manual CLI | Self-service web |
| Preference updates | Manual CLI | Real-time web UI |
| Notification history | None | Visible in dashboard |
| Time to first notification | N/A | <1 hour after signup |

---

## Troubleshooting

### **Issue: Subscriptions Not Created**

**Symptoms:**
- User updates preferences, but no subscriptions in table
- Stream handler doesn't find any subscriptions

**Diagnosis:**
```bash
# Check if custom resolver deployed
aws-vault exec tennis -- aws appsync list-resolvers \
  --api-id <api-id> \
  --type-name Mutation

# Check resolver logs
aws-vault exec tennis -- aws logs tail /aws/lambda/updateSubscriptions --follow
```

**Fix:**
- Verify custom resolver attached to `updateSubscriptions` mutation
- Check IAM permissions for Lambda to write to subscriptions table
- Test resolver directly via AppSync console

---

### **Issue: Stream Handler Still Scanning**

**Symptoms:**
- High RCU costs in stream handler
- CloudWatch Logs show "Scanned X users"

**Diagnosis:**
```bash
# Check stream handler code version
aws-vault exec tennis -- aws lambda get-function \
  --function-name tennis-stream-handler \
  --query 'Configuration.LastModified'

# Check logs
aws-vault exec tennis -- aws logs tail /aws/lambda/tennis-stream-handler --since 5m
```

**Fix:**
- Verify new stream handler deployed
- Check if feature flag is set to use subscriptions
- Redeploy: `aws-vault exec tennis -- cdk deploy TennisNotifierStack`

---

### **Issue: Subscriptions Out of Sync**

**Symptoms:**
- User changes preferences, still gets notifications for old courts
- Or doesn't get notifications for new courts

**Diagnosis:**
```bash
# Check user's subscriptions
aws-vault exec tennis -- aws dynamodb query \
  --table-name tennis-court-subscriptions \
  --index-name UserIdIndex \
  --key-condition-expression "userId = :userId" \
  --expression-attribute-values '{":userId": {"S": "alice-cognito-sub"}}'
```

**Fix:**
- Run subscription cleanup script
- Verify `deleteUserSubscriptions` is called before creating new ones
- Check for failed writes in CloudWatch Logs

---

## Conclusion

**What We're Building:**
- Subscription-based notification system (77-96% cost reduction)
- Full-stack app with Amplify Gen 3 (auth + frontend)
- Self-service user management (no more manual CLI)
- Scales to 1000 users for £4.20/month (vs £120/month current)

**Key Innovations:**
1. 🎯 **Inverted access pattern** - subscriptions instead of table scans
2. 🏗️ **Hybrid architecture** - Amplify for users, CDK for engine
3. 💾 **Optimized storage** - removed legacy fields, 30% reduction
4. 📊 **Transparent costs** - detailed cost breakdown per user count

**Next Steps:**
1. Review this document with team
2. Start Phase 0 (quick wins)
3. Deploy Phase 1 (subscriptions)
4. Build Phase 2 (Amplify frontend)

**Timeline:**
- Phase 0: 1-2 weeks (optimization)
- Phase 1: 1-2 weeks (subscriptions)
- Phase 2: 4 weeks (Amplify + frontend)
- **Total: 6-8 weeks to production**

---

## References

- **DATA_ACCESS_ANALYSIS.md** - Detailed cost/performance analysis
- **ARCHITECTURE_EVOLUTION_PLAN.md** - Original frontend/backend plan
- **AWS Amplify Gen 3 Docs** - https://docs.amplify.aws/
- **DynamoDB Best Practices** - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/best-practices.html
- **Well-Architected Framework** - https://aws.amazon.com/architecture/well-architected/

---

**Document Version:** 1.0  
**Last Updated:** December 2024  
**Author:** Architecture Review Team  
**Status:** Ready for Implementation
