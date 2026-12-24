# Tennis App - Amplify Gen 3 Architecture Walkthrough

**Purpose:** Detailed explanation of each component and how they work together  
**Date:** December 2024

---

## Overview: The Big Picture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              USER JOURNEY                                │
└─────────────────────────────────────────────────────────────────────────┘

1. User signs up → Cognito creates account
2. User sets preferences → Frontend calls GraphQL mutation
3. GraphQL mutation → Lambda creates subscription records
4. EventBridge cron triggers orchestrator every 15 min
5. Orchestrator → Sends court IDs to SQS queue
6. Worker Lambdas → Fetch availability from Better.org.uk API
7. Worker → Writes slots to CourtAvailability table
8. DynamoDB Stream → Detects when slot becomes available
9. Stream Handler → Queries subscriptions table (who wants this?)
10. Stream Handler → Sends userIds to notification queue
11. Notifier Lambda → Reads user preferences, sends email via SES
12. User receives email → Books court!

```

---

## Part 1: Authentication & User Management

### **1.1 Cognito User Pool**

**What it does:** Manages user accounts (sign up, login, password reset)

**Configuration:**
```typescript
// amplify/auth/resource.ts
export const auth = defineAuth({
  loginWith: {
    email: true,  // Email as username
  },
  
  userAttributes: {
    email: { required: true, mutable: false },
    name: { required: true, mutable: true },
    phoneNumber: { required: false, mutable: true },
  },
  
  password: {
    minLength: 8,
    requireLowercase: true,
    requireUppercase: true,
    requireNumbers: true,
    requireSymbols: false,
  },
});
```

**What Amplify creates automatically:**
- Cognito User Pool
- App Client ID
- Hosted UI for login (optional)
- JWT token issuance

**User identity flow:**
```
User → Email + Password → Cognito
Cognito → Returns JWT tokens (ID token, Access token, Refresh token)
Frontend → Stores tokens in localStorage
Every API call → Sends ID token in Authorization header
AppSync → Validates token, extracts userId (Cognito sub)
```

**Key benefit:** `userId` is now Cognito sub (consistent across all services), not a random UUID

---

### **1.2 UserPreferences Table**

**What it stores:** User account metadata (NOT court preferences anymore)

**Schema:**
```typescript
UserPreferences: a.model({
  userId: a.id().required(),           // PK: Cognito sub
  email: a.email().required(),         // From Cognito
  name: a.string().required(),
  whatsapp: a.phone(),                 // Optional
  active: a.boolean().default(true),   // Pause notifications
  lastNotifiedAt: a.datetime(),        // Last email sent
  lastNotifiedSlots: a.string().array(), // Deduplication
  createdAt: a.datetime(),
  updatedAt: a.datetime(),
})
.authorization((allow) => [
  allow.owner(),  // User can only access their own record
])
```

**Why it's simplified:**
- ❌ **No more `courts` array** (moved to CourtSubscription table)
- ❌ **No more `dayTimeWindows` array** (moved to CourtSubscription table)
- ✅ Just account metadata and notification state

**Access pattern:**
```
Frontend → GraphQL query → AppSync → DynamoDB
Query: Get my UserPreferences
Filter: userId = <from JWT token>
Cost: 1 RCU (by primary key)
```

---

## Part 2: Subscription Model (The Innovation)

### **2.1 The Problem (Old Architecture)**

**Old table scan approach:**
```
1. Slot becomes available (e.g., Highbury Tennis, Saturday 10am)
2. Stream handler triggers
3. Scan ALL users in UserPreferences table
4. For each user:
   - Check if they watch Highbury Tennis
   - Check if they want Saturday
   - Check if they want 10am-2pm window
5. Queue matching users

