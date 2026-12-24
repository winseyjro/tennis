# Migration Guide: Existing CDK → Full Amplify Gen 3

**Date:** December 2024  
**Purpose:** Step-by-step guide to migrate existing tennis app to Amplify Gen 3  
**Status:** Ready for Execution

---

## Overview

**What we're doing:**
- Moving from pure CDK to Full Amplify Gen 3
- Keeping existing Lambda business logic (orchestrator, worker, stream-handler, notifier)
- Adding frontend with React + Amplify
- Switching to subscription-based data model

**Timeline:** 4 weeks

**Risk level:** Medium (can run both systems in parallel)

---

## Pre-Migration Checklist

### **Prerequisites**

- [ ] `uv` installed: `brew install uv`
- [ ] aws-vault configured: `aws-vault exec tennis -- aws sts get-caller-identity`
- [ ] Node.js 22+ installed: `node --version`
- [ ] Git working tree clean: `git status`
- [ ] SES email verified in eu-west-1
- [ ] Backup existing DynamoDB data: `aws-vault exec tennis -- aws dynamodb create-backup --table-name tennis-court-users --backup-name pre-migration-backup`

### **Environment Setup**

```bash
# 1. Create feature branch
git checkout -b feature/amplify-gen3-migration

# 2. Move existing code to legacy/
mkdir -p legacy
mv infrastructure legacy/
mv lambda legacy/

# 3. Keep docs
# Keep all .md files in root
```

---

## Phase 1: Initialize Amplify Gen 3 (Day 1-5)

### **Day 1: Create Amplify App**

```bash
# 1. Initialize Amplify in existing project
npm create amplify@latest

# Answer prompts:
# ? Where should we create your project? (.) .
# ? What would you like to name your project? tennis-app
# ? Choose a template: Blank

# This creates:
# - amplify/ directory
# - amplify.yml
# - Updates package.json with @aws-amplify/* dependencies

# 2. Install dependencies
npm install

# 3. Verify structure
ls -la amplify/
# Should see:
# - auth/
# - data/
# - backend.ts
# - package.json
```

**Checkpoint:**
- [ ] `amplify/` directory created
- [ ] `package.json` has `@aws-amplify/backend` dependency
- [ ] Can run `npx ampx --version`

---

### **Day 2: Configure Authentication**

```bash
# Create auth resource
cat > amplify/auth/resource.ts << 'EOF'
import { defineAuth } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  
  userAttributes: {
    email: {
      required: true,
      mutable: false,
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
  
  // Password policy
  password: {
    minLength: 8,
    requireLowercase: true,
    requireUppercase: true,
    requireNumbers: true,
    requireSymbols: false,
  },
});
EOF

# Test auth config
npx ampx sandbox

# In another terminal, check Cognito
aws-vault exec tennis -- aws cognito-idp list-user-pools --max-results 10
```

**Checkpoint:**
- [ ] Cognito User Pool created
- [ ] Can see User Pool in AWS Console
- [ ] User attributes configured (email, name, phoneNumber)

---

### **Day 3: Configure Data Schema (Tables)**

