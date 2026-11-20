w# WhatsApp Integration Options

## Overview
Adding WhatsApp notifications alongside email requires integrating with a WhatsApp Business API provider. Two main options: AWS End User Messaging Social or Twilio.

---

## Option 1: AWS End User Messaging Social (Native AWS)

### Pros
✅ Native AWS service - no third-party dependencies  
✅ Integrates seamlessly with existing Lambda infrastructure  
✅ No additional vendor accounts/billing  
✅ Simple IAM-based permissions  
✅ Available in `us-east-1` (and other regions)

### Cons
❌ **Requires WhatsApp Business Account (WABA)** approval process  
❌ Must verify business with Meta  
❌ Takes 1-2 weeks for approval  
❌ Need business documents/verification  
❌ 24-hour messaging window restriction (unless using templates)

### Requirements
1. **WhatsApp Business Account (WABA)** - requires:
   - Business verification with Meta
   - Business documents (registration, tax ID, etc.)
   - Approval process (1-2 weeks)
   - Dedicated phone number for WhatsApp Business

2. **AWS Setup:**
   - Enable AWS End User Messaging Social
   - Link WABA to AWS account
   - Get phone number ID from AWS

3. **User Data:**
   - Each user needs verified WhatsApp phone number
   - Must be in E.164 format (+447123456789)

### Implementation (TypeScript)

**Add IAM policy to notifier Lambda:**
```typescript
// In infrastructure/lib/tennis-notifier-stack.ts
notifierFunction.addToRolePolicy(
  new iam.PolicyStatement({
    actions: ['social-messaging:SendWhatsAppMessage'],
    resources: ['*'],
  })
);
```

**Update user type:**
```typescript
// In lambda/types/better-api.ts
interface UserPreferences {
  email: string;
  whatsapp?: string; // Optional: +447123456789
  // ... existing fields
}
```

**Send WhatsApp message:**
```typescript
// In lambda/src/notifier.ts
import { SocialMessagingClient, SendWhatsAppMessageCommand } from '@aws-sdk/client-socialmessaging';

const whatsappClient = new SocialMessagingClient({ region: 'us-east-1' });

async function sendWhatsAppNotification(
  phoneNumber: string,
  slots: AvailabilitySlot[]
) {
  const messageText = formatWhatsAppMessage(slots);
  
  const payload = JSON.stringify({
    messaging_product: 'whatsapp',
    to: phoneNumber,
    type: 'text',
    text: { body: messageText }
  });

  const command = new SendWhatsAppMessageCommand({
    originationPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
    message: payload,
    metaApiVersion: 'v20.0'
  });

  return await whatsappClient.send(command);
}

function formatWhatsAppMessage(slots: AvailabilitySlot[]): string {
  const header = `🎾 *Tennis Courts Available!*\n\n`;
  const slotsList = slots
    .map(s => `📅 ${s.date} at ${s.startTime}\n💰 £${s.cost}\n🔗 ${s.bookingUrl}`)
    .join('\n\n');
  return header + slotsList;
}
```

**Cost:** Free within AWS usage, WhatsApp charges apply for message volumes

**Deployment steps:**
1. Apply for WABA and verify business with Meta
2. Link WABA to AWS End User Messaging Social
3. Add phone number ID to Lambda environment variable
4. Update user preferences to include WhatsApp numbers
5. Deploy Lambda with WhatsApp sending code

---

## Option 2: Twilio WhatsApp API

### Pros
✅ **No WABA approval needed** - use Twilio Sandbox immediately  
✅ Instant testing with Sandbox  
✅ Well-documented Node.js SDK  
✅ Simpler business verification (for production)  
✅ Better developer experience  
✅ More flexible messaging options

### Cons
❌ Third-party service (additional vendor)  
❌ Additional cost (Twilio charges per message)  
❌ Need Twilio account and credentials management  
❌ Still need WABA for production (but Twilio handles it)

### Requirements
1. **Twilio Account** (free to start)
2. **Development:** Twilio Sandbox (instant, no approval)
3. **Production:** WhatsApp Business Account (Twilio helps with setup)
4. **User Data:** WhatsApp phone numbers in E.164 format

### Implementation (TypeScript)

**Install Twilio SDK:**
```bash
cd lambda
npm install twilio
```

**Add Twilio credentials to Secrets Manager:**
```bash
aws-vault exec tennis -- aws secretsmanager create-secret \
  --name tennis-notifier/twilio \
  --secret-string '{"accountSid":"AC...","authToken":"...","whatsappFrom":"whatsapp:+14155238886"}'
```

