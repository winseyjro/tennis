# Tennis Court Availability Notifier — Specification

**Version:** 1.0  
**Last updated:** November 2026  
**Status:** In development

---

## Problem Statement

Booking tennis courts at Islington Tennis Centre (via Better.org.uk) is highly competitive. Popular time slots fill up within minutes of becoming available — especially when a new day opens for booking at about 10pm. Manually checking the booking site multiple times per day is tedious and unreliable.

---

## Goals

Build a serverless notification system that:
1. Polls the Better.org.uk API for available tennis court slots
2. Matches available slots against each user's preferences (court, day, time)
3. Sends personalised email alerts when matching slots become available
4. Operates fully autonomously with no manual intervention required
5. Costs less than £5/month to run

---

## Non-Goals (Out of Scope)

- Automatic booking (legal/ethical considerations)
- Mobile app or web UI for managing preferences (manual DynamoDB edits for now)
- Multi-venue support beyond Islington Tennis Centre
- SMS notifications (email only for cost reasons)
- Slot change detection (state diffing) — notify on every poll for now

---

## User Stories

### As a tennis player

**Story 1:** I want to receive email notifications when courts I'm interested in become available during my preferred time windows, so I can book them quickly before they fill up.

**Story 2:** I want to specify which courts, days of the week, and hours of the day I care about, so I only get relevant notifications.

**Story 3:** I want a direct booking link in the notification email, so I can book immediately without navigating the Better.org.uk site.

**Story 4:** I want to pause notifications without losing my preferences, so I can temporarily stop alerts when I'm on holiday or injured.

---

## Functional Requirements

### FR1: Court monitoring
- Poll Better.org.uk API for ten London activities (the catalogue, `backend/src/domain/courts/courts.ts`; S17 added the
  last seven). The five ClubSpark courts S12 built are withheld until ClubSpark allows CourtPing's requests.
  - Highbury Fields Tennis (`highbury-tennis`)
  - Islington Outdoor Tennis (`tennis-court-outdoor`)
  - Tufnell Park Tennis (`tufnell-park-tennis`)
  - Islington Indoor Tennis (`islington-indoor-tennis`)
  - Lee Valley Indoor Tennis (`lee-valley-indoor-tennis`)
  - Rosemary Gardens Tennis (`rosemary-gardens-tennis`)
  - Gunnersbury Park Tennis (`gunnersbury-park-tennis`)
  - Lee Valley Outdoor Tennis (`lee-valley-outdoor-tennis`)
  - Whitton Tennis (`whitton-tennis`)
  - Haggerston Tennis (`haggerston-tennis`)
- Check the dates Better shows the public (no login): today and the next 5 days, plus a 6th day from the 22:00 run (S19). The release minute is not verified; the worker logs show new slots in the 22:00 run. Members may be able to book earlier, which is unverified and not visible to CourtPing
- Run every 15 minutes
- Extra polls at 22:00 and 22:05 to catch the newest date (it opens at about 10pm)
- **Court finder (S17):** users choose courts in one search box ("Postcode, park or court name"). A postcode lists the
  nearest courts first with distances in miles; other text filters by court name and area. Chosen courts show as
  removable chips, up to the limit of 10. The UK outward-code (outcode) table behind the postcode search loads as a
  lazy chunk when the finder first appears, not with the landing page or Home. The typed postcode is never stored or
  sent anywhere. The table's data comes from the ONS Open Postcode Directory via postcodes.io, under the Open
  Government Licence v3.0 (credited in `docs/architecture/FRONTEND.md` §8.1). "Use my location" is temporarily
  disabled. On phones the list shows 3 rows and "Show N more"; from `sm` up it scrolls in a window about 3 rows tall.
  The landing page's "Courts we watch" is a compact list with a "Show all N courts" toggle on phones. See FRONTEND.md
  §8.1 for the final UI, including the Alerts screen's "Discard changes" button and the sticky header and side nav.

### FR2: User preference matching
- Each user specifies:
  - **Courts**: list of activity slugs, empty = all courts
  - **Days**: list of weekdays, empty = all days
  - **Time window**: `hourStart` to `hourEnd` (inclusive)
  - **Active flag**: `true` to receive notifications
- Only notify when a slot matches ALL user criteria

### FR3: Email notifications
- Send one email per user per poll if they have matching slots
- Subject: `🎾 Tennis courts available — [dates]`
- Body: plain text + HTML, listing all matching slots with:
  - Court name
  - Date (e.g. "Sat 14 Nov")
  - Time slots with spaces available and price
  - Direct booking URL
- From address must be SES-verified
- Account emails (sign-up, email-change and password-reset codes) come from `no-reply@mail.courtping.net` (S13)
- Alert emails are capped at 20 per user in any 24 hours (S13)
- A user's first save with alerts on sends one welcome email (S14), with the courts free now at their times, or saying
  that none are free and they'll be emailed when one opens