```bash
# Create data schema with all 4 tables
cat > amplify/data/resource.ts << 'EOF'
import { type ClientSchema, a, defineData } from '@aws-amplify/backend';

const schema = a.schema({
  
  // User account information
  UserPreferences: a
    .model({
      userId: a.id().required(),
      email: a.email().required(),
      name: a.string().required(),
      whatsapp: a.phone(),
      active: a.boolean().default(true),
      lastNotifiedAt: a.datetime(),
      lastNotifiedSlots: a.string().array(),
    })
    .authorization((allow) => [allow.owner()]),
  
  // Notification history
  NotificationHistory: a
    .model({
      id: a.id().required(),
      userId: a.id().required(),
      sentAt: a.datetime().required(),
      slotCount: a.integer(),
      courts: a.string().array(),
      deliveryStatus: a.enum(['sent', 'failed', 'bounced']),
      sesMessageId: a.string(),
      ttl: a.integer(),
    })
    .authorization((allow) => [allow.owner().to(['read'])])
    .secondaryIndexes((index) => [
      index('userId').sortKeys(['sentAt']).queryField('notificationsByUser'),
    ]),
  
  // Court subscriptions (internal)
  CourtSubscription: a
    .model({
      subscriptionKey: a.string().required(),
      userId: a.id().required(),
      userEmail: a.email().required(),
      userName: a.string().required(),
      hourEnd: a.integer().required(),
    })
    .identifier(['subscriptionKey', 'userId'])
    .authorization((allow) => [allow.authenticated()])
    .secondaryIndexes((index) => [
      index('userId').sortKeys(['subscriptionKey']).queryField('subscriptionsByUser'),
    ]),
  
  // Court availability state (internal)
  CourtAvailability: a
    .model({
      courtDate: a.string().required(),
      startTime: a.string().required(),
      available: a.boolean().required(),
      spaces: a.integer().required(),
      cost: a.float().required(),
      ttl: a.integer(),
      updatedAt: a.datetime(),
    })
    .identifier(['courtDate', 'startTime'])
    .authorization((allow) => [allow.authenticated()]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
EOF

# Deploy to sandbox
npx ampx sandbox

# In another terminal, verify tables
aws-vault exec tennis -- aws dynamodb list-tables | grep -E "(UserPreferences|NotificationHistory|CourtSubscription|CourtAvailability)"
```

**Checkpoint:**
- [ ] 4 DynamoDB tables created
- [ ] AppSync API created
- [ ] Can query tables via AppSync console
- [ ] Tables have correct schemas

---

### **Day 4: Create Shared Utilities**

```bash
# Create shared directory for code used by functions + frontend
mkdir -p shared/types shared/utils

# Copy court IDs from legacy
cp legacy/lambda/types/court-ids.ts shared/types/

# Create subscription manager
cat > shared/utils/subscriptionManager.ts << 'EOF'
import type { Schema } from '../../amplify/data/resource';

export interface Subscription {
  subscriptionKey: string;
  userId: string;
  userEmail: string;
  userName: string;
  hourEnd: number;
}

export function createSubscriptions(
  userId: string,
  email: string,
  name: string,
  courts: string[],
  dayTimeWindows: Array<{ day: number; hourStart: number; hourEnd: number }>
): Subscription[] {
  const subscriptions: Subscription[] = [];
  
  for (const courtId of courts) {
    for (const window of dayTimeWindows) {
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

export async function saveSubscriptions(
  subscriptions: Subscription[],
  client: any
): Promise<void> {
  for (const sub of subscriptions) {
    await client.models.CourtSubscription.create(sub);
  }
}

export async function deleteUserSubscriptions(
  userId: string,
  client: any
): Promise<void> {
  const result = await client.models.CourtSubscription.subscriptionsByUser({ userId });
  
  for (const sub of result.data) {
    await client.models.CourtSubscription.delete({
      subscriptionKey: sub.subscriptionKey,
      userId: sub.userId,
    });
  }
}
EOF
```

**Checkpoint:**
- [ ] `shared/` directory created
- [ ] Court IDs copied
- [ ] Subscription manager utility created

---

### **Day 5: Configure Backend (Link Everything)**

```bash
# Create backend.ts (main Amplify config)
cat > amplify/backend.ts << 'EOF'
import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';

const backend = defineBackend({
  auth,
  data,
});

// Get table references
const availabilityTable = backend.data.resources.tables['CourtAvailability'];
const subscriptionsTable = backend.data.resources.tables['CourtSubscription'];

// Enable DynamoDB Streams on CourtAvailability (for stream handler)
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { Stack } from 'aws-cdk-lib';

const stack = Stack.of(backend.data);

// Add stream to availability table
(availabilityTable as any).tableStreamSpecification = {
  streamViewType: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES,
};

// Create SQS queues (Amplify Gen 3 doesn't have native queue support)
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as cdk from 'aws-cdk-lib';

export const courtCheckQueue = new sqs.Queue(stack, 'CourtCheckQueue', {
  queueName: 'tennis-court-check-queue',
  visibilityTimeout: cdk.Duration.seconds(120),
  receiveMessageWaitTime: cdk.Duration.seconds(20),
});

export const userNotificationQueue = new sqs.Queue(stack, 'UserNotificationQueue', {
  queueName: 'tennis-user-notification-queue',
  visibilityTimeout: cdk.Duration.seconds(90),
  receiveMessageWaitTime: cdk.Duration.seconds(20),
});

// Export for use in functions
export { backend };
EOF

# Deploy to sandbox
npx ampx sandbox --once

# Verify queues created
aws-vault exec tennis -- aws sqs list-queues | grep tennis
```

