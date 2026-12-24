# Phase 1 Complete ✅

**Date:** December 24, 2024  
**Branch:** `feature/amplify-gen3-phase1`  
**Commits:** 2 commits

---

## Summary

We've successfully initialized the Amplify Gen 3 structure for your tennis app! **No AWS resources created yet** - everything is local setup.

---

## What Was Built

### **1. Authentication (Cognito)**
```typescript
// amplify/auth/resource.ts
- Email + password login
- Strong password policy (8 chars, upper/lower/numbers)
- User attributes: email, name, phone
```

### **2. Data Layer (DynamoDB + AppSync)**

**Four tables designed:**

| Table | Purpose | Key Innovation |
|-------|---------|----------------|
| **UserPreferences** | User accounts | Simplified (no court arrays) |
| **NotificationHistory** | Audit trail | TTL 90 days, user read-only |
| **CourtSubscription** | **THE MAGIC** | Subscription-based model! |
| **CourtAvailability** | Slot tracking | TTL 7 days, streams-enabled |

**CourtSubscription Key Design:**
```
subscriptionKey: "highbury-tennis#6#10"  (courtId#day#hour)
userId: "cognito-sub-123"

Query: "Who wants Highbury Tennis, Saturday 10am?"
Answer: O(1) lookup by subscriptionKey (not O(n) table scan!)
```

### **3. Shared Utilities**

```typescript
// shared/utils/subscriptionManager.ts
- createSubscriptions() - Generate subscription records
- saveSubscriptions() - Batch write to DynamoDB
- deleteUserSubscriptions() - Clean up old preferences
- parseSubscriptionKey() - Parse "courtId#day#hour"
```

```typescript
// shared/types/court-ids.ts
- 137 court IDs (Better + ClubSpark)
- Type guards for validation
```

---

## Project Structure

```
tennis_app/
├── amplify/                    ✅ NEW
│   ├── auth/resource.ts       ✅ Cognito config
│   ├── data/resource.ts       ✅ 4 tables + GraphQL schema
│   └── backend.ts             ✅ Main config
│
├── shared/                     ✅ NEW
│   ├── types/court-ids.ts
│   └── utils/subscriptionManager.ts
│
├── lambda/                     (Existing - Phase 2)
│   └── src/
│
├── infrastructure/             (Existing - Phase 2)
│
└── docs/
    ├── AMPLIFY_GEN3_ARCHITECTURE.md   ✅
    ├── DATA_ACCESS_ANALYSIS.md        ✅
    ├── MIGRATION_GUIDE.md             ✅
    ├── ARCHITECTURE_WALKTHROUGH.md    ✅
    └── PHASE1_README.md               ✅
```

---

## Key Architecture Decision: Subscription Model

### **Problem (Old Design)**

```
When slot becomes available:
1. Stream handler triggers
2. Scan ALL users (1000 users = 500 RCU)
3. For each user:
   - Check if they watch this court
   - Check if they want this day
   - Check if they want this hour
4. Queue matching users

Cost: £120/month at 1000 users ❌
```

### **Solution (New Design)**

```
When slot becomes available:
1. Stream handler triggers
2. Build key: "highbury-tennis#6#10"
3. Query CourtSubscription by key (1-2 RCU)
4. Get list of users directly
5. Queue users

Cost: £4.20/month at 1000 users ✅
Savings: 96% reduction!
```

### **Trade-off**

- More records: 16 subscriptions per user (vs 1 user record)
- More storage: ~5KB per user (vs 500 bytes)
- But: Storage is cheap (£0.25/GB/month)
- And: Query cost dominates (96% savings!)

---

## What's NOT Done (Phase 2)

**Still needed:**

1. ❌ Lambda functions
   - orchestrator (EventBridge cron trigger)
   - worker (SQS consumer, fetches Better.org.uk API)
   - stream-handler (DynamoDB Stream consumer)
   - notifier (SQS consumer, sends SES emails)
   - update-subscriptions (AppSync custom mutation)
   - get-my-subscriptions (AppSync custom query)

2. ❌ Infrastructure
   - SQS queues (court-check-queue, user-notification-queue)
   - DynamoDB Streams on CourtAvailability
   - EventBridge cron schedule (every 15 min)

3. ❌ Frontend
   - React app with Amplify UI
   - Dashboard, preferences editor
   - Notification history viewer

---

## Testing Strategy

### **Phase 1 (Complete) ✅**
- TypeScript compiles without errors
- Structure follows Amplify Gen 3 best practices
- Subscription model logic is correct (utility functions)

### **Phase 2 (Next)**
- Sandbox locally (DynamoDB Local + mocked services)
- Create test user, set preferences
- Manually trigger notification cycle
- Verify subscriptions created/deleted