Cost: 50-500 RCU per slot change (scales with user count)
Problem: At 1000 users, this costs £120/month!
```

**Why it's expensive:**
- Table scan reads every user record (even users watching different courts)
- In-memory filtering is CPU-intensive
- Scales linearly: O(n) where n = number of users

---

### **2.2 The Solution (Subscription Model)**

**Inverted access pattern:**

Instead of storing preferences on the user:
```
OLD:
User → courts: ['highbury-tennis'] + dayTimeWindows: [{day: 6, hourStart: 10}]
```

Store subscriptions by court+day+hour:
```
NEW:
CourtSubscription:
  subscriptionKey: "highbury-tennis#6#10"  // PK
  userId: "user123"                        // SK
  userEmail: "user@example.com"
  userName: "John Doe"
  hourEnd: 14
```

**The key insight:**
When a slot becomes available, we know EXACTLY which key to query:
```
Slot: Highbury Tennis, Saturday 10am
Key: "highbury-tennis#6#10"

Query CourtSubscription table:
  WHERE subscriptionKey = "highbury-tennis#6#10"

Result: List of users who want THIS EXACT slot
Cost: 1-2 RCU (single query, not scan!)
```

---

### **2.3 CourtSubscription Table**

**Schema:**
```typescript
CourtSubscription: a.model({
  subscriptionKey: a.string().required(),  // PK: "courtId#day#hour"
  userId: a.id().required(),               // SK: Cognito sub
  userEmail: a.email().required(),         // Denormalized for speed
  userName: a.string().required(),         // Denormalized for speed
  hourEnd: a.integer().required(),         // End of time window
  createdAt: a.datetime(),
})
.identifier(['subscriptionKey', 'userId'])  // Composite key
.authorization((allow) => [
  allow.authenticated(),  // Only Lambdas can access
])
.secondaryIndexes((index) => [
  index('userId')
    .sortKeys(['subscriptionKey'])
    .queryField('subscriptionsByUser'),  // For user dashboard
])
```

**Example records:**

User wants:
- Courts: Highbury Tennis, Battersea Park
- Days: Saturday (6), Sunday (0)
- Hours: 10am-2pm (10, 11, 12, 13)

Creates **16 subscription records:**
```
1.  subscriptionKey: "highbury-tennis#6#10",  userId: "user123", hourEnd: 14
2.  subscriptionKey: "highbury-tennis#6#11",  userId: "user123", hourEnd: 14
3.  subscriptionKey: "highbury-tennis#6#12",  userId: "user123", hourEnd: 14
4.  subscriptionKey: "highbury-tennis#6#13",  userId: "user123", hourEnd: 14
5.  subscriptionKey: "highbury-tennis#0#10",  userId: "user123", hourEnd: 14
6.  subscriptionKey: "highbury-tennis#0#11",  userId: "user123", hourEnd: 14
7.  subscriptionKey: "highbury-tennis#0#12",  userId: "user123", hourEnd: 14
8.  subscriptionKey: "highbury-tennis#0#13",  userId: "user123", hourEnd: 14
9.  subscriptionKey: "battersea-park-tennis#6#10", userId: "user123", hourEnd: 14
10. subscriptionKey: "battersea-park-tennis#6#11", userId: "user123", hourEnd: 14
... (16 total)
```

**Why denormalize email/name?**
- Stream handler needs to queue notification
- Avoids second query to UserPreferences table
- Slight storage increase (50 bytes × 16 = 800 bytes per user)
- But saves 1 RCU per notification

---

### **2.4 How Users Update Preferences**

**Frontend:**
```tsx
// User selects preferences
const courts = ['highbury-tennis', 'battersea-park-tennis'];
const windows = [
  { day: 6, hourStart: 10, hourEnd: 14 },  // Saturday 10am-2pm
  { day: 0, hourStart: 10, hourEnd: 14 },  // Sunday 10am-2pm
];