**Checkpoint:**
- [ ] `backend.ts` created
- [ ] DynamoDB Streams enabled on CourtAvailability
- [ ] SQS queues created
- [ ] All resources deployed to sandbox

---

## Phase 2: Migrate Lambda Functions (Day 6-10)

### **Day 6: Migrate Orchestrator**

```bash
# Create function directory
mkdir -p amplify/functions/orchestrator

# Create handler (copy from legacy with modifications)
cat > amplify/functions/orchestrator/handler.ts << 'EOF'
import { SQSClient, SendMessageBatchCommand } from '@aws-sdk/client-sqs';

const sqsClient = new SQSClient();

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
EOF

# Create resource config
cat > amplify/functions/orchestrator/resource.ts << 'EOF'
import { defineFunction } from '@aws-amplify/backend';

export const orchestrator = defineFunction({
  name: 'orchestrator',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 256,
});
EOF

# Update backend.ts to include orchestrator
cat >> amplify/backend.ts << 'EOF'

import { orchestrator } from './functions/orchestrator/resource';

// Add orchestrator to backend
// (This would be in the defineBackend call)

// Grant permissions
courtCheckQueue.grantSendMessages(orchestrator.resources.lambda);

// Add EventBridge schedule
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';

const schedule = new events.Rule(stack, 'OrchestratorSchedule', {
  schedule: events.Schedule.expression('cron(0,15,30,45 7-23 * * ? *)'),
});

schedule.addTarget(new targets.LambdaFunction(orchestrator.resources.lambda));
EOF

# Deploy
npx ampx sandbox

# Test manually
aws-vault exec tennis -- aws lambda invoke \
  --function-name orchestrator \
  --payload '{}' \
  response.json
```

**Checkpoint:**
- [ ] Orchestrator Lambda created
- [ ] EventBridge schedule configured
- [ ] Can invoke manually
- [ ] Messages appear in SQS queue

---

### **Day 7: Migrate Worker**

```bash
mkdir -p amplify/functions/worker

# Copy existing worker logic
cp legacy/lambda/src/worker.ts amplify/functions/worker/handler.ts

# Update imports to use Amplify client
cat > amplify/functions/worker/handler.ts << 'EOF'
import { SQSEvent } from 'aws-lambda';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';

const client = generateClient<Schema>();

export const handler = async (event: SQSEvent) => {
  console.log('Worker started', { recordCount: event.Records.length });
  
  for (const record of event.Records) {
    const { courtId } = JSON.parse(record.body);
    console.log(`Processing court: ${courtId}`);
    
    // Fetch availability from API (keep existing logic)
    const slots = await fetchAvailability(courtId);
    
    // Write to CourtAvailability table (NEW: use Amplify client)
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
  }
  
  return { processed: event.Records.length };
};

// Keep existing fetchAvailability, getTTL functions
async function fetchAvailability(courtId: string) {
  // TODO: Copy from legacy/lambda/src/worker.ts
  return [];
}

function getTTL(date: string): number {
  const slotDate = new Date(date);
  slotDate.setDate(slotDate.getDate() + 7);
  return Math.floor(slotDate.getTime() / 1000);
}
EOF

# Create resource config
cat > amplify/functions/worker/resource.ts << 'EOF'
import { defineFunction } from '@aws-amplify/backend';

export const worker = defineFunction({
  name: 'worker',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 512,
});
EOF

# Update backend.ts
# Add SQS trigger + permissions

# Deploy
npx ampx sandbox
```

