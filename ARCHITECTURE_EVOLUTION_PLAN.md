# Tennis App Architecture Evolution Plan

**Date:** December 2024  
**Purpose:** Plan the evolution from a backend-only notification system to a full-stack application with frontend, API, and authentication

---

## Current State Assessment

### What You Have Today (Phase 0)

**Architecture Pattern:** Event-driven serverless notification system

```
EventBridge Scheduler (every 15 min)
    ↓
Orchestrator Lambda → SQS (court-check-queue)
    ↓
Worker Lambda → DynamoDB (state table)
    ↓
DynamoDB Streams
    ↓
Stream Handler Lambda → SQS (user-notification-queue)
    ↓
Notifier Lambda → SES (email)
```

**AWS Services:**
- 4 Lambda functions (orchestrator, worker, stream-handler, notifier)
- 2 DynamoDB tables (users, state)
- 2 SQS queues (court-check, user-notification) + DLQs
- DynamoDB Streams for change detection
- SES for email
- EventBridge for scheduling

**User Management:** Manual DynamoDB item creation via AWS CLI

**Strengths:**
✅ Serverless and cost-efficient (<£1/month)  
✅ Event-driven architecture with proper decoupling  
✅ State management with diff-based change detection  
✅ Idempotent notifications (lastNotifiedSlots tracking)  
✅ Proper error handling (DLQs, retry logic)  
✅ Infrastructure as Code (CDK)  

**Gaps for a Full Application:**
❌ No user-facing frontend  
❌ No authentication/authorization  
❌ No REST API for programmatic access  
❌ No self-service user registration  
❌ No way for users to manage preferences via UI  
❌ No mobile app support  

---

## Target State: Full-Stack Application

### Proposed Architecture (Phase 1)

```
┌─────────────────────────────────────────────────────────────────┐
│                        FRONTEND LAYER                           │
├─────────────────────────────────────────────────────────────────┤
│  React Web App (AWS Amplify Hosting)                           │
│  - User registration & login                                     │
│  - Manage court preferences                                      │
│  - View notification history                                     │
│  - Pause/resume notifications                                    │
└─────────────────────────────────────────────────────────────────┘
                            │ HTTPS
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│                       API GATEWAY LAYER                          │
├─────────────────────────────────────────────────────────────────┤
│  API Gateway REST API (or HTTP API for lower cost)             │
│  - Cognito JWT Authorizer (auth required for all endpoints)    │
│  - Request validation & rate limiting                           │
│  - CORS configuration                                            │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│                      BACKEND API LAYER                           │
├─────────────────────────────────────────────────────────────────┤
│  API Lambda Functions:                                          │
│  • POST   /register        - Create user account                │
│  • GET    /user            - Get user profile & preferences     │
│  • PUT    /user/preferences - Update court/time preferences     │
│  • PATCH  /user/active     - Pause/resume notifications         │
│  • GET    /courts          - List available courts              │
│  • GET    /notifications   - Get notification history           │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│                     AUTHENTICATION LAYER                         │
├─────────────────────────────────────────────────────────────────┤
│  Amazon Cognito User Pool                                       │
│  - Email/password authentication                                 │
│  - Email verification                                            │
│  - Password reset flow                                           │
│  - JWT token issuance                                            │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│                         DATA LAYER                               │
├─────────────────────────────────────────────────────────────────┤
│  DynamoDB Tables:                                               │
│  • tennis-court-users (partition key: userId = Cognito sub)    │
│  • tennis-court-availability-state (existing)                  │
│  • tennis-notification-history (NEW - audit trail)             │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│                   NOTIFICATION ENGINE (EXISTING)                 │
├─────────────────────────────────────────────────────────────────┤
│  EventBridge → Orchestrator → Worker → Stream Handler → Notifier│
│  (No changes needed - continues to work as-is)                  │
└─────────────────────────────────────────────────────────────────┘
```

---

## Detailed Component Design

### 1. Frontend: React Web App

**Technology Choice:** React + TypeScript + Vite

**Hosting:** AWS Amplify Hosting
- Automatic CI/CD from Git
- Free SSL certificate
- CloudFront CDN distribution
- ~£1/month for hobby usage

**Key Pages:**
```
/                      Landing page (public)
/signup                User registration
/login                 Sign in
/dashboard             User dashboard (protected)
  - View current preferences
  - Edit court selection
  - Edit day/time windows
  - View notification history
  - Pause/resume notifications
  - Account settings
```

