# WhatsApp Integration - Setup Steps

## ✅ Completed
- Twilio SDK installed
- CDK stack updated with Secrets Manager
- User preferences type updated with `whatsapp` field
- Notifier Lambda updated to send both email + WhatsApp
- All code built successfully

## 🔧 Next Steps (You Need to Do)

### 1. Deploy the Stack
```bash
cd infrastructure
aws-vault exec tennis -- cdk deploy
```

This will create the Secrets Manager secret with placeholder values.

### 2. Update Twilio Credentials in AWS Console

After deployment, go to AWS Secrets Manager console and update the secret:

**Secret name:** `tennis-notifier/twilio`

**Update these values:**
```json
{
  "accountSid": "YOUR_TWILIO_ACCOUNT_SID",
  "authToken": "YOUR_TWILIO_AUTH_TOKEN",
  "whatsappFrom": "whatsapp:+14155238886"
}
```

**Where to find these values:**
1. **Account SID & Auth Token:** https://console.twilio.com/
   - Click "Account Info" in the top right
   - Copy Account SID
   - Click "Show" next to Auth Token and copy it

2. **whatsappFrom:** Your Sandbox number
   - Go to: https://console.twilio.com/us1/develop/sms/try-it-out/whatsapp-learn
   - Copy the number (should be `whatsapp:+14155238886` for Sandbox)

### 3. Update Your User Record in DynamoDB

Add your WhatsApp number to your user preferences:

```bash
# Update user-1 with your WhatsApp number
aws-vault exec tennis -- aws dynamodb update-item \
  --table-name tennis-court-users \
  --key '{"userId": {"S": "user-1"}}' \
  --update-expression "SET whatsapp = :phone" \
  --expression-attribute-values '{":phone": {"S": "+447123456789"}}'
```

**Replace `+447123456789` with your actual WhatsApp number in E.164 format**

E.164 format examples:
- UK: `+447123456789` (no spaces, no leading zero)
- US: `+11234567890`

### 4. Test the Integration

Manually trigger a false→true notification:

```bash
# 1. Mark a Sunday lunchtime slot as unavailable
aws-vault exec tennis -- aws dynamodb update-item \
  --table-name tennis-court-availability-state \
  --key '{"courtDate": {"S": "tennis-court-outdoor#2026-11-15"}, "startTime": {"S": "13:00"}}' \
  --update-expression "SET available = :false" \
  --expression-attribute-values '{":false": {"BOOL": false}}'

# 2. Trigger orchestrator (will mark it available again)
aws-vault exec tennis -- aws lambda invoke \
  --function-name tennis-orchestrator \
  --payload '{}' \
  --cli-binary-format raw-in-base64-out \
  response.json

# 3. Wait 20 seconds for pipeline to complete
sleep 20

# 4. Check logs
aws-vault exec tennis -- aws logs tail /aws/lambda/tennis-notifier --since 2m
```

**Expected result:**
- Email notification sent to your email
- WhatsApp message sent to your phone
- Logs show: "WhatsApp sent" with your phone number

### 5. Check Your WhatsApp

You should receive a message like:

```
🎾 *Tennis Courts Available!*

You have *16 new slots* matching your preferences:

📍 *Islington Tennis Centre - Outdoor Courts*
📅 Sun 2026-11-15 at 12:00
💰 £14.85
🔗 https://bookings.better...

📅 Sun 2026-11-15 at 13:00
💰 £14.85
🔗 https://bookings.better...

_Book quickly before they're gone!_
```

## 🚨 Troubleshooting

### Error: "The number +447... is not a valid WhatsApp number"
**Solution:** Make sure you've joined the Twilio Sandbox:
1. Go to: https://console.twilio.com/us1/develop/sms/try-it-out/whatsapp-learn
2. Scan the QR code or send the join message from your WhatsApp
3. You should get a confirmation message from Twilio

### Error: "Failed to send WhatsApp"
**Check logs for specific error:**
```bash
aws-vault exec tennis -- aws logs tail /aws/lambda/tennis-notifier --since 5m | grep "WhatsApp\|error"
```

**Common issues:**
- Twilio credentials not updated in Secrets Manager
- WhatsApp number not in E.164 format
- Haven't joined the Sandbox

### No WhatsApp message received (but email works)
1. Check your user has the `whatsapp` field set
2. Verify the number is in E.164 format
3. Check logs to see if WhatsApp send was attempted
4. Verify you've joined the Twilio Sandbox

## 📊 What Was Changed

### Infrastructure (`infrastructure/lib/tennis-notifier-stack.ts`)
- Added Secrets Manager secret for Twilio credentials
- Granted notifier Lambda permission to read the secret
- Added `TWILIO_SECRET_NAME` environment variable to notifier

### Lambda Code (`lambda/src/notifier.ts`)
- Added Twilio SDK import
- Added Twilio client initialization with secret fetching
- Added WhatsApp sending after email sending
- Added `formatWhatsAppMessage()` to format slots for WhatsApp
- WhatsApp failures don't block email notifications

### Types (`lambda/types/better-api.ts`)
- Added optional `whatsapp?: string` field to UserPreferences

### Dependencies (`lambda/package.json`)
- Added `twilio` SDK
- Added `@aws-sdk/client-secrets-manager`

## 🎯 Next Features (Future)

When ready for production:
1. Apply for WhatsApp Business Account through Twilio
2. Get a dedicated WhatsApp number (not Sandbox)
3. Update secret with production number
4. Add more users with their WhatsApp numbers
5. Consider adding message templates for better formatting

## 💰 Cost

**Twilio Sandbox:** Free for testing
**Production:** ~$0.005 per message conversation (24h window)
**Your usage:** ~12 notifications/month = well within free tier

## 📚 Resources

- [Twilio Console](https://console.twilio.com/)
- [Twilio Sandbox](https://console.twilio.com/us1/develop/sms/try-it-out/whatsapp-learn)
- [WhatsApp Integration Guide](./WHATSAPP_INTEGRATION.md)