**Checkpoint:**
- [ ] Worker Lambda created
- [ ] SQS trigger configured
- [ ] Can process messages from queue
- [ ] Writes to CourtAvailability table

---

### **Day 8: Migrate Stream Handler**

```bash
mkdir -p amplify/functions/stream-handler

# Create handler (subscription-based query)
cat > amplify/functions/stream-handler/handler.ts << 'EOF'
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
    
    // Check if slot became available
    if (oldSlot.available === false && newSlot.available === true) {
      const { courtId, dayOfWeek, hour } = parseSlot(newSlot);
      
      // Query subscriptions table
      const subscriptions = await client.models.CourtSubscription.list({
        filter: {
          subscriptionKey: { eq: `${courtId}#${dayOfWeek}#${hour}` },
        },
      });
      
      // Queue unique users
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
  
  return { notificationsQueued };
};

function parseSlot(slot: any) {
  const [courtId, date] = slot.courtDate.split('#');
  const dayOfWeek = new Date(date + 'T12:00:00Z').getUTCDay();
  const hour = parseInt(slot.startTime.split(':')[0]);
  return { courtId, dayOfWeek, hour };
}
EOF

# Create resource config
cat > amplify/functions/stream-handler/resource.ts << 'EOF'
import { defineFunction } from '@aws-amplify/backend';

export const streamHandler = defineFunction({
  name: 'stream-handler',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 512,
});
EOF

# Update backend.ts
# Add DynamoDB Stream trigger + permissions

# Deploy
npx ampx sandbox
```

**Checkpoint:**
- [ ] Stream handler Lambda created
- [ ] DynamoDB Stream trigger configured
- [ ] Queries subscriptions table (not scan!)
- [ ] Queues users for notification

---

### **Day 9: Migrate Notifier**

```bash
mkdir -p amplify/functions/notifier

# Copy existing notifier with Amplify client
cp legacy/lambda/src/notifier.ts amplify/functions/notifier/handler.ts

# Update to use Amplify client
# Replace DynamoDB SDK calls with:
# - client.models.UserPreferences.get()
# - client.models.NotificationHistory.create()

# Create resource config
cat > amplify/functions/notifier/resource.ts << 'EOF'
import { defineFunction } from '@aws-amplify/backend';

export const notifier = defineFunction({
  name: 'notifier',
  entry: './handler.ts',
  timeoutSeconds: 60,
  memoryMB: 512,
  environment: {
    SES_FROM_EMAIL: 'notifications@example.com',
  },
});
EOF

# Update backend.ts
# Add SQS trigger + SES permissions

# Deploy
npx ampx sandbox
```

**Checkpoint:**
- [ ] Notifier Lambda created
- [ ] SQS trigger configured
- [ ] Can read from UserPreferences table
- [ ] Can write to NotificationHistory table
- [ ] Can send emails via SES

---

### **Day 10: Test End-to-End**

```bash
# 1. Create test user
aws-vault exec tennis -- aws cognito-idp sign-up \
  --client-id <client-id> \
  --username test@example.com \
  --password TestPass123! \
  --user-attributes Name=email,Value=test@example.com Name=name,Value="Test User"

# 2. Confirm user
aws-vault exec tennis -- aws cognito-idp admin-confirm-sign-up \
  --user-pool-id <pool-id> \
  --username test@example.com

# 3. Create subscriptions manually
aws-vault exec tennis -- aws dynamodb put-item \
  --table-name CourtSubscription \
  --item '{
    "subscriptionKey": {"S": "highbury-tennis#6#10"},
    "userId": {"S": "<cognito-sub>"},
    "userEmail": {"S": "test@example.com"},
    "userName": {"S": "Test User"},
    "hourEnd": {"N": "14"}
  }'

# 4. Trigger orchestrator
aws-vault exec tennis -- aws lambda invoke \
  --function-name orchestrator \
  --payload '{}' \
  response.json

# 5. Watch logs
aws-vault exec tennis -- aws logs tail /aws/lambda/orchestrator --follow
aws-vault exec tennis -- aws logs tail /aws/lambda/worker --follow
aws-vault exec tennis -- aws logs tail /aws/lambda/stream-handler --follow
aws-vault exec tennis -- aws logs tail /aws/lambda/notifier --follow

