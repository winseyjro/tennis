import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';

/**
 * @see https://docs.amplify.aws/gen2/build-a-backend/
 */
const backend = defineBackend({
  auth,
  data,
  // Functions will be added in Phase 2
});

// Get references to tables (for future CDK escape hatches)
const availabilityTable = backend.data.resources.tables['CourtAvailability'];
const subscriptionsTable = backend.data.resources.tables['CourtSubscription'];

// TODO Phase 2: Enable DynamoDB Streams on CourtAvailability
// TODO Phase 2: Create SQS queues (court-check-queue, user-notification-queue)
// TODO Phase 2: Wire up Lambda functions

export { backend };