**Authentication Flow:**
1. User signs up → Cognito sends verification email
2. User verifies email → Cognito account active
3. User logs in → Cognito issues JWT tokens (ID token + access token)
4. Frontend stores tokens in localStorage/sessionStorage
5. All API calls include `Authorization: Bearer <access_token>` header

**State Management:** 
- React Context API (simple, no need for Redux yet)
- React Query for API data fetching & caching

---

### 2. API Layer: API Gateway + Lambda

**API Gateway Choice:** HTTP API (cheaper than REST API, still has JWT authorizers)

**Base URL:** `https://api.tennis-app.yourdomain.com` (custom domain optional)

**Endpoints:**

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/register` | No | Create user account & preferences |
| GET | `/user` | Yes | Get user profile |
| PUT | `/user/preferences` | Yes | Update court/time preferences |
| PATCH | `/user/active` | Yes | Toggle notifications on/off |
| GET | `/courts` | Yes | List all available courts |
| GET | `/notifications/history` | Yes | Get past notifications |

**Example Lambda Handler (TypeScript):**

```typescript
// lambda/api/src/handlers/getUserPreferences.ts

import { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  // Extract Cognito user ID from JWT claims
  const userId = event.requestContext.authorizer?.jwt.claims.sub;
  
  if (!userId) {
    return {
      statusCode: 401,
      body: JSON.stringify({ error: "Unauthorized" }),
    };
  }

  // Fetch user from DynamoDB
  const result = await docClient.send(
    new GetCommand({
      TableName: process.env.USERS_TABLE_NAME!,
      Key: { userId },
    })
  );

  if (!result.Item) {
    return {
      statusCode: 404,
      body: JSON.stringify({ error: "User not found" }),
    };
  }

  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*", // Configure properly in production
    },
    body: JSON.stringify(result.Item),
  };
};
```

---

### 3. Authentication: Amazon Cognito

**User Pool Configuration:**
- **Sign-in options:** Email only (no username)
- **Password policy:** Minimum 8 characters, require uppercase, lowercase, number
- **MFA:** Optional (not required for hobby project, but recommended)
- **Email verification:** Required before first sign-in
- **Attributes:**
  - email (required, used as username)
  - name (required)
  - custom:preferredCourts (optional - could store as JSON string)

**App Client:**
- **Auth flows:** USER_PASSWORD_AUTH (standard sign-in)
- **Token expiry:** Access token 1 hour, Refresh token 30 days
- **Callback URLs:** `http://localhost:5173`, `https://your-app.amplifyapp.com`
- **Sign-out URLs:** Same as above