**Grant Lambda permission:**
```typescript
// In infrastructure/lib/tennis-notifier-stack.ts
const twilioSecret = secretsmanager.Secret.fromSecretNameV2(
  this,
  'TwilioSecret',
  'tennis-notifier/twilio'
);
twilioSecret.grantRead(notifierFunction);
```

**Send WhatsApp message:**
```typescript
// In lambda/src/notifier.ts
import twilio from 'twilio';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';

let twilioClient: twilio.Twilio | null = null;
let twilioFrom: string = '';

async function initTwilio() {
  if (!twilioClient) {
    const secretsClient = new SecretsManagerClient({ region: 'eu-west-2' });
    const response = await secretsClient.send(
      new GetSecretValueCommand({ SecretId: 'tennis-notifier/twilio' })
    );
    const secret = JSON.parse(response.SecretString!);
    twilioClient = twilio(secret.accountSid, secret.authToken);
    twilioFrom = secret.whatsappFrom;
  }
  return { client: twilioClient, from: twilioFrom };
}

async function sendWhatsAppNotification(
  phoneNumber: string,
  slots: AvailabilitySlot[]
) {
  const { client, from } = await initTwilio();
  const messageText = formatWhatsAppMessage(slots);
  
  const message = await client.messages.create({
    from: from, // 'whatsapp:+14155238886' (Sandbox) or your number
    to: `whatsapp:${phoneNumber}`, // 'whatsapp:+447123456789'
    body: messageText
  });
  
  return message.sid;
}

function formatWhatsAppMessage(slots: AvailabilitySlot[]): string {
  const header = `🎾 *Tennis Courts Available!*\n\n`;
  const slotsList = slots
    .map(s => `📅 ${s.date} at ${s.startTime}\n💰 £${s.cost}\n🔗 ${s.bookingUrl}`)
    .join('\n\n');
  return header + slotsList;
}
```

**Cost:** 
- Sandbox: Free for testing
- Production: ~$0.005 per message (WhatsApp conversations charged by 24h windows)

**Deployment steps:**
1. Sign up for Twilio account
2. Set up Twilio Sandbox for testing (instant)
3. Add Twilio credentials to AWS Secrets Manager
4. Update Lambda to send WhatsApp messages
5. Test with Sandbox
6. For production: Request WABA through Twilio (easier than direct Meta)

---

## Recommended Approach

**For Immediate Testing:** Use **Twilio Sandbox**
- No approval process
- Test within minutes
- Send messages to your personal WhatsApp

**For Production:** Consider these factors:

| Factor | AWS Native | Twilio |
|--------|-----------|--------|
| Setup time | 1-2 weeks (WABA approval) | Days (Twilio helps) |
| Complexity | Medium | Low |
| Cost | Lower (AWS + WhatsApp fees) | Higher (Twilio markup) |
| Maintenance | AWS-only | Multi-vendor |
| Developer experience | Adequate | Excellent |
| Business verification | Direct with Meta | Through Twilio |

**My recommendation: Start with Twilio**
1. Test immediately with Sandbox
2. Validate the feature works for users
3. Let Twilio handle WABA setup (easier than direct Meta)
4. Consider migrating to AWS native later if cost becomes an issue

---

## Implementation Plan

### Phase 1: Prototype with Twilio Sandbox (1-2 hours)
1. Create Twilio account
2. Join Sandbox (scan QR code)
3. Add Twilio credentials to Secrets Manager
4. Update notifier Lambda to send both email + WhatsApp
5. Test with your personal WhatsApp number

### Phase 2: Update User Schema (30 min)
1. Add optional `whatsapp` field to UserPreferences type
2. Update seed data with your WhatsApp number
3. Update notifier logic to check for whatsapp field

### Phase 3: Production (when ready)
1. Apply for WABA through Twilio
2. Verify business
3. Switch from Sandbox number to production number
4. Update environment variables

---

## Code Changes Required

### 1. Update Types
```typescript
// lambda/types/better-api.ts
export interface UserPreferences {
  userId: string;
  email: string;
  whatsapp?: string; // NEW: Optional WhatsApp in E.164 format
  active: boolean;
  daysOfWeek: number[];
  timeRanges: TimeRange[];
  maxCost?: number;
  lastNotifiedSlots?: string[];
  lastNotifiedAt?: string;
}
```