- A later save with alerts on and changed choices (courts, times or a resume) sends one "alerts saved" email (S19) with the courts free now, or saying none are. Pauses and saves that change nothing send none. When it lists courts it is recorded in notification history like other alerts and counts towards the daily cap, though the cap never blocks it; the no-courts form is not recorded

### FR4: Infrastructure
- Single AWS account deployment
- All resources defined in CDK (TypeScript)
- DynamoDB table for user preferences
- Lambda functions (Node.js 26) triggered by EventBridge Scheduler
- No API Gateway or public endpoints
- Environment: `eu-west-2` (London)

---

## Non-Functional Requirements

### Performance
- Lambda cold start: < 3 seconds
- API polling (10 courts × 6 dates (7 from the 22:00 run), up to 2 courts at a time): < 20 seconds total
- Email delivery: < 5 seconds per user

### Cost
- Target: < £5/month for 10 users
- DynamoDB on-demand billing (scan < 1KB per user)
- Lambda free tier: 1M requests/month (we use ~3K/month)
- SES: £0.0001 per email (essentially free)

### Reliability
- Lambda retries on transient errors (built-in)
- If Better.org.uk API is down, log error and continue (no crash)
- If SES send fails for one user, continue sending to others

### Security
- No secrets in code — SES sender email in env var
- IAM principle of least privilege (Lambda can only scan one table, send email)
- DynamoDB table not publicly accessible

### Observability
- CloudWatch Logs for every Lambda execution
- Log available slot count per court/date
- Log email sent/skipped per user
- Errors logged with stack traces

---

## Design Decisions

### Why poll instead of webhooks?
Better.org.uk does not provide webhooks or a change notification API. Polling is the only option.

### Why 15-minute polling frequency?
Balances responsiveness (users get notified within 15 min of availability) with cost (3K Lambda invocations/month vs 43K for every 1 min).

### Why SES email over SNS SMS?
- Email is essentially free (£0.0001 per message)
- SMS costs ~£0.04 per message in the UK = £40/month for 1000 messages
- Email can include formatted slot lists and booking links
- SMS limited to 160 chars (requires truncation)

### Why DynamoDB over RDS?
- DynamoDB on-demand billing scales to zero (no idle cost)
- RDS requires always-on instance (£15+/month minimum)
- User count is small (tens, not thousands) — DynamoDB Scan is acceptable
- No complex queries needed (just "get all active users")

### Why no state diffing (notify only on new slots)?
Phase 1 keeps it simple — notify every time matching slots exist. If spam becomes an issue, phase 2 can add a DynamoDB table tracking last-seen slot state per user.

---

## Implementation Plan

### Phase 1: Core functionality (current)
- ✅ TypeScript Lambda function
- ✅ Better.org.uk API client with typed responses
- ✅ Per-user preference matching
- ✅ SES email notifications (plain text + HTML)
- ✅ Unit tests for all business logic
- 🚧 CDK stack for infrastructure
- 🚧 CDK tests for stack resources

### Phase 2: Enhancements (future)
- State diffing (only notify on newly available slots)
- Web UI for self-service user registration
- Unsubscribe link in emails
- CloudWatch alarm on Lambda errors (not built: S08 built one alarm over the five failure queues instead, which catches failed records that are not Lambda errors)
- Support for other Better.org.uk venues

### Phase 3: Advanced (optional)
- Slot popularity tracking (which courts/times are hardest to book)
- Price change alerts (e.g. off-peak discounts)
- Multi-region deployment for higher availability

---

## Success Metrics

**MVP Success Criteria:**
- Lambda runs every 15 minutes with <1% error rate
- Users receive email within 15 minutes of a slot becoming available
- Total monthly cost < £5 for 10 users
- Zero manual intervention required after initial setup

**User Satisfaction:**
- Users report successfully booking slots they were notified about
- Notification false positive rate < 5% (slots gone before user can book)

---

## Open Questions

1. **Should we dedupe notifications within a time window?** (e.g. don't send another email for 1 hour after sending one)
2. **What's the best UX for user registration?** Manual DynamoDB insert for now, but users will want self-service eventually.
3. **Should we track which notifications lead to successful bookings?** (would require booking confirmation integration — out of scope for now)

---

## Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Better.org.uk changes API structure | High | Type-safe client catches breaking changes; monitor CloudWatch for errors |
| Better.org.uk rate limits our polling | Medium | Add exponential backoff; reduce polling frequency if needed |
| User email bounces (invalid address) | Low | Log bounce events; add email validation before adding users |
| Lambda cold start misses the new day's slots (about 10pm) | Medium | Pre-warm Lambda at 21:55 with CloudWatch event |
| DynamoDB costs spike with many users | Low | On-demand billing caps at predictable rate; alert if >£10/month |

---

## Deployment Checklist

- [ ] Verify SES sender email address in AWS Console
- [ ] Deploy CDK stack: `cdk deploy`
- [ ] Add test user to DynamoDB
- [ ] Trigger Lambda manually to verify email sends
- [ ] Wait for scheduled execution (15 min) and check CloudWatch Logs
- [ ] Monitor for 24 hours to confirm no errors
