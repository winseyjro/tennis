# Tennis App Tasks

This file tracks implementation tasks derived from SPEC.md. Reference FR (Functional Requirements) numbers.

## Phase 1: Core Functionality

### Infrastructure (CDK)
- [ ] FR4: Create DynamoDB table for user preferences with appropriate indexes
- [ ] FR4: Create Lambda function with Node.js 22 runtime
- [ ] FR4: Configure EventBridge Scheduler for 15-min polling + 22:00/22:05 runs
- [ ] FR4: Set up IAM roles with least-privilege access
- [ ] FR4: Configure SES email identity and permissions
- [ ] Add CDK infrastructure tests
- [ ] Document deployment process

### Lambda Function
- [x] FR1: Implement Better.org.uk API client
- [x] FR1: Poll three activity types (highbury, outdoor, tufnell)
- [x] FR1: Query up to 6 days ahead
- [x] FR2: Implement user preference matching logic
- [x] FR3: Build email notification system (plain text + HTML)
- [ ] FR1: Add error handling for API failures
- [ ] Add comprehensive unit tests
- [ ] Add integration tests with mock DynamoDB

### Deployment & Operations
- [ ] Deploy to AWS using CDK
- [ ] Verify SES sender email
- [ ] Add test user to DynamoDB
- [ ] Manual Lambda trigger test
- [ ] Monitor 24-hour execution
- [ ] Set up CloudWatch alarms for errors

## Phase 2: Future Enhancements
- [ ] Implement state diffing (avoid duplicate notifications)
- [ ] Add web UI for user self-service registration
- [ ] Add unsubscribe links to emails
- [ ] CloudWatch alarms on Lambda errors
- [ ] Support additional Better.org.uk venues

## Phase 3: Advanced (Optional)
- [ ] Slot popularity tracking
- [ ] Price change alerts
- [ ] Multi-region deployment

---

## Usage Notes
- Use Kiro to work through tasks systematically
- Reference SPEC.md sections when implementing
- Update task status as work progresses
- Add new tasks as requirements evolve