### 2. Update Notifier
```typescript
// lambda/src/notifier.ts - in processUser()

// After sending email, send WhatsApp if number exists
if (user.whatsapp) {
  try {
    await sendWhatsAppNotification(user.whatsapp, matchingSlots);
    console.log('WhatsApp sent', { userId: user.userId });
  } catch (error) {
    console.error('Failed to send WhatsApp', { 
      userId: user.userId, 
      error: error.message 
    });
    // Don't fail email if WhatsApp fails
  }
}
```

### 3. Update Seed Data
```typescript
// lambda/src/seed-data.ts
const user: UserPreferences = {
  userId: 'user-1',
  email: 'your.email@example.com',
  whatsapp: '+447123456789', // NEW: Your WhatsApp number
  active: true,
  daysOfWeek: [0], // Sunday
  timeRanges: [{ start: '12:00', end: '15:00' }],
};
```

### 4. Update Infrastructure
```typescript
// infrastructure/lib/tennis-notifier-stack.ts

// Add Twilio secret access
const twilioSecret = secretsmanager.Secret.fromSecretNameV2(
  this,
  'TwilioSecret',
  'tennis-notifier/twilio'
);
twilioSecret.grantRead(this.notifierFunction);
```

---

## Testing Commands

```bash
# 1. Set up Twilio secret
aws-vault exec tennis -- aws secretsmanager create-secret \
  --name tennis-notifier/twilio \
  --secret-string '{
    "accountSid":"AC_YOUR_ACCOUNT_SID",
    "authToken":"YOUR_AUTH_TOKEN",
    "whatsappFrom":"whatsapp:+14155238886"
  }'

# 2. Deploy
cd infrastructure
npm run build
aws-vault exec tennis -- cdk deploy

# 3. Test false→true notification
aws-vault exec tennis -- aws dynamodb update-item \
  --table-name tennis-court-availability-state \
  --key '{"courtDate": {"S": "tennis-court-outdoor#2026-11-15"}, "startTime": {"S": "13:00"}}' \
  --update-expression "SET available = :false" \
  --expression-attribute-values '{":false": {"BOOL": false}}'

aws-vault exec tennis -- aws lambda invoke \
  --function-name tennis-orchestrator \
  --payload '{}' \
  --cli-binary-format raw-in-base64-out \
  response.json

# 4. Check logs
aws-vault exec tennis -- aws logs tail /aws/lambda/tennis-notifier --since 2m
```

---

## Formatting WhatsApp Messages

WhatsApp supports basic markdown:
- `*bold*` → **bold**
- `_italic_` → _italic_
- `~strikethrough~` → ~~strikethrough~~
- ` ```code``` ` → `code`

Example formatted message:
```
🎾 *Tennis Courts Available!*

You have *16 new slots* matching your preferences:

📅 *Sunday, 15 Nov*
⏰ 12:00 - 13:00
💰 £14.85
🔗 Book now: https://bookings.better...

📅 *Sunday, 15 Nov*
⏰ 13:00 - 14:00
💰 £14.85
🔗 Book now: https://bookings.better...

_You received this because you're subscribed to tennis court notifications._
```

---

## Cost Estimates

**Twilio WhatsApp Pricing (2024):**
- First 1,000 conversations/month: Free
- Additional conversations: ~$0.005/message
- "Conversation" = 24-hour window from first message

**Your scenario:**
- 1 user receiving notifications
- Estimate: 2-3 notifications per week
- ~12 notifications/month = well within free tier

**AWS End User Messaging Social:**
- AWS service fees: minimal
- WhatsApp Business API fees apply (similar to Twilio)

---

## Next Steps

1. **Decide:** Twilio (quick) vs AWS native (complex but cheaper)
2. **If Twilio:** Set up Sandbox and prototype (< 1 hour)
3. **Update code:** Add WhatsApp field to user preferences
4. **Test:** Send notification to your WhatsApp
5. **Production:** Apply for WABA when ready to launch

---

## References

- [AWS End User Messaging Social - WhatsApp](https://repost.aws/articles/ARgwHl6oBoT0WGlgVS89HrDw/how-to-send-whatsapp-messages-programmatically-using-aws-lambda)
- [Twilio WhatsApp Quickstart](https://www.twilio.com/docs/whatsapp/quickstart/node)
- [Twilio WhatsApp Sandbox](https://www.twilio.com/docs/whatsapp/sandbox)
- [WhatsApp Business API Overview](https://developers.facebook.com/docs/whatsapp/overview)