**Integration with API Gateway:**
```typescript
// In CDK stack:

const userPool = new cognito.UserPool(this, "UserPool", {
  userPoolName: "tennis-app-users",
  selfSignUpEnabled: true,
  signInAliases: { email: true },
  autoVerify: { email: true },
  passwordPolicy: {
    minLength: 8,
    requireUppercase: true,
    requireLowercase: true,
    requireDigits: true,
    requireSymbols: false,
  },
  standardAttributes: {
    email: { required: true, mutable: false },
    fullname: { required: true, mutable: true },
  },
});

const userPoolClient = userPool.addClient("WebClient", {
  authFlows: {
    userPassword: true,
    userSrp: true, // Secure Remote Password
  },
  generateSecret: false, // No secret for web apps
  accessTokenValidity: cdk.Duration.hours(1),
  refreshTokenValidity: cdk.Duration.days(30),
});

// API Gateway authorizer
const authorizer = new apigatewayv2.HttpJwtAuthorizer(
  "CognitoAuthorizer",
  `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
  {
    jwtAudience: [userPoolClient.userPoolClientId],
  }
);
```

---

### 4. Data Model Changes

**Existing Table: `tennis-court-users`**

**Current schema:**
```typescript
{
  userId: string;          // UUID
  email: string;
  name: string;
  courts: string[];
  days: string[];          // DEPRECATED - replaced by dayTimeWindows
  hourStart: number;       // DEPRECATED
  hourEnd: number;         // DEPRECATED
  dayTimeWindows: Array<{
    day: number;           // 0-6 (Sunday-Saturday)
    hourStart: number;
    hourEnd: number;
  }>;
  active: boolean;
  createdAt: string;
  lastNotifiedAt?: string;
  lastNotifiedSlots?: string[];
}
```

**New schema (with Cognito integration):**
```typescript
{
  userId: string;          // NOW: Cognito sub (from JWT)
  email: string;           // From Cognito
  name: string;            // From Cognito
  courts: string[];
  dayTimeWindows: Array<{
    day: number;
    hourStart: number;
    hourEnd: number;
  }>;
  active: boolean;
  createdAt: string;
  updatedAt: string;       // NEW
  lastNotifiedAt?: string;
  lastNotifiedSlots?: string[];
  emailVerified: boolean;  // NEW - synced from Cognito
}
```

**New Table: `tennis-notification-history`**

Purpose: Audit trail of sent notifications

```typescript
{
  notificationId: string;     // Partition key: UUID
  userId: string;              // GSI partition key
  sentAt: string;              // Sort key: ISO timestamp
  slotCount: number;
  courts: string[];            // Which courts were in notification
  deliveryStatus: "sent" | "failed" | "bounced";
  sesMessageId?: string;
  ttl: number;                 // Auto-delete after 90 days
}
```

**GSI:** `userId-sentAt-index` for querying user's notification history

---

### 5. Migration Strategy

**Phase 1a: Add API Layer (Backend First)**
1. Create Cognito User Pool
2. Create API Gateway HTTP API with JWT authorizer
3. Create API Lambda functions (GET /user, PUT /user/preferences, etc.)
4. Update DynamoDB schema to use Cognito sub as userId
5. Test API with Postman/curl

**Phase 1b: Build Frontend**
1. Create React app with Vite
2. Install AWS Amplify JS library for Cognito auth
3. Build sign-up/sign-in flows
4. Build dashboard UI
5. Connect to API Gateway endpoints
6. Deploy to Amplify Hosting

**Phase 1c: Connect Notification Engine**
1. Update notifier Lambda to write to notification-history table
2. Add API endpoint `GET /notifications/history`
3. Display notification history in frontend dashboard

**Phase 2: Mobile App (Optional)**
1. Build React Native app (or Flutter)
2. Use same Cognito User Pool
3. Use same API Gateway endpoints
4. Add push notifications via SNS (future enhancement)

---

## Cost Estimate (Phase 1 Full Stack)

| Service | Usage | Monthly Cost |
|---------|-------|--------------|
| **Existing (Phase 0)** | | |
| Lambda (4 functions) | 3K invocations/month | £0 (free tier) |
| DynamoDB | 2 tables, pay-per-request | £0.50 |
| SQS | 2 queues, 3K messages/month | £0 (free tier) |
| SES | 10 emails/day | £0.03 |
| **New (Phase 1)** | | |
| Cognito | 10 active users | £0 (free tier: <50K MAU) |
| API Gateway (HTTP API) | 1K requests/month | £0 (free tier: 1M requests) |
| Lambda (API functions) | 1K invocations/month | £0 (free tier) |
| Amplify Hosting | 5GB storage, 15GB bandwidth | £1.00 |
| **Total** | | **~£1.50/month** |

Still well under your £5/month budget!

---

## Security Considerations

### 1. Authentication & Authorization
✅ Cognito handles password hashing, token issuance  
✅ API Gateway validates JWT before Lambda execution  
✅ Lambda functions only receive authenticated requests  
✅ userId from JWT prevents user impersonation  

### 2. API Security
✅ HTTPS only (enforced by API Gateway)  
✅ CORS properly configured (whitelist frontend domain)  
✅ Rate limiting on API Gateway (prevent abuse)  
✅ Input validation in Lambda handlers  

### 3. Data Protection
✅ DynamoDB encrypted at rest (AWS-managed keys)  
✅ No sensitive data in logs (redact email addresses)  
✅ User can delete their account (GDPR compliance)  

### 4. IAM Least Privilege
✅ API Lambdas only have read/write access to users table  
✅ Notifier Lambda has SES send permission  
✅ Frontend has no AWS credentials (uses Cognito tokens)  

---

## Well-Architected Review Findings

### Operational Excellence
⚠️ **Medium Risk:** No CloudWatch alarms for Lambda errors  
**Recommendation:** Add alarms for DLQ depth, Lambda errors, API 5xx responses

✅ **Strength:** Infrastructure as Code (CDK)  
✅ **Strength:** Structured logging in Lambda functions

### Security
⚠️ **High Risk:** No authentication layer (manual DynamoDB access)  
**Recommendation:** Implement Cognito + API Gateway (addressed in Phase 1)

⚠️ **Medium Risk:** SES permissions too broad (`resources: ["*"]`)  
**Recommendation:** Restrict to specific sender email or domain

✅ **Strength:** DLQs for failed messages (data loss prevention)  
✅ **Strength:** No hardcoded secrets

### Reliability
⚠️ **Medium Risk:** No multi-AZ deployment consideration  
**Note:** For hobby project with standard criticality, single-region is acceptable

✅ **Strength:** Idempotent notification logic (lastNotifiedSlots)  
✅ **Strength:** Retry logic via SQS + DLQs  
✅ **Strength:** DynamoDB TTL prevents unbounded data growth

### Performance Efficiency
✅ **Strength:** Event-driven architecture minimizes cold starts  
✅ **Strength:** SQS batch processing for efficiency  
✅ **Strength:** DynamoDB on-demand billing (no over-provisioning)

⚠️ **Low Risk:** Notifier scans users table (acceptable for <100 users, consider GSI if scaling)

### Cost Optimization
✅ **Strength:** Serverless architecture with pay-per-use  
✅ **Strength:** DynamoDB TTL for automatic cleanup  
✅ **Strength:** HTTP API cheaper than REST API  

⚠️ **Low Risk:** Amplify Hosting has fixed cost component (£1/month)  
**Alternative:** Use S3 + CloudFront if want to optimize further (~£0.10/month)

### Sustainability
✅ **Strength:** Minimal compute resources (Lambdas idle most of time)  
✅ **Strength:** Efficient polling (every 15 min, not every minute)

---

## Implementation Roadmap

### Week 1: API Backend
- [ ] Create Cognito User Pool & App Client
- [ ] Create API Gateway HTTP API
- [ ] Implement `/register` Lambda (create user in DynamoDB + Cognito)
- [ ] Implement `/user` Lambda (get preferences)
- [ ] Implement `/user/preferences` Lambda (update preferences)
- [ ] Test with Postman/curl

### Week 2: Frontend Foundation
- [ ] Create React app with Vite
- [ ] Install AWS Amplify JS SDK
- [ ] Build sign-up page with email verification
- [ ] Build sign-in page with Cognito authentication
- [ ] Store JWT tokens in localStorage
- [ ] Build protected route wrapper

### Week 3: Dashboard UI
- [ ] Build dashboard layout
- [ ] Fetch and display user preferences
- [ ] Build court selection UI (checkboxes)
- [ ] Build day/time window editor
- [ ] Implement pause/resume toggle
- [ ] Connect to API endpoints

### Week 4: Notification History
- [ ] Update notifier Lambda to write to history table
- [ ] Create `GET /notifications/history` API endpoint
- [ ] Build notification history UI in dashboard
- [ ] Deploy frontend to Amplify
- [ ] End-to-end testing

---

## CDK Stack Structure (Proposed)

```
infrastructure/
├── lib/
│   ├── tennis-auth-stack.ts         # Cognito User Pool
│   ├── tennis-api-stack.ts          # API Gateway + API Lambdas
│   ├── tennis-notifier-stack.ts     # Existing notification engine
│   └── tennis-frontend-stack.ts     # Amplify Hosting (optional)
├── bin/
│   └── tennis-app.ts                # Main CDK app (deploys all stacks)
└── test/
    └── *.test.ts                    # CDK infrastructure tests