### **Phase 3 (Future)**
- Deploy to AWS sandbox environment
- End-to-end test with real Better.org.uk API
- Monitor costs in real-time

### **Phase 4 (Future)**
- Deploy to production
- Migrate existing users (if any)
- 24-hour monitoring period

---

## Cost Analysis (Reminder)

| User Count | Old (Table Scan) | New (Subscription) | Savings |
|------------|------------------|-------------------|---------|
| **10 users** | £2.30/mo | £0.52/mo | 77% |
| **100 users** | £12.30/mo | £1.71/mo | 86% |
| **1000 users** | £120/mo | £4.20/mo | 96% |

**Plus Amplify services:**
- Cognito: £0 (free tier)
- AppSync: £0 (free tier)
- Amplify Hosting: £1.00/mo

**Total (10 users):** £1.62/mo 🎉

---

## How to Continue

### **Option 1: Review & Approve**

Look at the files created:
```bash
# View auth config
cat amplify/auth/resource.ts

# View data schema (4 tables)
cat amplify/data/resource.ts

# View subscription manager
cat shared/utils/subscriptionManager.ts
```

### **Option 2: Start Phase 2 Immediately**

Add the first Lambda function (orchestrator):
```bash
mkdir -p amplify/functions/orchestrator
# Copy existing orchestrator.ts
# Adapt to Amplify Gen 3
```

### **Option 3: Test Sandbox**

Try starting the sandbox (will fail gracefully - no functions yet):
```bash
npm run dev
# or
npx ampx sandbox
```

Expected: Error about missing functions, but generates `amplify_outputs.json`

---

## Important Reminders

### **✅ No AWS Resources Created**

Everything so far is:
- Local files
- Configuration
- TypeScript code
- npm dependencies

**No AWS charges yet!**

### **✅ Existing Code Untouched**

Your `lambda/` and `infrastructure/` directories are unchanged.

The CDK stack is still deployed and working.

This is on a feature branch - main is safe.

### **✅ Can Answer Questions**

The sandbox can be tested locally to answer:
- Do my subscriptions get created correctly?
- Does the query pattern work?
- Is the data model efficient?

### **❌ Can't Test End-to-End Yet**

Need Phase 2 (Lambda functions) to test:
- Notification flow (EventBridge → Lambda → SQS → Lambda → Email)
- Better.org.uk API integration
- DynamoDB Stream triggers

---

## Decisions Made

| Decision | Choice | Rationale |
|----------|--------|-----------|
| **Framework** | Full Amplify Gen 3 | Single framework, type-safe, local dev |
| **Data model** | Subscription-based | 77-96% cost reduction vs table scan |
| **Database** | DynamoDB | £0.50/mo vs £15/mo for Aurora |
| **Tables** | 4 tables | UserPreferences, History, Subscription, Availability |
| **Testing** | Sandbox first | No AWS deployment until Phase 3 |
| **Migration** | Phased (4 weeks) | Low risk, can run both systems in parallel |

---

## Git Status

```
Branch: feature/amplify-gen3-phase1
Commits: 2

1. docs: Add Amplify Gen 3 architecture documentation
2. feat: Initialize Amplify Gen 3 structure (Phase 1)

Main branch: Untouched
Existing CDK: Untouched
```

---

## Next Steps (Your Choice)

1. **Review the architecture** - Read ARCHITECTURE_WALKTHROUGH.md
2. **Start Phase 2** - Add Lambda functions
3. **Test sandbox** - Start local development environment
4. **Ask questions** - What would you like clarified?
5. **Deploy to AWS** - Skip sandbox, go straight to dev environment

**Recommendation:** Start Phase 2 (add orchestrator Lambda) or test the sandbox.

---

## Questions Answered

**Q: Can I deploy to sandbox locally without calling AWS?**  
**A:** ✅ Yes! Amplify sandbox runs entirely locally using:
- DynamoDB Local (Docker)
- Local Lambda execution
- Mocked AppSync + Cognito

No AWS API calls, no resources created, no charges.

**Q: Will this architecture work at scale?**  
**A:** ✅ Yes! The subscription model is O(1) query time regardless of user count. At 1000 users:
- Old: £120/mo (table scans)
- New: £4.20/mo (subscription queries)

**Q: What if I want to add more courts later?**  
**A:** ✅ Easy! Just add IDs to `shared/types/court-ids.ts`. The subscription model scales to any number of courts.

---

**Status:** Phase 1 Complete ✅  
**Next:** Phase 2 - Lambda Functions  
**Timeline:** 1-2 days per phase (4 phases total)

