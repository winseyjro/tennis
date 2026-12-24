# Tennis App - Full Amplify Gen 3 Architecture

**Date:** December 2024  
**Purpose:** Complete architecture redesign using Amplify Gen 3 for entire stack (not hybrid)  
**Status:** Planning - Ready for Implementation

---

## Executive Summary

### **Decision: Full Amplify Gen 3 (Not Hybrid)**

**Previous plan:** Amplify for frontend, CDK for backend  
**New plan:** Amplify Gen 3 for everything (auth + data + functions + existing notification engine)

**Why this is better:**
- ✅ Single infrastructure framework (simpler)
- ✅ Amplify Gen 3 supports custom Lambda functions
- ✅ Can integrate existing orchestrator/worker/stream-handler/notifier
- ✅ Type-safe API client auto-generated
- ✅ Local development with `ampx sandbox`
- ✅ Less code overall

**What stays the same:**
- Subscription-based data model (77-96% cost reduction)
- Event-driven architecture (EventBridge → SQS → Lambda → Streams)
- DynamoDB for all data
- Same Lambda business logic (just different deployment method)

---

## High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                   AMPLIFY GEN 3 (Everything)                     │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌────────────────────────────────────────────────────────┐   │
│  │  FRONTEND (Amplify Hosting)                            │   │
│  │  - React app with TypeScript                           │   │
│  │  - Cognito authentication                              │   │
│  │  - AppSync GraphQL client (auto-generated types)       │   │
│  └────────────────────────────────────────────────────────┘   │
│                            │                                    │
│                            ↓ GraphQL (AppSync)                 │
│  ┌────────────────────────────────────────────────────────┐   │
│  │  AUTH (Amplify Gen 3 - defineAuth)                     │   │
│  │  - Cognito User Pool                                   │   │
│  │  - Email/password login                                │   │
│  │  - JWT tokens                                          │   │
│  └────────────────────────────────────────────────────────┘   │
│                            │                                    │
│                            ↓                                    │
│  ┌────────────────────────────────────────────────────────┐   │
│  │  DATA (Amplify Gen 3 - defineData)                     │   │
│  │                                                        │   │
│  │  DynamoDB Tables:                                      │   │
│  │  • UserPreferences (user accounts)                     │   │
│  │  • NotificationHistory (audit trail)                   │   │
│  │  • CourtSubscriptions (subscriptions)                  │   │
│  │  • CourtAvailability (slot state)                      │   │
│  │                                                        │   │
│  │  Custom Mutations:                                     │   │
│  │  • updateSubscriptions (Lambda resolver)              │   │
│  │                                                        │   │
│  │  Custom Queries:                                       │   │
│  │  • getMySubscriptions (Lambda resolver)               │   │
│  └────────────────────────────────────────────────────────┘   │
│                            │                                    │
│                            ↓                                    │
│  ┌────────────────────────────────────────────────────────┐   │
│  │  FUNCTIONS (Amplify Gen 3 - defineFunction)            │   │
│  │                                                        │   │
│  │  Notification Engine:                                  │   │
│  │  • orchestrator (EventBridge cron trigger)            │   │
│  │  • worker (SQS trigger)                               │   │
│  │  • streamHandler (DynamoDB Stream trigger)            │   │
│  │  • notifier (SQS trigger)                             │   │
│  │                                                        │   │
│  │  API Resolvers:                                        │   │
│  │  • updateSubscriptions (AppSync resolver)             │   │
│  │  • getMySubscriptions (AppSync resolver)              │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## Project Folder Structure