```

---

## Next Steps

### Decision Points

1. **Frontend framework choice:**
   - React (recommended - widely supported, good Cognito integration)
   - Vue (lighter, simpler learning curve)
   - Svelte (smallest bundle size)

2. **API Gateway type:**
   - HTTP API (recommended - cheaper, simpler)
   - REST API (more features: request validation, API keys)

3. **Hosting:**
   - Amplify Hosting (recommended - easiest CI/CD)
   - S3 + CloudFront (cheapest, more manual setup)

4. **Custom domain:**
   - Use default Amplify/API Gateway URLs (free)
   - Register custom domain via Route 53 (~£10/year)

### Questions for You

1. Do you want to start with backend (API) or frontend first?
2. Have you used React before, or prefer a different framework?
3. Do you plan to add a mobile app eventually?
4. Do you want to keep the custom domain budget minimal, or invest in a proper domain?
5. Should we add an admin panel for viewing all users (future enhancement)?

---

## References

- [AWS Amplify Hosting Docs](https://docs.aws.amazon.com/amplify/latest/userguide/welcome.html)
- [Amazon Cognito User Pools](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-identity-pools.html)
- [API Gateway HTTP API with JWT Authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)
- [AWS Amplify JS Library](https://docs.amplify.aws/javascript/)