# 6. Check email received
```

**Checkpoint:**
- [ ] Orchestrator runs successfully
- [ ] Worker fetches availability
- [ ] Stream handler detects changes
- [ ] Notifier sends email
- [ ] User receives email
- [ ] NotificationHistory record created

---

## Phase 3: Build Frontend (Day 11-15)

### **Day 11: Setup React App**

```bash
# Install frontend dependencies
npm install react react-dom
npm install -D @vitejs/plugin-react vite typescript

# Create src/ directory
mkdir -p src/{pages,components,lib}

# Create vite.config.ts
cat > vite.config.ts << 'EOF'
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': '/src',
    },
  },
});
EOF

# Create src/main.tsx
cat > src/main.tsx << 'EOF'
import React from 'react';
import ReactDOM from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import outputs from '../amplify_outputs.json';
import App from './App';
import './index.css';

Amplify.configure(outputs);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
EOF

# Create src/App.tsx
cat > src/App.tsx << 'EOF'
import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import Dashboard from './pages/Dashboard';

export default function App() {
  return (
    <Authenticator>
      {({ signOut, user }) => (
        <main>
          <nav>
            <h1>Tennis Court Notifications</h1>
            <button onClick={signOut}>Sign out</button>
          </nav>
          <Dashboard user={user} />
        </main>
      )}
    </Authenticator>
  );
}
EOF

# Test
npm run dev
# Visit http://localhost:5173
```

**Checkpoint:**
- [ ] React app runs locally
- [ ] Can sign up new user
- [ ] Can log in
- [ ] Authenticator component works

---

### **Day 12-13: Build Dashboard**

```bash
# Create Dashboard page
cat > src/pages/Dashboard.tsx << 'EOF'
import { useState, useEffect } from 'react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import PreferencesEditor from '../components/PreferencesEditor';
import NotificationHistory from '../components/NotificationHistory';

const client = generateClient<Schema>();

export default function Dashboard({ user }: any) {
  const [subscriptions, setSubscriptions] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    loadSubscriptions();
  }, []);
  
  async function loadSubscriptions() {
    try {
      // Query user's subscriptions
      const result = await client.models.CourtSubscription.subscriptionsByUser({
        userId: user.userId,
      });
      
      // Group by court and day
      const grouped = groupSubscriptions(result.data);
      setSubscriptions(grouped);
    } catch (error) {
      console.error('Failed to load subscriptions:', error);
    } finally {
      setLoading(false);
    }
  }
  
  async function savePreferences(courts: string[], windows: any[]) {
    // TODO: Call updateSubscriptions custom mutation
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
  // TODO: Group subscriptions by court and day
  return {};
}
EOF

# Create components (simplified placeholders)
# - PreferencesEditor.tsx
# - NotificationHistory.tsx
# (Full implementation in final code)
```

**Checkpoint:**
- [ ] Dashboard renders
- [ ] Can view subscriptions
- [ ] Can see notification history

---

### **Day 14: Add Custom Mutations**

```bash
# Create custom mutation resolver
mkdir -p amplify/functions/update-subscriptions

cat > amplify/functions/update-subscriptions/handler.ts << 'EOF'
import { AppSyncResolverHandler } from 'aws-lambda';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';
import { 
  createSubscriptions, 
  saveSubscriptions, 
  deleteUserSubscriptions 
} from '../../../shared/utils/subscriptionManager';

const client = generateClient<Schema>();

export const handler: AppSyncResolverHandler<any, any> = async (event) => {
  const userId = event.identity.sub;
  const { email, name } = event.identity.claims;
  const { courts, dayTimeWindows } = event.arguments;
  
  console.log(`Updating subscriptions for ${userId}`);
  
  // 1. Delete old
  await deleteUserSubscriptions(userId, client);
  
  // 2. Create new
  const subscriptions = createSubscriptions(
    userId,
    email,
    name,
    courts,
    JSON.parse(dayTimeWindows)
  );
  
  // 3. Save
  await saveSubscriptions(subscriptions, client);
  
  return {
    success: true,
    subscriptionCount: subscriptions.length,
  };
};
EOF