```
tennis_app/
├── amplify/
│   ├── auth/
│   │   └── resource.ts                    # Cognito config
│   │
│   ├── data/
│   │   └── resource.ts                    # GraphQL schema + DynamoDB tables
│   │
│   ├── functions/
│   │   ├── orchestrator/
│   │   │   ├── handler.ts                 # EventBridge cron handler
│   │   │   └── resource.ts                # Function config + schedule
│   │   │
│   │   ├── worker/
│   │   │   ├── handler.ts                 # SQS consumer (court checker)
│   │   │   └── resource.ts                # Function config + SQS trigger
│   │   │
│   │   ├── stream-handler/
│   │   │   ├── handler.ts                 # DynamoDB Stream handler
│   │   │   └── resource.ts                # Function config + stream trigger
│   │   │
│   │   ├── notifier/
│   │   │   ├── handler.ts                 # SQS consumer (email sender)
│   │   │   └── resource.ts                # Function config + SQS trigger
│   │   │
│   │   ├── update-subscriptions/
│   │   │   ├── handler.ts                 # AppSync custom mutation resolver
│   │   │   └── resource.ts                # Function config
│   │   │
│   │   └── get-my-subscriptions/
│   │       ├── handler.ts                 # AppSync custom query resolver
│   │       └── resource.ts                # Function config
│   │
│   ├── backend.ts                         # Main Amplify config (links everything)
│   └── package.json                       # Amplify backend dependencies
│
├── src/                                   # React frontend
│   ├── main.tsx
│   ├── App.tsx
│   ├── pages/
│   │   ├── Dashboard.tsx
│   │   ├── Preferences.tsx
│   │   └── History.tsx
│   ├── components/
│   │   ├── CourtSelector.tsx
│   │   ├── TimeWindowEditor.tsx
│   │   └── NotificationList.tsx
│   └── lib/
│       └── amplify-client.ts              # Amplify client config
│
├── shared/                                # Shared code (functions + frontend)
│   ├── types/
│   │   ├── court-ids.ts                   # Court ID definitions
│   │   ├── subscription.ts                # Subscription types
│   │   └── notification.ts                # Notification types
│   │
│   └── utils/
│       ├── subscriptionManager.ts         # Create/delete subscriptions
│       ├── dateHelpers.ts                 # Date/time utilities
│       └── courtHelpers.ts                # Court name lookups
│
├── legacy/                                # Existing code (for reference during migration)
│   ├── lambda/
│   │   └── src/
│   │       ├── orchestrator.ts            # → amplify/functions/orchestrator/
│   │       ├── worker.ts                  # → amplify/functions/worker/
│   │       ├── stream-handler.ts          # → amplify/functions/stream-handler/
│   │       └── notifier.ts                # → amplify/functions/notifier/
│   │
│   └── infrastructure/
│       └── lib/
│           └── tennis-notifier-stack.ts   # → amplify/backend.ts
│
├── docs/
│   ├── AMPLIFY_GEN3_ARCHITECTURE.md       # This document
│   ├── DATA_ACCESS_ANALYSIS.md            # Cost/performance analysis
│   ├── MIGRATION_GUIDE.md                 # Step-by-step migration
│   └── API_REFERENCE.md                   # GraphQL schema docs
│
├── scripts/
│   ├── migrate-to-subscriptions.ts        # Data migration script
│   ├── backfill-users.ts                  # Migrate existing users
│   └── verify-deployment.ts               # Post-deployment checks
│
├── amplify.yml                            # Amplify CI/CD config
├── package.json                           # Root dependencies
├── tsconfig.json                          # TypeScript config
└── .env.example                           # Environment variables
```

---

## Detailed Component Design

### **1. Auth (amplify/auth/resource.ts)**

```typescript
import { defineAuth } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  
  userAttributes: {
    email: {
      required: true,
      mutable: false,  // Can't change email after signup
    },
    name: {
      required: true,
      mutable: true,
    },
    phoneNumber: {
      required: false,
      mutable: true,
    },
  },
  
  // Post-confirmation trigger (create user record + subscriptions)
  triggers: {
    postConfirmation: defineFunction({
      entry: './triggers/post-confirmation.ts'
    }),
  },
});
```

---

### **2. Data Schema (amplify/data/resource.ts)**

