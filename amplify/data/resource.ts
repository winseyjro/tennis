import { type ClientSchema, a, defineData } from '@aws-amplify/backend';

/**
 * Define the data schema for the tennis court notification system
 * 
 * Key tables:
 * 1. UserPreferences - User account metadata
 * 2. NotificationHistory - Audit trail of sent emails
 * 3. CourtSubscription - Subscription-based data model (the innovation!)
 * 4. CourtAvailability - Court slot state tracking
 */
const schema = a.schema({
  
  // =========================================================================
  // User account information (simplified - no court preferences here)
  // =========================================================================
  UserPreferences: a
    .model({
      userId: a.id().required(),           // PK: Cognito sub
      email: a.email().required(),
      name: a.string().required(),
      whatsapp: a.phone(),
      active: a.boolean().default(true),   // Pause notifications
      lastNotifiedAt: a.datetime(),
      lastNotifiedSlots: a.string().array(),
    })
    .authorization((allow) => [
      allow.owner(),  // User can only access their own data
    ]),
  
  // =========================================================================
  // Notification history (audit trail)
  // =========================================================================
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
  
  // =========================================================================
  // Court subscriptions (internal - the innovation!)
  // Key format: "courtId#dayOfWeek#hour"
  // Example: "highbury-tennis#6#10" = Highbury Tennis, Saturday, 10am
  // =========================================================================
  CourtSubscription: a
    .model({
      subscriptionKey: a.string().required(),  // PK: "courtId#day#hour"
      userId: a.id().required(),               // SK: Cognito sub
      userEmail: a.email().required(),         // Denormalized for speed
      userName: a.string().required(),         // Denormalized for speed
      hourEnd: a.integer().required(),         // End of time window
    })
    .identifier(['subscriptionKey', 'userId'])  // Composite key
    .authorization((allow) => [
      allow.authenticated(),  // Only Lambdas can access
    ])
    .secondaryIndexes((index) => [
      index('userId')
        .sortKeys(['subscriptionKey'])
        .queryField('subscriptionsByUser'),  // For user dashboard
    ]),
  
  // =========================================================================
  // Court availability state (internal)
  // Tracks current availability of each slot
  // =========================================================================
  CourtAvailability: a
    .model({
      courtDate: a.string().required(),        // PK: "courtId#2024-12-20"
      startTime: a.string().required(),        // SK: "10:00"
      available: a.boolean().required(),
      spaces: a.integer().required(),
      cost: a.float().required(),
      ttl: a.integer(),  // Auto-delete after 7 days
      updatedAt: a.datetime(),
    })
    .identifier(['courtDate', 'startTime'])    // Composite key
    .authorization((allow) => [
      allow.authenticated(),  // Only Lambdas can access
    ]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