cat > amplify/functions/update-subscriptions/resource.ts << 'EOF'
import { defineFunction } from '@aws-amplify/backend';

export const updateSubscriptions = defineFunction({
  name: 'update-subscriptions',
  entry: './handler.ts',
});
EOF

# Update data schema to include custom mutation
# (Add to amplify/data/resource.ts)

# Update frontend to use it
cat > src/lib/api.ts << 'EOF'
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';

const client = generateClient<Schema>();

export async function updateSubscriptions(
  courts: string[],
  dayTimeWindows: any[]
) {
  const result = await client.mutations.updateSubscriptions({
    courts,
    dayTimeWindows: JSON.stringify(dayTimeWindows),
  });
  
  return JSON.parse(result.data!);
}
EOF
```

**Checkpoint:**
- [ ] Custom mutation deployed
- [ ] Frontend can call it
- [ ] Subscriptions updated when user saves preferences

---

### **Day 15: Polish & Test**

```bash
# Add styling
npm install tailwindcss

# Add error handling
# Add loading states
# Add success/error toasts
# Add form validation

# Test all flows:
# 1. Sign up
# 2. Set preferences
# 3. Trigger notification
# 4. View history
# 5. Update preferences
# 6. Pause notifications
```

**Checkpoint:**
- [ ] UI looks good
- [ ] All features work
- [ ] Error handling in place
- [ ] Mobile responsive

---

## Phase 4: Deploy to Production (Day 16-20)

### **Day 16: Deploy Backend**

```bash
# 1. Stop sandbox
# Press Ctrl+C in sandbox terminal

# 2. Deploy to production
npx ampx deploy --branch main

# This creates all resources in AWS:
# - Cognito User Pool
# - AppSync API
# - 4 DynamoDB tables
# - 6 Lambda functions
# - 2 SQS queues
# - EventBridge schedule
# - Amplify Hosting

# 3. Wait for deployment (5-10 minutes)

# 4. Verify resources
aws-vault exec tennis -- aws cloudformation list-stacks | grep amplify
```

**Checkpoint:**
- [ ] All CloudFormation stacks deployed successfully
- [ ] No errors in deployment logs
- [ ] All resources created

---

### **Day 17: Configure Production Settings**

```bash
# 1. Verify SES email
aws-vault exec tennis -- aws ses verify-email-identity \
  --email-address notifications@yourdomain.com

# 2. Update notifier environment variable
# (Edit amplify/functions/notifier/resource.ts)
# Change SES_FROM_EMAIL to your verified email

# 3. Redeploy
npx ampx deploy --branch main

# 4. Configure custom domain (optional)
npx ampx hosting add domain --domain tennisapp.com