```typescript
import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import { updateSubscriptions } from '../functions/update-subscriptions/resource';
import { getMySubscriptions } from '../functions/get-my-subscriptions/resource';

const schema = a.schema({
  
  // -------------------------------------------------------------------------
  // User account information (simplified - no court preferences)
  // -------------------------------------------------------------------------
  UserPreferences: a
    .model({
      userId: a.id().required(),           // Cognito sub
      email: a.email().required(),
      name: a.string().required(),
      whatsapp: a.phone(),
      active: a.boolean().default(true),
      lastNotifiedAt: a.datetime(),
      lastNotifiedSlots: a.string().array(),
      createdAt: a.datetime(),
      updatedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),  // Users can only access their own data
    ]),
  
  // -------------------------------------------------------------------------
  // Notification history (audit trail)
  // -------------------------------------------------------------------------
  NotificationHistory: a
    .model({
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
      allow.owner().to(['read']),  // Read-only for users
    ])
    .secondaryIndexes((index) => [
      index('userId')
        .sortKeys(['sentAt'])
        .queryField('notificationsByUser'),
    ]),
  
  // -------------------------------------------------------------------------
  // Court subscriptions (internal - not exposed via GraphQL)
  // -------------------------------------------------------------------------
  CourtSubscription: a
    .model({
      subscriptionKey: a.string().required(),  // PK: "highbury-tennis#6#10"
      userId: a.id().required(),               // SK: Cognito sub
      userEmail: a.email().required(),         // Denormalized
      userName: a.string().required(),         // Denormalized
      hourEnd: a.integer().required(),
      createdAt: a.datetime(),
    })
    .identifier(['subscriptionKey', 'userId'])  // Composite key
    .authorization((allow) => [
      allow.authenticated(),  // Only authenticated access (via Lambdas)
    ])
    .secondaryIndexes((index) => [
      index('userId')
        .sortKeys(['subscriptionKey'])
        .queryField('subscriptionsByUser'),
    ]),
  
  // -------------------------------------------------------------------------
  // Court availability state (internal - not exposed via GraphQL)
  // -------------------------------------------------------------------------
  CourtAvailability: a
    .model({
      courtDate: a.string().required(),        // PK: "highbury-tennis#2024-12-20"
      startTime: a.string().required(),        // SK: "10:00"
      available: a.boolean().required(),
      spaces: a.integer().required(),
      cost: a.float().required(),
      ttl: a.integer(),  // Auto-delete after 7 days
      updatedAt: a.datetime(),
    })
    .identifier(['courtDate', 'startTime'])    // Composite key
    .authorization((allow) => [
      allow.authenticated(),  // Only authenticated access (via Lambdas)
    ]),
  
  // -------------------------------------------------------------------------
  // Custom mutations (Lambda resolvers)
  // -------------------------------------------------------------------------
  
  updateSubscriptions: a
    .mutation()
    .arguments({
      courts: a.string().array().required(),
      dayTimeWindows: a.json().required(),  // Array<{day, hourStart, hourEnd}>
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(updateSubscriptions)),
  
  // -------------------------------------------------------------------------
  // Custom queries (Lambda resolvers)
  // -------------------------------------------------------------------------
  
  getMySubscriptions: a
    .query()
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(getMySubscriptions)),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
```

**Key points:**
- `CourtSubscription` and `CourtAvailability` are **internal tables** (not exposed to frontend directly)
- Frontend uses custom mutations/queries (`updateSubscriptions`, `getMySubscriptions`)
- AppSync authorization ensures users can only access their own data

---

### **3. Functions (amplify/functions/)**

#### **Orchestrator (amplify/functions/orchestrator/resource.ts)**

```typescript
import { defineFunction } from '@aws-amplify/backend';

export const orchestrator = defineFunction({
  name: 'orchestrator',
  entry: './handler.ts',
  environment: {
    COURT_CHECK_QUEUE_URL: /* reference to SQS queue */,
  },
  
  // EventBridge cron schedule
  schedule: {
    expression: 'cron(0,15,30,45 7-23 * * ? *)',  // Every 15 min, 7am-11pm
  },
});
```

#### **Orchestrator Handler (amplify/functions/orchestrator/handler.ts)**

