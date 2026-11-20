# Automated Tennis Court Booking - Technical Plan

## Overview
Extend the existing notification system to automatically book tennis courts when availability is detected, with user preferences for auto-booking rules and payment card storage.

## Current System
- ✅ Monitors Better.org.uk API for court availability
- ✅ Sends email notifications when courts match user preferences
- ✅ Per-user preferences stored in DynamoDB (courts, days, time windows)

## Authentication & Login Requirements

### Does Better.org.uk Require Login?
**Yes, authentication is required for booking:**
- Better requires a free account to make bookings ([source](https://www.better.org.uk/try-sport))
- Bookings require authentication via Better UK app or website
- Payment is required at time of booking
- Members get 7-day advance booking; non-members get 5 days

### Authentication Options

#### Option 1: Session-Based (Browser Automation)
**Approach:** Use Puppeteer/Playwright to automate browser login
- **Pros:**
  - Works with existing Better.org.uk web interface
  - Can handle cookie-based sessions
  - Can navigate standard login flow
- **Cons:**
  - Brittle - breaks if UI changes
  - Slower execution (headless browser overhead)
  - Higher Lambda memory/timeout requirements
  - Against Better's Terms of Service (likely)
  - Risk of account suspension

#### Option 2: API-Based (Reverse Engineer)
**Approach:** Capture and replicate Better's API authentication
- **Pros:**
  - Faster, more reliable
  - Lower resource usage
  - Direct API calls
- **Cons:**
  - Requires reverse engineering their API
  - Undocumented, may change without notice
  - Uncertain authentication mechanism (JWT, OAuth, session cookies?)
  - Against Better's Terms of Service (likely)
  - Risk of account suspension

#### Option 3: Official API (Request Access)
**Approach:** Contact Better.org.uk to request official API access
- **Pros:**
  - Legitimate, ToS-compliant approach
  - Stable, documented interface
  - Support available
- **Cons:**
  - May not be available for individual users
  - May require business justification
  - Approval process could take time
  - May have usage limits or costs

### Recommended Authentication Strategy

**Phase 1 (Current):** Manual booking via email notifications
- ✅ Already implemented
- ✅ ToS-compliant
- ✅ No authentication issues
- User clicks through to book

**Phase 2 (If pursuing automation):**
1. Investigate Better's mobile app API (easier to reverse engineer than web)
2. Check if Better has a developer program or API partnership
3. Test with Puppeteer for proof-of-concept (private use only)

## Card Details Storage & Security

### Storage Requirements
Each user would need to store:
- Card number (PAN) - **NEVER store in plain text**
- Expiry date
- CVV - **NEVER store per PCI-DSS**
- Cardholder name
- Billing address

### PCI-DSS Compliance Concerns

**Critical:** Storing credit card details requires PCI-DSS compliance, which includes:
- Encrypted storage (AES-256 minimum)
- Key management with AWS KMS
- Tokenization (recommended over raw storage)
- Secure transmission (TLS 1.2+)
- Access controls and audit logging
- Regular security assessments
- Network segmentation

**Our current setup (Lambda + DynamoDB) is NOT PCI-DSS compliant out of the box.**

### Recommended Payment Solutions

#### Option 1: Stripe (Recommended)
**Use Stripe's Card Vault & Payment Intents API:**
```typescript
// User adds card through Stripe hosted form
const paymentMethod = await stripe.paymentMethods.create({
  type: 'card',
  card: { token: 'tok_visa' }  // From Stripe.js frontend
});

// Store only the payment method ID in DynamoDB
user.stripePaymentMethodId = paymentMethod.id;

// When booking, charge through Stripe
await stripe.paymentIntents.create({
  amount: slotPrice,
  currency: 'gbp',
  payment_method: user.stripePaymentMethodId,
  customer: user.stripeCustomerId
});
```

**Pros:**
- Stripe handles PCI compliance
- Secure card tokenization
- Only store non-sensitive tokens in DynamoDB
- Strong fraud detection
- Well-documented API

**Cons:**
- Better.org.uk likely doesn't accept Stripe
- Would need to proxy payment through our system
- Adds transaction fees (1.5% + 20p UK domestic cards)

#### Option 2: AWS Payment Cryptography
**Use AWS Payment Cryptography service for card tokenization:**
```typescript
// Tokenize card (AWS handles encryption)
const token = await paymentCrypto.tokenizeCard({
  cardNumber: '4111111111111111',
  expiryDate: '12/25'
});

// Store token in DynamoDB
user.cardToken = token.id;

// Detokenize when booking
const cardDetails = await paymentCrypto.detokenizeCard(user.cardToken);
```

**Pros:**
- AWS-native solution
- Designed for PCI compliance
- Integrated with KMS
- No third-party dependencies

**Cons:**
- Still need to handle CVV (can't store per PCI)
- Complex setup and key management
- Higher cost than Stripe for low volume

#### Option 3: AWS Secrets Manager (Encrypted Storage)
**Store encrypted card details in Secrets Manager:**
```typescript
// Store card (encrypted by AWS KMS)
await secretsManager.createSecret({
  Name: `user/${userId}/card`,
  SecretString: JSON.stringify({
    cardNumber: encrypt(cardNumber),
    expiry: '12/25',
    name: 'James Winsey'
    // Note: Cannot store CVV per PCI-DSS
  }),
  KmsKeyId: 'alias/tennis-app-cards'
});
```

**Pros:**
- Automatic encryption with KMS
- Audit logging via CloudTrail
- Rotation support
- Cost-effective ($0.40/secret/month + $0.05 per 10k API calls)

**Cons:**
- Still storing sensitive card data (PCI scope)
- Cannot store CVV
- User would need to enter CVV each time (defeats automation)

### Critical Issues with Automation

1. **CVV Storage:** PCI-DSS prohibits storing CVV after authorization
   - Users would need to enter CVV for each booking
   - Defeats the purpose of full automation

2. **Better.org.uk Payment Flow:**
   - Likely uses Stripe, WorldPay, or similar
   - We can't inject our payment method into their checkout
   - Would need to fill payment form during booking (requires CVV)

3. **Legal/Terms of Service:**
   - Automated booking likely violates Better's ToS
   - Storing credentials violates most service ToS
   - Could result in account suspension

## Proposed Architecture (If Pursuing)

### DynamoDB Schema Extensions

```typescript
interface UserPreferences {
  // Existing fields
  userId: string;
  email: string;
  name: string;
  courts: string[];
  days: number[];
  hourStart: number;
  hourEnd: number;
  active: boolean;
  createdAt: string;
  
  // New fields for auto-booking
  autoBookingEnabled: boolean;
  maxPricePerSlot: number;  // e.g., 12.00 for £12 max
  preferredDuration: number; // minutes, e.g., 60
  autoBookingRules?: {
    onlyWeekdays?: boolean;
    onlyWeekends?: boolean;
    preferredCourts?: string[];  // Priority ordering
    minAdvanceDays?: number;     // e.g., only book if 2+ days ahead
  };
  
  // Payment (if using tokens)
  stripeCustomerId?: string;
  stripePaymentMethodId?: string;  // Never store raw card details
  
  // Better.org.uk credentials (encrypted)
  betterAccountEmail?: string;
  betterPasswordHash?: string;  // Would need to be encrypted in Secrets Manager
  
  // Booking history
  lastBookingAttempt?: string;
  lastSuccessfulBooking?: string;
  bookingCount: number;
}
```

### Lambda Functions

```
┌─────────────────────────────────────────────────────────────┐
│                    EventBridge Schedule                      │
│                   (Every 15-30 minutes)                      │
└────────────────────────────┬────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────┐
│              Lambda: CheckAvailability (existing)            │
│  - Checks Better.org.uk API for court availability          │
│  - Returns list of available slots                          │
└────────────────────────────┬────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────┐
│             Lambda: NotifyOrBook (new/modified)              │
│  - Loads users with matching preferences                    │
│  - For each user:                                           │
│    - If autoBookingEnabled = false → send email            │
│    - If autoBookingEnabled = true → invoke BookingLambda   │
└────────────────────────────┬────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────┐
│                  Lambda: AutoBook (new)                      │
│  - Authenticates with Better.org.uk                         │
│  - Navigates to booking page                                │
│  - Fills payment details (requires CVV input somehow)       │
│  - Completes booking                                        │
│  - Sends confirmation email                                 │
│  - Logs result to DynamoDB                                  │
└─────────────────────────────────────────────────────────────┘
```

### New IAM Policies Required
- `secretsmanager:GetSecretValue` - for retrieving encrypted credentials
- `kms:Decrypt` - for decrypting secrets
- `logs:PutLogEvents` - enhanced logging for booking attempts

### Cost Considerations

**Additional Monthly Costs (estimated for 1 user, 2 bookings/week):**
- Secrets Manager: £0.40/month (card storage)
- Additional Lambda invocations: ~£0.10/month
- Additional CloudWatch logs: ~£0.05/month
- **Total:** ~£0.55/month per user

**For Stripe (if used):**
- £12 court booking → £0.38 fee (1.5% + 20p)
- Would need to charge user £12.38 instead

## Security Best Practices

1. **Never log sensitive data:**
   - Card numbers, CVVs, passwords
   - Use CloudWatch Logs encryption

2. **Encrypt everything:**
   - Use KMS for all sensitive data
   - Rotate keys annually
   - Separate keys per data type

3. **Minimal permissions:**
   - Lambda execution role with least privilege
   - Separate KMS keys for different secrets

4. **Audit trail:**
   - Log all booking attempts
   - CloudTrail for AWS API calls
   - DynamoDB streams for user changes

5. **Rate limiting:**
   - Prevent abuse with API throttling
   - Max bookings per user per day

## Alternative: Semi-Automated Approach

Instead of full automation, consider a **one-click booking** approach:

1. Email notification includes a **secure booking link**
2. Link goes to a simple web UI (hosted on S3 + CloudFront)
3. User clicks "Book Now" button
4. Redirects to Better.org.uk with pre-filled date/time
5. User completes payment themselves

**Benefits:**
- No card storage needed
- No authentication automation
- ToS-compliant
- User maintains control
- Much simpler implementation

## Recommendations

### For Personal Use (Just You)
**Do not implement full automation.** Instead:
1. ✅ Keep current notification system
2. ✅ Add browser bookmarklet for quick booking
3. ✅ Set up mobile push notifications (via SNS)
4. ❌ Don't store card details
5. ❌ Don't automate login

### For Multi-User Service
**Do not proceed** without:
1. Legal review of Better.org.uk Terms of Service
2. PCI-DSS compliance audit
3. Official API access from Better
4. Liability insurance
5. User agreement accepting risks

## Next Steps

### Immediate (Improve Notifications)
- [ ] Add SNS topic for SMS/push notifications
- [ ] Add "Quick Book" deep links to Better.org.uk
- [ ] Add court availability graphs/trends
- [ ] Add user preference management API

### Future (If Pursuing Automation)
- [ ] Contact Better.org.uk about API access
- [ ] Legal review of automation approach
- [ ] Proof-of-concept with Puppeteer (private use only)
- [ ] PCI-DSS scoping assessment
- [ ] Cost-benefit analysis

## Conclusion

**Automated booking is technically feasible but:**
- ⚠️ Legally questionable (likely violates ToS)
- ⚠️ Security complex (PCI-DSS compliance required)
- ⚠️ Maintenance burden (brittle to website changes)
- ⚠️ CVV requirement defeats full automation
- ⚠️ Risk of account suspension

**Recommendation:** Stick with intelligent notifications and one-click booking links. The current system is reliable, compliant, and achieves 90% of the value with 10% of the complexity.