// Call custom mutation
await client.mutations.updateSubscriptions({
  courts,
  dayTimeWindows: JSON.stringify(windows),
});
```

**Backend (Lambda resolver):**
```typescript
// amplify/functions/update-subscriptions/handler.ts
export const handler = async (event: AppSyncEvent) => {
  const userId = event.identity.sub;  // From JWT
  const { email, name } = event.identity.claims;
  const { courts, dayTimeWindows } = event.arguments;
  
  // 1. Delete old subscriptions
  await deleteUserSubscriptions(userId, client);
  
  // 2. Create new subscriptions
  const subscriptions = createSubscriptions(
    userId,
    email,
    name,
    courts,
    JSON.parse(dayTimeWindows)
  );
  
  // 3. Save all subscriptions
  await saveSubscriptions(subscriptions, client);
  
  return { success: true, subscriptionCount: subscriptions.length };
};
```

**Helper function:**
```typescript
// shared/utils/subscriptionManager.ts
export function createSubscriptions(
  userId: string,
  email: string,
  name: string,
  courts: string[],
  windows: Array<{ day: number; hourStart: number; hourEnd: number }>
): Subscription[] {
  const subscriptions: Subscription[] = [];
  
  for (const courtId of courts) {
    for (const window of windows) {
      // Create one subscription per hour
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
```

**Cost:**
- Delete old: 1 query (GSI) + N deletes (where N = old subscription count)
- Create new: M writes (where M = new subscription count)
- Average user: 2 courts × 2 days × 4 hours = 16 subscriptions
- **Total: ~20 WCU per preference update** (£0.000025)

---

## Part 3: Notification Engine

### **3.1 Architecture Overview**

```
EventBridge Cron (every 15 min)
  ↓
Orchestrator Lambda
  ↓
SQS Queue (court-check-queue)
  ↓
Worker Lambda (7 parallel)
  ↓
CourtAvailability Table
  ↓
DynamoDB Stream
  ↓
Stream Handler Lambda
  ↓
SQS Queue (user-notification-queue)
  ↓
Notifier Lambda
  ↓
SES → Email to user
```

---

### **3.2 Orchestrator Lambda**

**Purpose:** Kick off the notification cycle every 15 minutes

**Trigger:** EventBridge cron schedule
```typescript
schedule: {
  expression: 'cron(0,15,30,45 7-23 * * ? *)',  // Every 15 min, 7am-11pm UTC
}
```

**Handler:**
```typescript
export const handler = async () => {
  console.log('Orchestrator started');
  
  const courts = [
    'highbury-tennis',
    'tennis-court-outdoor',
    'tufnell-park-tennis',
    'battersea-park-tennis',
    'wimbledon-park-tennis',
    'hyde-park-tennis',
    'finsbury-park-tennis',
  ];
  
  // Send all court IDs to SQS queue (for parallel processing)
  const entries = courts.map((courtId, index) => ({
    Id: `${courtId}-${Date.now()}-${index}`,
    MessageBody: JSON.stringify({ courtId }),
  }));
  
  await sqsClient.send(
    new SendMessageBatchCommand({
      QueueUrl: process.env.COURT_CHECK_QUEUE_URL!,
      Entries: entries,
    })
  );
  
  console.log(`Queued ${courts.length} courts`);
  return { courtsQueued: courts.length };
};
```

**Why SQS?**
- Parallel processing: 7 Worker Lambdas run concurrently
- Retry mechanism: If worker fails, SQS retries
- Backpressure: If workers are slow, queue buffers messages

---

### **3.3 Worker Lambda**

**Purpose:** Fetch availability from Better.org.uk API for one court

**Trigger:** SQS message from orchestrator

**Handler:**
```typescript
export const handler = async (event: SQSEvent) => {
  for (const record of event.Records) {
    const { courtId } = JSON.parse(record.body);
    console.log(`Processing court: ${courtId}`);
    
    // 1. Fetch availability from Better.org.uk API
    const slots = await fetchAvailability(courtId);
    
    // 2. Write all slots to CourtAvailability table
    for (const slot of slots) {
      await client.models.CourtAvailability.create({
        courtDate: `${courtId}#${slot.date}`,  // PK
        startTime: slot.startTime,             // SK
        available: true,
        spaces: slot.spaces,
        cost: slot.cost,
        ttl: getTTL(slot.date),  // Auto-delete after 7 days
        updatedAt: new Date().toISOString(),
      });
    }
    
    console.log(`Wrote ${slots.length} slots for ${courtId}`);
  }
  
  return { processed: event.Records.length };
};

async function fetchAvailability(courtId: string) {
  // Call Better.org.uk API
  // Parse response
  // Return array of slots
  return [];
}

function getTTL(date: string): number {
  const slotDate = new Date(date);
  slotDate.setDate(slotDate.getDate() + 7);
  return Math.floor(slotDate.getTime() / 1000);
}
```

**What about existing slots?**

If a slot already exists in the table:
- DynamoDB `create()` will **overwrite** it (PutItem behavior)
- Stream will see `MODIFY` event (old image vs new image)
- If `available` changed from `false` → `true`, notification triggers

If a slot disappears from the API:
- It's not written this cycle
- TTL will delete it after 7 days
- For real-time removal, need to query existing slots and mark as unavailable

**Current implementation:** Simplified (always write what API returns)

---

### **3.4 CourtAvailability Table**

**Schema:**
```typescript
CourtAvailability: a.model({
  courtDate: a.string().required(),        // PK: "highbury-tennis#2024-12-20"
  startTime: a.string().required(),        // SK: "10:00"
  available: a.boolean().required(),
  spaces: a.integer().required(),
  cost: a.float().required(),
  ttl: a.integer(),  // Unix timestamp
  updatedAt: a.datetime(),
})
.identifier(['courtDate', 'startTime'])
.authorization((allow) => [
  allow.authenticated(),
])
```

**Example records:**
```
courtDate: "highbury-tennis#2024-12-20", startTime: "10:00", available: true, spaces: 3
courtDate: "highbury-tennis#2024-12-20", startTime: "11:00", available: true, spaces: 1
courtDate: "highbury-tennis#2024-12-20", startTime: "12:00", available: false, spaces: 0
```

**DynamoDB Streams enabled:**
- Stream type: `NEW_AND_OLD_IMAGES`
- Triggers when: INSERT, MODIFY, DELETE
- Stream handler receives both old and new item

---

### **3.5 Stream Handler Lambda (The Magic)**

**Purpose:** Detect when a slot becomes available, find interested users

**Trigger:** DynamoDB Stream from CourtAvailability table

**Handler:**
```typescript
export const handler = async (event: DynamoDBStreamEvent) => {
  console.log('Stream handler started', { recordCount: event.Records.length });
  
  let notificationsQueued = 0;
  
  for (const record of event.Records) {
    if (record.eventName !== 'MODIFY') continue;  // Only care about changes
    
    const oldSlot = unmarshall(record.dynamodb!.OldImage!);
    const newSlot = unmarshall(record.dynamodb!.NewImage!);
    
    // Did this slot become available? (false → true)
    if (oldSlot.available === false && newSlot.available === true) {
      console.log(`Slot became available: ${newSlot.courtDate} ${newSlot.startTime}`);
      
      // Parse slot details
      const { courtId, date, dayOfWeek, hour } = parseSlot(newSlot);
      
      // ✨ THE MAGIC: Query subscriptions table (O(1) lookup!)
      const subscriptionKey = `${courtId}#${dayOfWeek}#${hour}`;
      const subscriptions = await client.models.CourtSubscription
        .listCourtSubscriptionBySubscriptionKeyAndUserId({
          subscriptionKey,
        });
      
      console.log(`Found ${subscriptions.data.length} subscriptions`);
      
      // Queue unique users for notification
      const userIds = new Set(subscriptions.data.map(s => s.userId));
      
      for (const userId of userIds) {
        await sqsClient.send(
          new SendMessageCommand({
            QueueUrl: process.env.USER_NOTIFICATION_QUEUE_URL!,
            MessageBody: JSON.stringify({ userId }),
          })
        );
        notificationsQueued++;
      }
    }
  }
  
  console.log('Stream handler completed', { notificationsQueued });
  return { notificationsQueued };
};

function parseSlot(slot: any) {
  const [courtId, date] = slot.courtDate.split('#');
  const dayOfWeek = new Date(date + 'T12:00:00Z').getUTCDay();
  const hour = parseInt(slot.startTime.split(':')[0]);
  return { courtId, date, dayOfWeek, hour };
}
```

**Cost comparison:**

Old (table scan):
```
Stream handler → Scan UserPreferences table (all users)
Cost: 50-500 RCU per slot change
Scales: O(n) where n = number of users
```

New (subscription query):
```
Stream handler → Query CourtSubscription table (subscriptionKey = "...")
Cost: 1-2 RCU per slot change
Scales: O(1) constant time
```

**Savings:** 25-250x reduction in read costs!

---

### **3.6 Notifier Lambda**

**Purpose:** Send email notification to user

**Trigger:** SQS message from stream handler

**Handler:**
```typescript
export const handler = async (event: SQSEvent) => {
  console.log('Notifier started', { recordCount: event.Records.length });
  
  let emailsSent = 0;
  
  for (const record of event.Records) {
    const { userId } = JSON.parse(record.body);
    console.log(`Processing user: ${userId}`);
    
    // 1. Get user info
    const user = await client.models.UserPreferences.get({ userId });
    if (!user.data || !user.data.active) {
      console.log('User inactive or not found');
      continue;
    }
    
    // 2. Query available slots for this user
    const slots = await getAvailableSlotsForUser(userId);
    
    if (slots.length === 0) {
      console.log('No available slots');
      continue;
    }
    
    // 3. Send email via SES
    await sesClient.send(
      new SendEmailCommand({
        Source: process.env.SES_FROM_EMAIL!,
        Destination: { ToAddresses: [user.data.email] },
        Message: {
          Subject: { Data: `🎾 ${slots.length} tennis courts available!` },
          Body: {
            Html: { Data: buildEmailHtml(user.data.name, slots) },
          },
        },
      })
    );
    
    console.log(`Email sent to ${user.data.email}`);
    emailsSent++;
    
    // 4. Log to notification history
    await client.models.NotificationHistory.create({
      userId,
      sentAt: new Date().toISOString(),
      slotCount: slots.length,
      courts: slots.map(s => s.courtId),
      deliveryStatus: 'sent',
      ttl: getTTL(90),  // Auto-delete after 90 days
    });
  }
  
  console.log('Notifier completed', { emailsSent });
  return { emailsSent };
};

async function getAvailableSlotsForUser(userId: string) {
  // 1. Get user's subscriptions
  const subscriptions = await client.models.CourtSubscription
    .subscriptionsByUser({ userId });
  
  // 2. For each subscription, check if slot is available
  const slots = [];
  for (const sub of subscriptions.data) {
    const [courtId, day, hour] = sub.subscriptionKey.split('#');
    
    // Query CourtAvailability for this court/day/hour
    // (In practice, need to map day to actual dates)
    // This is simplified
  }
  
  return slots;
}

function buildEmailHtml(name: string, slots: any[]) {
  return `
    <h1>Hi ${name}!</h1>
    <p>You have ${slots.length} courts available:</p>
    <ul>
      ${slots.map(s => `
        <li>
          <strong>${s.courtName}</strong><br>
          ${s.date} at ${s.startTime}<br>
          ${s.spaces} spaces available, £${s.cost}<br>
          <a href="${s.bookingUrl}">Book now</a>
        </li>
      `).join('')}
    </ul>
  `;
}

function getTTL(days: number): number {
  return Math.floor(Date.now() / 1000) + (days * 24 * 60 * 60);
}
```

---

### **3.7 NotificationHistory Table**

**Purpose:** Audit trail of sent emails

**Schema:**
```typescript
NotificationHistory: a.model({
  id: a.id().required(),
  userId: a.id().required(),
  sentAt: a.datetime().required(),
  slotCount: a.integer(),
  courts: a.string().array(),
  deliveryStatus: a.enum(['sent', 'failed', 'bounced']),
  sesMessageId: a.string(),
  ttl: a.integer(),  // Auto-delete after 90 days
})
.authorization((allow) => [
  allow.owner().to(['read']),  // Users can only read their own history
])
.secondaryIndexes((index) => [
  index('userId')
    .sortKeys(['sentAt'])
    .queryField('notificationsByUser'),
])
```

**Usage in frontend:**
```tsx
// User dashboard: show notification history
const history = await client.models.NotificationHistory
  .notificationsByUser({
    userId: user.userId,
  });

// Display as list
{history.data.map(notification => (
  <li key={notification.id}>
    {notification.sentAt}: {notification.slotCount} courts
  </li>
))}
```

---

## Part 4: Frontend

### **4.1 React App with Authenticator**

```tsx
// src/App.tsx
import { Authenticator } from '@aws-amplify/ui-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../amplify/data/resource';
import '@aws-amplify/ui-react/styles.css';

const client = generateClient<Schema>();

export default function App() {
  return (
    <Authenticator>
      {({ signOut, user }) => (
        <main>
          <nav>
            <h1>Tennis Court Notifications</h1>
            <span>Welcome, {user?.signInDetails?.loginId}</span>
            <button onClick={signOut}>Sign out</button>
          </nav>
          <Dashboard user={user} />
        </main>
      )}
    </Authenticator>
  );
}
```

**What Authenticator provides:**
- Sign up form
- Login form
- Password reset flow
- MFA setup (if enabled)
- Session management (JWT tokens)

---

### **4.2 Dashboard Component**

```tsx
// src/pages/Dashboard.tsx
function Dashboard({ user }: any) {
  const [subscriptions, setSubscriptions] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    loadSubscriptions();
  }, []);
  
  async function loadSubscriptions() {
    try {
      const result = await client.queries.getMySubscriptions();
      const grouped = groupSubscriptions(JSON.parse(result.data));
      setSubscriptions(grouped);
    } catch (error) {
      console.error('Failed to load subscriptions:', error);
    } finally {
      setLoading(false);
    }
  }
  
  async function savePreferences(courts: string[], windows: any[]) {
    await client.mutations.updateSubscriptions({
      courts,
      dayTimeWindows: JSON.stringify(windows),
    });
    
    await loadSubscriptions();  // Reload
  }
  
  if (loading) return <div>Loading...</div>;
  
  return (
    <div>
      <h2>Your Preferences</h2>
      <PreferencesEditor 
        subscriptions={subscriptions}
        onSave={savePreferences}
      />
      
      <h2>Notification History</h2>
      <NotificationHistory userId={user.userId} />
    </div>
  );
}

function groupSubscriptions(subs: any[]) {
  // Group by court and day
  // Return structure like:
  // {
  //   'highbury-tennis': {
  //     6: [10, 11, 12, 13],  // Saturday hours
  //     0: [10, 11, 12, 13],  // Sunday hours
  //   },
  // }
  return {};
}
```

---

## Part 5: Deployment & Infrastructure

### **5.1 Amplify Backend Configuration**

```typescript
// amplify/backend.ts
import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { orchestrator } from './functions/orchestrator/resource';
import { worker } from './functions/worker/resource';
import { streamHandler } from './functions/stream-handler/resource';
import { notifier } from './functions/notifier/resource';
import { updateSubscriptions } from './functions/update-subscriptions/resource';
import { getMySubscriptions } from './functions/get-my-subscriptions/resource';

const backend = defineBackend({
  auth,
  data,
  orchestrator,
  worker,
  streamHandler,
  notifier,
  updateSubscriptions,
  getMySubscriptions,
});

// Get table references
const availabilityTable = backend.data.resources.tables['CourtAvailability'];
const subscriptionsTable = backend.data.resources.tables['CourtSubscription'];

// Enable DynamoDB Streams on CourtAvailability table
// (CDK escape hatch - Amplify Gen 3 doesn't support this declaratively yet)
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { Stack } from 'aws-cdk-lib';

const stack = Stack.of(backend.data);

availabilityTable.addProperty('StreamSpecification', {
  StreamViewType: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES,
});

// Create SQS queues (CDK escape hatch)
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as cdk from 'aws-cdk-lib';

const courtCheckQueue = new sqs.Queue(stack, 'CourtCheckQueue', {
  queueName: 'tennis-court-check-queue',
  visibilityTimeout: cdk.Duration.seconds(120),
  receiveMessageWaitTime: cdk.Duration.seconds(20),
});

const userNotificationQueue = new sqs.Queue(stack, 'UserNotificationQueue', {
  queueName: 'tennis-user-notification-queue',
  visibilityTimeout: cdk.Duration.seconds(90),
  receiveMessageWaitTime: cdk.Duration.seconds(20),
});

// Grant Lambda permissions
courtCheckQueue.grantSendMessages(backend.orchestrator.resources.lambda);
courtCheckQueue.grantConsumeMessages(backend.worker.resources.lambda);
userNotificationQueue.grantSendMessages(backend.streamHandler.resources.lambda);
userNotificationQueue.grantConsumeMessages(backend.notifier.resources.lambda);

// Grant table permissions
subscriptionsTable.grantReadWriteData(backend.updateSubscriptions.resources.lambda);
subscriptionsTable.grantReadData(backend.streamHandler.resources.lambda);
availabilityTable.grantReadWriteData(backend.worker.resources.lambda);
```

---

### **5.2 Deployment Commands**

**Local development:**
```bash
npx ampx sandbox
# This runs everything locally (DynamoDB Local, mocked services)
```

**Deploy to production:**
```bash
npx ampx deploy --branch main
# This creates all resources in AWS
```

**What gets deployed:**
- Cognito User Pool
- AppSync GraphQL API
- 4 DynamoDB tables
- 6 Lambda functions
- 2 SQS queues
- EventBridge cron schedule
- Amplify Hosting (for frontend)

---

## Summary: Key Design Decisions

| Decision | Rationale | Trade-off |
|----------|-----------|-----------|
| **Full Amplify Gen 3** | Single framework, type-safe client, local sandbox | Need CDK escape hatches for SQS/Streams |
| **Subscription model** | 77-96% cost reduction, O(1) queries | More records (16 per user vs 1) |
| **DynamoDB** | £0.50/mo vs £15/mo for Aurora | No complex SQL queries |
| **Event-driven** | Parallel processing, retry mechanism | More complex than monolithic |
| **Denormalized email/name** | Avoid extra query in stream handler | Slight storage increase |
| **SQS queues** | Buffering, backpressure, retries | Need CDK escape hatch |
| **15-min polling** | Balance cost (3K invocations/mo) vs responsiveness | Not real-time |

---

## Questions?

What would you like to dive deeper into?

1. **Subscription model** - How subscriptions are created/deleted/queried?
2. **Stream handler** - How it detects availability changes?
3. **Cost analysis** - Detailed breakdown of monthly costs?
4. **Migration steps** - Day-by-day plan to migrate existing code?
5. **Frontend** - How users interact with preferences?
6. **Testing strategy** - How to test locally before deploying?
7. **CDK escape hatches** - Why we need them and how they work?
8. **Alternative approaches** - Other ways to solve the same problem?

Let me know what you'd like to explore!