```typescript
import { SQSClient, SendMessageBatchCommand } from '@aws-sdk/client-sqs';

const sqsClient = new SQSClient();

export const handler = async () => {
  console.log('Orchestrator started');
  
  // Send court IDs to queue for parallel processing
  const courts = [
    'highbury-tennis',
    'tennis-court-outdoor',
    'tufnell-park-tennis',
    'battersea-park-tennis',
    'wimbledon-park-tennis',
    'hyde-park-tennis',
    'finsbury-park-tennis',
  ];
  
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

---

#### **Worker (amplify/functions/worker/resource.ts)**

```typescript
import { defineFunction } from '@aws-amplify/backend';

export const worker = defineFunction({
  name: 'worker',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 512,
  environment: {
    // Amplify automatically provides Data API access
  },
  
  // SQS trigger (from orchestrator)
  triggers: {
    sqs: {
      queueArn: /* reference to court-check-queue */,
      batchSize: 1,  // Process one court at a time
    },
  },
});
```

#### **Worker Handler (amplify/functions/worker/handler.ts)**

```typescript
import { SQSEvent } from 'aws-lambda';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';

const client = generateClient<Schema>();

export const handler = async (event: SQSEvent) => {
  console.log('Worker started', { recordCount: event.Records.length });
  
  for (const record of event.Records) {
    const { courtId } = JSON.parse(record.body);
    console.log(`Processing court: ${courtId}`);
    
    // Fetch availability from Better/ClubSpark API
    const slots = await fetchAvailability(courtId);
    console.log(`Found ${slots.length} available slots`);
    
    // Write to CourtAvailability table
    for (const slot of slots) {
      await client.models.CourtAvailability.create({
        courtDate: `${courtId}#${slot.date}`,
        startTime: slot.startTime,
        available: true,
        spaces: slot.spaces,
        cost: slot.cost,
        ttl: getTTL(slot.date),
        updatedAt: new Date().toISOString(),
      });
    }
    
    console.log(`Wrote ${slots.length} slots for ${courtId}`);
  }
  
  return { processed: event.Records.length };
};

async function fetchAvailability(courtId: string) {
  // TODO: Implement Better/ClubSpark API call
  return [];
}

function getTTL(date: string): number {
  const slotDate = new Date(date);
  slotDate.setDate(slotDate.getDate() + 7);
  return Math.floor(slotDate.getTime() / 1000);
}
```

---

#### **Stream Handler (amplify/functions/stream-handler/resource.ts)**

```typescript
import { defineFunction } from '@aws-amplify/backend';

export const streamHandler = defineFunction({
  name: 'stream-handler',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 512,
  
  // DynamoDB Stream trigger (CourtAvailability table)
  triggers: {
    dynamoDbStream: {
      streamArn: /* reference to CourtAvailability stream */,
      startingPosition: 'LATEST',
      batchSize: 100,
    },
  },
});
```

#### **Stream Handler Handler (amplify/functions/stream-handler/handler.ts)**

```typescript
import { DynamoDBStreamEvent } from 'aws-lambda';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';

const sqsClient = new SQSClient();
const client = generateClient<Schema>();