# 5. Test production API
# Get AppSync endpoint from outputs
aws-vault exec tennis -- aws appsync list-graphql-apis
```

**Checkpoint:**
- [ ] SES email verified
- [ ] Environment variables updated
- [ ] Custom domain configured (optional)
- [ ] Can access production API

---

### **Day 18: Migrate Existing Users**

```bash
# Create migration script
cat > scripts/migrate-users.ts << 'EOF'
import { CognitoIdentityProviderClient, AdminCreateUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient, ScanCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';

const cognitoClient = new CognitoIdentityProviderClient();
const dynamoClient = new DynamoDBClient();

async function migrateUsers() {
  // 1. Scan old users table
  const result = await dynamoClient.send(
    new ScanCommand({
      TableName: 'tennis-court-users',  // Old table
    })
  );
  
  const users = result.Items!.map(item => unmarshall(item));
  
  for (const user of users) {
    console.log(`Migrating user: ${user.email}`);
    
    // 2. Create Cognito account
    const cognitoUser = await cognitoClient.send(
      new AdminCreateUserCommand({
        UserPoolId: process.env.USER_POOL_ID!,
        Username: user.email,
        UserAttributes: [
          { Name: 'email', Value: user.email },
          { Name: 'name', Value: user.name },
          { Name: 'email_verified', Value: 'true' },
        ],
        MessageAction: 'SUPPRESS',  // Don't send welcome email
      })
    );
    
    const cognitoSub = cognitoUser.User!.Username;
    
    // 3. Create subscriptions for user
    const subscriptions = createSubscriptions(
      cognitoSub,
      user.email,
      user.name,
      user.courts,
      user.dayTimeWindows
    );
    
    // 4. Save subscriptions
    // (Use Amplify client to write to new tables)
    
    console.log(`Migrated ${user.email} → ${cognitoSub}`);
  }
}

migrateUsers().catch(console.error);
EOF

# Run migration
npm run ts-node scripts/migrate-users.ts

# Send password reset emails
# (Users will receive email to set their password)
```

**Checkpoint:**
- [ ] All existing users migrated to Cognito
- [ ] Subscriptions created for each user
- [ ] Users notified of new login system

---

### **Day 19: Smoke Test Production**

```bash
# 1. Sign up new user via frontend
# Visit https://main.d1234.amplifyapp.com
# Click "Create account"
# Enter email, password, name
# Verify email
# Log in

# 2. Set preferences
# Select courts: Highbury Fields, Battersea Park
# Select days: Saturday, Sunday
# Select times: 10am-2pm
# Save

# 3. Verify subscriptions created
aws-vault exec tennis -- aws dynamodb query \
  --table-name CourtSubscription \
  --index-name subscriptionsByUser \
  --key-condition-expression "userId = :userId" \
  --expression-attribute-values '{":userId": {"S": "<cognito-sub>"}}'

# Should see 8 subscriptions (2 courts × 2 days × 2 hours... wait, that's wrong)
# Should see 16 subscriptions (2 courts × 2 days × 4 hours)

# 4. Trigger notification flow
# Wait for next 15-min cycle OR trigger manually:
aws-vault exec tennis -- aws lambda invoke \
  --function-name orchestrator \
  --payload '{}' \
  response.json

# 5. Check email received

# 6. View notification history
# Log in to frontend
# Navigate to "History" page
# Should see notification record
```

**Checkpoint:**
- [ ] New user can sign up
- [ ] Preferences save correctly
- [ ] Subscriptions created
- [ ] Notifications sent
- [ ] Email received
- [ ] History visible in dashboard

---

### **Day 20: Monitor & Optimize**

```bash
# 1. Check CloudWatch metrics
aws-vault exec tennis -- aws cloudwatch get-metric-statistics \
  --namespace AWS/Lambda \
  --metric-name Duration \
  --dimensions Name=FunctionName,Value=stream-handler \
  --start-time 2024-12-20T00:00:00Z \
  --end-time 2024-12-21T00:00:00Z \
  --period 3600 \
  --statistics Average,Maximum

# 2. Check costs
aws-vault exec tennis -- aws ce get-cost-and-usage \
  --time-period Start=2024-12-01,End=2024-12-31 \
  --granularity MONTHLY \
  --metrics BlendedCost \
  --group-by Type=SERVICE

# 3. Check DynamoDB usage
aws-vault exec tennis -- aws dynamodb describe-table \
  --table-name CourtSubscription \
  --query 'Table.[ItemCount,TableSizeBytes]'

# 4. Check Lambda errors
aws-vault exec tennis -- aws logs filter-log-events \
  --log-group-name /aws/lambda/stream-handler \
  --filter-pattern "ERROR" \
  --start-time $(($(date +%s) - 86400))000  # Last 24 hours

# 5. Set up alarms
aws-vault exec tennis -- aws cloudwatch put-metric-alarm \
  --alarm-name tennis-stream-handler-errors \
  --alarm-description "Alert on stream handler errors" \
  --metric-name Errors \
  --namespace AWS/Lambda \
  --statistic Sum \
  --period 300 \
  --evaluation-periods 1 \
  --threshold 1 \
  --comparison-operator GreaterThanThreshold \
  --dimensions Name=FunctionName,Value=stream-handler
```

**Checkpoint:**
- [ ] All metrics look healthy
- [ ] Costs within budget (<£2/month)
- [ ] No errors in logs
- [ ] Alarms configured
- [ ] Performance acceptable

---

## Rollback Plan

### **If Migration Fails**

```bash
# 1. Keep old CDK stack running in parallel
# DO NOT destroy old stack until migration validated

# 2. If issues with Amplify Gen 3:
# Delete Amplify stacks
aws-vault exec tennis -- aws cloudformation delete-stack \
  --stack-name amplify-tennisapp-main

# 3. Revert to old system
cd legacy/infrastructure
aws-vault exec tennis -- cdk deploy

# 4. Update DNS if using custom domain
# Point back to old Amplify app or S3+CloudFront
```

---

## Post-Migration Cleanup

### **After 1 Week of Successful Production**

```bash
# 1. Backup old DynamoDB tables
aws-vault exec tennis -- aws dynamodb create-backup \
  --table-name tennis-court-users \
  --backup-name final-backup-before-deletion

# 2. Delete old CDK stack
cd legacy/infrastructure
aws-vault exec tennis -- cdk destroy

# 3. Delete legacy/ directory
git rm -rf legacy/
git commit -m "Remove legacy CDK infrastructure"

# 4. Update documentation
# - Mark old docs as deprecated
# - Update README with new Amplify Gen 3 instructions
```

---

## Troubleshooting

### **Issue: Sandbox Won't Start**

```bash
# Check Node version
node --version  # Should be 22+

# Clear Amplify cache
rm -rf node_modules/.amplify

# Reinstall dependencies
npm install

# Try again
npx ampx sandbox
```

---

### **Issue: DynamoDB Streams Not Triggering**

```bash
# Verify stream enabled
aws-vault exec tennis -- aws dynamodb describe-table \
  --table-name CourtAvailability \
  --query 'Table.StreamSpecification'

# Should show:
# {
#   "StreamEnabled": true,
#   "StreamViewType": "NEW_AND_OLD_IMAGES"
# }

# If not, enable manually:
aws-vault exec tennis -- aws dynamodb update-table \
  --table-name CourtAvailability \
  --stream-specification StreamEnabled=true,StreamViewType=NEW_AND_OLD_IMAGES
```

---

### **Issue: Subscriptions Not Queried**

```bash
# Check subscriptions exist
aws-vault exec tennis -- aws dynamodb scan \
  --table-name CourtSubscription \
  --limit 10

# Check stream handler logs
aws-vault exec tennis -- aws logs tail /aws/lambda/stream-handler --follow

# Look for query results
# Should see: "Found X subscriptions"
```

---

### **Issue: Frontend Can't Connect to API**

```bash
# Check amplify_outputs.json exists
cat amplify_outputs.json

# Should have aws_appsync_graphqlEndpoint

# Check CORS
# AppSync should allow your frontend domain

# Check authentication
# User should be logged in and JWT valid
```

---

## Success Criteria

### **Migration Complete When:**

- [ ] All 4 tables deployed via Amplify Gen 3
- [ ] All 6 Lambda functions migrated and working
- [ ] Frontend deployed to Amplify Hosting
- [ ] Can sign up, set preferences, receive notifications
- [ ] Costs <£2/month for 10 users
- [ ] No errors in production for 72 hours
- [ ] All existing users migrated successfully
- [ ] Old CDK stack destroyed

---

## Timeline Summary

| Phase | Duration | Key Deliverable |
|-------|----------|-----------------|
| Phase 1: Setup | 5 days | Amplify Gen 3 initialized, tables created |
| Phase 2: Lambdas | 5 days | All functions migrated, end-to-end working |
| Phase 3: Frontend | 5 days | React app with dashboard, preferences, history |
| Phase 4: Production | 5 days | Deployed, users migrated, old stack destroyed |
| **Total** | **20 days** | **Full migration complete** |

---

## Next Steps

1. **Review this guide** with team
2. **Schedule migration kickoff** meeting
3. **Assign tasks** per phase
4. **Create feature branch**: `feature/amplify-gen3-migration`
5. **Start Phase 1** when ready

---

**Document Version:** 1.0  
**Status:** Ready for Execution  
**Author:** Migration Team  
**Date:** December 2024