export const handler = async (event: DynamoDBStreamEvent) => {
  console.log('Stream handler started', { recordCount: event.Records.length });
  
  let notificationsQueued = 0;
  
  for (const record of event.Records) {
    if (record.eventName !== 'MODIFY') continue;
    
    const oldSlot = unmarshall(record.dynamodb!.OldImage!);
    const newSlot = unmarshall(record.dynamodb!.NewImage!);
    
    // Check if slot became available (false → true)
    if (oldSlot.available === false && newSlot.available === true) {
      console.log(`Slot became available: ${newSlot.courtDate} ${newSlot.startTime}`);
      
      const { courtId, date, dayOfWeek, hour } = parseSlot(newSlot);
      
      // Query subscriptions table: who wants this slot?
      const subscriptions = await client.models.CourtSubscription
        .listCourtSubscriptionBySubscriptionKeyAndUserId({
          subscriptionKey: `${courtId}#${dayOfWeek}#${hour}`,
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

---

#### **Notifier (amplify/functions/notifier/resource.ts)**

```typescript
import { defineFunction } from '@aws-amplify/backend';

export const notifier = defineFunction({
  name: 'notifier',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 512,
  environment: {
    SES_FROM_EMAIL: 'notifications@example.com',
  },
  
  // SQS trigger (from stream handler)
  triggers: {
    sqs: {
      queueArn: /* reference to user-notification-queue */,
      batchSize: 10,  // Process up to 10 users at once
    },
  },
});
```

#### **Notifier Handler (amplify/functions/notifier/handler.ts)**

```typescript
import { SQSEvent } from 'aws-lambda';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';

const sesClient = new SESClient();
const client = generateClient<Schema>();

export const handler = async (event: SQSEvent) => {
  console.log('Notifier started', { recordCount: event.Records.length });
  
  let emailsSent = 0;
  
  for (const record of event.Records) {
    const { userId } = JSON.parse(record.body);
    console.log(`Processing user: ${userId}`);
    
    // Get user info
    const user = await client.models.UserPreferences.get({ userId });
    if (!user.data || !user.data.active) {
      console.log('User inactive or not found');
      continue;
    }
    
    // Query available slots (simplified - full implementation needed)
    const slots = await getAvailableSlotsForUser(userId);
    
    if (slots.length === 0) {
      console.log('No available slots');
      continue;
    }
    
    // Send email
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
    
    // Log to notification history
    await client.models.NotificationHistory.create({
      userId,
      sentAt: new Date().toISOString(),
      slotCount: slots.length,
      courts: slots.map(s => s.courtId),
      deliveryStatus: 'sent',
    });
  }
  
  console.log('Notifier completed', { emailsSent });
  
  return { emailsSent };
};

async function getAvailableSlotsForUser(userId: string) {
  // TODO: Implement full query logic
  return [];
}

function buildEmailHtml(name: string, slots: any[]) {
  return `<h1>Hi ${name}!</h1><p>You have ${slots.length} courts available.</p>`;
}
```

---

#### **Update Subscriptions (amplify/functions/update-subscriptions/handler.ts)**

```typescript
import { AppSyncResolverHandler } from 'aws-lambda';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';
import { createSubscriptions, saveSubscriptions, deleteUserSubscriptions } from '../../../shared/utils/subscriptionManager';

const client = generateClient<Schema>();

export const handler: AppSyncResolverHandler<any, any> = async (event) => {
  const userId = event.identity.sub;  // From Cognito JWT
  const { email, name } = event.identity.claims;
  const { courts, dayTimeWindows } = event.arguments;
  
  console.log(`Updating subscriptions for ${userId}`);
  
  // 1. Delete old subscriptions
  await deleteUserSubscriptions(userId, client);
  
  // 2. Create new subscriptions
  const subscriptions = createSubscriptions(userId, email, name, courts, dayTimeWindows);
  
  // 3. Save new subscriptions
  await saveSubscriptions(subscriptions, client);
  
  console.log(`Created ${subscriptions.length} subscriptions`);
  
  return {
    success: true,
    subscriptionCount: subscriptions.length,
  };
};
```

---

### **4. Backend Configuration (amplify/backend.ts)**

```typescript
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

// Get DynamoDB table references
const availabilityTable = backend.data.resources.tables['CourtAvailability'];
const subscriptionsTable = backend.data.resources.tables['CourtSubscription'];

// Enable DynamoDB Streams on CourtAvailability table
// (Amplify Gen 3 doesn't support this declaratively yet - use CDK escape hatch)
availabilityTable.addGlobalSecondaryIndex({
  indexName: 'AvailableSlotIndex',
  partitionKey: { name: 'courtDate', type: 'STRING' },
  sortKey: { name: 'availableStartTime', type: 'STRING' },
});

// Grant Lambda functions access to tables
subscriptionsTable.grantReadWriteData(backend.updateSubscriptions.resources.lambda);
subscriptionsTable.grantReadData(backend.streamHandler.resources.lambda);
availabilityTable.grantReadWriteData(backend.worker.resources.lambda);

// Create SQS queues (Amplify Gen 3 doesn't have native queue support yet)
// Use CDK escape hatch
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Stack } from 'aws-cdk-lib';

const stack = Stack.of(backend.data);

const courtCheckQueue = new sqs.Queue(stack, 'CourtCheckQueue', {
  queueName: 'tennis-court-check-queue',
  visibilityTimeout: cdk.Duration.seconds(120),
});

const userNotificationQueue = new sqs.Queue(stack, 'UserNotificationQueue', {
  queueName: 'tennis-user-notification-queue',
  visibilityTimeout: cdk.Duration.seconds(90),
});

// Grant Lambda permissions to queues
courtCheckQueue.grantSendMessages(backend.orchestrator.resources.lambda);
courtCheckQueue.grantConsumeMessages(backend.worker.resources.lambda);
userNotificationQueue.grantSendMessages(backend.streamHandler.resources.lambda);
userNotificationQueue.grantConsumeMessages(backend.notifier.resources.lambda);
```

---

### **5. Frontend (src/App.tsx)**

```tsx
import { Authenticator } from '@aws-amplify/ui-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../amplify/data/resource';
import '@aws-amplify/ui-react/styles.css';

const client = generateClient<Schema>();

function Dashboard() {
  const [subscriptions, setSubscriptions] = useState(null);
  
  useEffect(() => {
    loadSubscriptions();
  }, []);
  
  async function loadSubscriptions() {
    const result = await client.queries.getMySubscriptions();
    setSubscriptions(JSON.parse(result.data));
  }
  
  async function savePreferences(courts: string[], windows: any[]) {
    await client.mutations.updateSubscriptions({
      courts,
      dayTimeWindows: JSON.stringify(windows),
    });
    
    await loadSubscriptions();
  }
  
  return (
    <div>
      <h1>Tennis Court Notifications</h1>
      <PreferencesEditor 
        subscriptions={subscriptions} 
        onSave={savePreferences} 
      />
      <NotificationHistory />
    </div>
  );
}

export default function App() {
  return (
    <Authenticator>
      {({ signOut, user }) => (
        <main>
          <button onClick={signOut}>Sign out</button>
          <Dashboard />
        </main>
      )}
    </Authenticator>
  );
}
```

---

## Migration Steps

### **Phase 1: Setup Amplify Gen 3 (Week 1)**

#### **Day 1: Initialize Amplify**

```bash
# 1. Create new Amplify app in existing project
cd tennis_app
npm create amplify@latest

# This creates:
# - amplify/ directory
# - amplify.yml
# - Updates package.json

# 2. Install dependencies
npm install
```

#### **Day 2: Configure Auth**

```bash
# Create amplify/auth/resource.ts
cat > amplify/auth/resource.ts << 'EOF'
import { defineAuth } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: { email: true },
});
EOF
```

#### **Day 3: Configure Data Schema**

```bash
# Create amplify/data/resource.ts with full schema (see above)
# This creates all 4 tables:
# - UserPreferences
# - NotificationHistory
# - CourtSubscription
# - CourtAvailability
```

#### **Day 4: Deploy Backend (Sandbox)**

```bash
# Start local sandbox
npx ampx sandbox

# This deploys:
# - Cognito User Pool
# - AppSync API
# - DynamoDB tables
# - Lambda function stubs

# Test in sandbox:
# - Sign up a user
# - Query tables via AppSync console
```

#### **Day 5: Review Generated Resources**

```bash
# Check what was created
aws cognito-idp list-user-pools --max-results 10
aws appsync list-graphql-apis
aws dynamodb list-tables | grep tennis

# Verify table schemas match design
aws dynamodb describe-table --table-name CourtSubscription
```

---

### **Phase 2: Migrate Lambda Functions (Week 2)**

#### **Day 1: Move Orchestrator**

```bash
# 1. Create function directory
mkdir -p amplify/functions/orchestrator

# 2. Copy and adapt existing code
cp lambda/src/orchestrator.ts amplify/functions/orchestrator/handler.ts

# 3. Create resource.ts (see above)

# 4. Update imports to use Amplify client
# Replace DynamoDB SDK calls with:
import { generateClient } from 'aws-amplify/data';
```

#### **Day 2: Move Worker**

```bash
mkdir -p amplify/functions/worker
cp lambda/src/worker.ts amplify/functions/worker/handler.ts

# Update to use Amplify Data client:
# client.models.CourtAvailability.create(...)
```

#### **Day 3: Move Stream Handler**

```bash
mkdir -p amplify/functions/stream-handler
cp lambda/src/stream-handler.ts amplify/functions/stream-handler/handler.ts

# Update to query subscriptions table:
# client.models.CourtSubscription.listCourtSubscriptionBySubscriptionKeyAndUserId(...)
```

#### **Day 4: Move Notifier**

```bash
mkdir -p amplify/functions/notifier
cp lambda/src/notifier.ts amplify/functions/notifier/handler.ts

# Update to use Amplify:
# client.models.UserPreferences.get(...)
# client.models.NotificationHistory.create(...)
```

#### **Day 5: Test in Sandbox**

```bash
# Restart sandbox with new functions
npx ampx sandbox

# Trigger orchestrator manually
# Check CloudWatch Logs
# Verify notifications work end-to-end
```

---

### **Phase 3: Build Frontend (Week 3)**

#### **Day 1-2: Setup React App**

```bash
# Create src/ directory
mkdir src

# Install frontend dependencies
npm install react react-dom @aws-amplify/ui-react

# Create App.tsx with Authenticator (see above)
```

#### **Day 3-4: Build Dashboard**

```bash
# Create components
mkdir src/components
# - CourtSelector.tsx
# - TimeWindowEditor.tsx
# - NotificationList.tsx

# Create pages
mkdir src/pages
# - Dashboard.tsx
# - Preferences.tsx
# - History.tsx
```

#### **Day 5: Wire Up Custom Mutations**

```tsx
// Use Amplify client
const client = generateClient<Schema>();

// Update preferences
await client.mutations.updateSubscriptions({
  courts: ['highbury-tennis', 'battersea-park-tennis'],
  dayTimeWindows: JSON.stringify([
    { day: 6, hourStart: 10, hourEnd: 14 },
  ]),
});

// Get subscriptions
const result = await client.queries.getMySubscriptions();
const subscriptions = JSON.parse(result.data);
```

---

### **Phase 4: Deploy to Production (Week 4)**

#### **Day 1: Deploy Backend**

```bash
# Deploy all resources
npx ampx deploy --branch main

# This creates:
# - Cognito User Pool
# - AppSync API
# - 4 DynamoDB tables
# - 6 Lambda functions
# - 2 SQS queues
# - EventBridge schedule
# - Amplify Hosting
```

#### **Day 2: Configure Domain & SES**

```bash
# 1. Verify SES email
aws ses verify-email-identity --email-address notifications@yourdomain.com

# 2. Configure custom domain (optional)
npx ampx hosting add domain --domain tennisapp.com
```

#### **Day 3: Migrate Existing Users**

```bash
# Run migration script
node scripts/migrate-existing-users.ts

# This:
# 1. Creates Cognito account for each existing user
# 2. Sends password reset email
# 3. Migrates their preferences to subscriptions table
# 4. Updates userId from UUID to Cognito sub
```

#### **Day 4: Test Production**

```bash
# 1. Sign up new user
# 2. Set preferences
# 3. Wait for notification
# 4. Check CloudWatch Logs
# 5. Verify email received
```

#### **Day 5: Monitor & Optimize**

```bash
# Check costs
aws ce get-cost-and-usage \
  --time-period Start=2024-12-01,End=2024-12-31 \
  --granularity MONTHLY \
  --metrics BlendedCost

# Check performance
aws cloudwatch get-metric-statistics \
  --namespace AWS/Lambda \
  --metric-name Duration \
  --dimensions Name=FunctionName,Value=stream-handler

# Optimize if needed
```

---

## Key Differences from Hybrid Approach

| Aspect | Hybrid (Amplify + CDK) | Full Amplify Gen 3 |
|--------|------------------------|-------------------|
| **Auth** | Amplify Gen 3 | Amplify Gen 3 ✅ |
| **User Data** | Amplify Gen 3 | Amplify Gen 3 ✅ |
| **Subscriptions** | CDK DynamoDB | Amplify Gen 3 ✅ |
| **State Table** | CDK DynamoDB | Amplify Gen 3 ✅ |
| **Lambdas** | CDK Functions | Amplify Gen 3 ✅ |
| **SQS Queues** | CDK | CDK escape hatch ⚠️ |
| **EventBridge** | CDK | Amplify schedule ✅ |
| **DynamoDB Streams** | CDK | CDK escape hatch ⚠️ |
| **Frontend** | Manual React | Amplify Hosting ✅ |
| **CI/CD** | GitHub Actions | Amplify CI/CD ✅ |

**Note:** Some features (SQS, Streams) require CDK escape hatches in `backend.ts`

---

## Advantages of Full Amplify Gen 3

### ✅ **Pros**

1. **Single framework** - Everything in `amplify/` directory
2. **Type safety** - Auto-generated TypeScript client
3. **Local development** - `ampx sandbox` runs everything locally
4. **Faster iteration** - Hot reload on code changes
5. **Built-in authorization** - Row-level security via AppSync
6. **Less boilerplate** - No manual IAM roles, table definitions
7. **Better DX** - `generateClient()` instead of raw DynamoDB SDK

### ⚠️ **Cons (Mitigations)**

1. **SQS not native** - Use CDK escape hatch in `backend.ts`
2. **DynamoDB Streams not native** - Use CDK escape hatch
3. **Less granular control** - But escape hatches available
4. **Learning curve** - Team needs to learn Amplify Gen 3
5. **Beta features** - Some Gen 3 features still maturing

---

## Cost Comparison (10 users)

| Service | Monthly Cost |
|---------|--------------|
| Cognito | £0 (free tier: <50K MAU) |
| AppSync | £0 (free tier: 1M requests) |
| DynamoDB | £0.52 (subscriptions + state + users + history) |
| Lambda | £0 (free tier: 1M requests) |
| SQS | £0 (free tier) |
| SES | £0.10 (1000 emails) |
| Amplify Hosting | £1.00 |
| **Total** | **£1.62/month** |

**vs. Current (table scan):** £2.30/month  
**Savings:** 30% reduction

**vs. Hybrid (Amplify + CDK):** £1.71/month  
**Savings:** 5% reduction (similar)

---

## Next Steps

1. **Review this architecture document**
2. **Decide: Full Amplify Gen 3 or Hybrid?**
3. **If approved, start Phase 1** (Initialize Amplify)
4. **Create migration scripts** (see `scripts/` directory)
5. **Set up CI/CD** (configure `amplify.yml`)

---

## Questions to Resolve

1. **SQS in Amplify:** Use CDK escape hatch or wait for native support?
2. **DynamoDB Streams:** Use CDK escape hatch or EventBridge Pipes?
3. **Shared code:** How to share types between functions and frontend?
4. **Testing:** Unit tests for functions? E2E tests for frontend?
5. **Monitoring:** CloudWatch vs. third-party (Datadog, Sentry)?

---

## References

- **Amplify Gen 3 Docs:** https://docs.amplify.aws/
- **defineFunction:** https://docs.amplify.aws/react/build-a-backend/functions/
- **defineData:** https://docs.amplify.aws/react/build-a-backend/data/
- **CDK Escape Hatches:** https://docs.amplify.aws/react/build-a-backend/add-aws-services/
- **Subscription Model:** See `DATA_ACCESS_ANALYSIS.md`

---

**Document Version:** 1.0  
**Status:** Ready for Review  
**Author:** Architecture Team  
**Date:** December 2024
