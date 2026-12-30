# Requirements Document

## Introduction

S07 (`07-auth-and-preferences-api`) gives users a way to manage their own preferences. It adds a Cognito user pool
and its single-page-app (SPA) client to the Stateful stacks, an HTTP API with three authenticated routes to the App
stacks, and the subscription-sync Lambda that keeps CourtSubscription in step with UserPreferences through the
UserPreferences stream. After S07, a signed-in user can read and replace their preferences, list their notification
history, and their subscription rows follow every save, pause and deletion.

The scope comes from `docs/development/SPEC_IMPLEMENTATION_PLAN.md` (S07) and the hand-offs recorded in its S03 and
S04 rows: the use cases `GetPreferences`, `SavePreferences`, `ListNotifications` and `SyncSubscriptions` exist and
run only against fakes (S03 D15); the preference caps are parameters for S07 to set (S03 D10) and the user pool
decides whether `name` is required (S03 D11); `DynamoPreferencesRepository`, `DynamoSubscriptionRepository`,
`DynamoNotificationRepository` and `decodePreferencesChange` exist and no Lambda uses them yet (S04 D9, D13). The
designs it builds on are DATA_MODEL.md §4 (AP-09 to AP-13) and §5, SOFTWARE_ARCHITECTURE.md §5.1, §6.3 and §7, and
INFRASTRUCTURE.md §2, §6.2, §6.3, §6.4 (subscription-sync column), §7, §8 and §11.

Criterion IDs are written `R<n>.<m>` elsewhere (R5.2 is Requirement 5, criterion 2). Access patterns `AP-xx` are
those of DATA_MODEL.md §2. S07 implements AP-09, AP-10, AP-11, AP-12 and AP-13, and no other access pattern.
Criteria marked **(fixed at creation)** describe settings that can't be changed once the user pool or app client
exists; a later change means a new pool or client, which loses every account or changes the client ID. The
questions Q1 to Q4 at the end were answered at gate 1, and the criteria encode the answers.

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/07-auth-and-preferences-api`.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.
- **Caller**: the person whose ID token signed an API request.
- **User_Auth**: the `UserAuth` construct in `infrastructure/lib/constructs/UserAuth.ts`, in each Stateful stack.
- **User_Pool**: the Cognito user pool that User_Auth creates.
- **Spa_Client**: the user-pool app client that User_Auth creates for the single-page app (S10).
- **Id_Token**: a Cognito JWT whose `token_use` claim is `id`. **Access_Token**: one whose `token_use` claim is `access`.
- **Token_Claims**: `event.requestContext.authorizer.jwt.claims` of an HTTP API payload-2.0 event.
- **Caller_Id**: the `UserId` built from the `sub` claim of the Token_Claims.
- **Preferences_Api**: the `PreferencesApi` construct in `infrastructure/lib/constructs/PreferencesApi.ts`, in each
  App stack.
- **Http_Api**: the API Gateway HTTP API that Preferences_Api creates.
- **Api_Stage**: the Http_Api's `$default` stage.
- **Jwt_Authorizer**: the Http_Api's Cognito user-pool JWT authorizer.
- **Api_Handlers**: the Get_Preferences_Handler (`api/get-preferences`), the Put_Preferences_Handler
  (`api/put-preferences`) and the List_Notifications_Handler (`api/list-notifications`), each a Lambda with its
  handler factory under `backend/src/entrypoints/api/`.
- **Subscription_Sync**: the `engine/subscription-sync` Lambda and its handler factory.
- **Notification_Engine**: the `NotificationEngine` construct in `infrastructure/lib/constructs/NotificationEngine.ts`.
- **Sync_Failures**: the SQS queue `SyncFailures`, the on-failure destination of the Subscription_Sync event source
  mapping.
- **Preferences_Stream**: the DynamoDB stream of the UserPreferences table.
- **Api_Contracts**: the `@tennis/api-contracts` workspace in `packages/api-contracts/`.
- **Preferences_Body**: the Api_Contracts schema of the `PUT /me/preferences` request body.
- **Preferences_Response**, **Notifications_Response**, **Error_Response**: the Api_Contracts schemas of the
  preferences body, the notification page body and the error body that the Api_Handlers return.
- **Preference_Policy**: the `PreferencePolicy` passed to `SavePreferences`: the court catalogue, `maxCourts` and
  `maxSubscriptionRows`.
- **Subscription_Rows**: the CourtSubscription items of one user.
- **Desired_Keys**: `subscriptionKeys()` of a user's current preferences, or no keys when the item was deleted.
- **Stage_Config**: the `StageConfig` of one stage in `infrastructure/lib/config.ts`.
- **Stateful_Snapshots** and **App_Snapshots**: the `TennisDev-Stateful`/`TennisProd-Stateful` and
  `TennisDev-App`/`TennisProd-App` entries in `infrastructure/test/__snapshots__/snapshot.test.ts.snap`.
- **Verify_Command**: `npm run verify`, with its eight steps.
- **Legacy_Stack**: `TennisNotifierStack`, deployed from `legacy/infrastructure/`.

## Requirements

### Requirement 1: User pool

**User Story:** As the owner, I want one Cognito user pool per stage with settings chosen once and correctly, so that
users can sign up with their email address and nobody has to recreate the pool, and lose every account, later.

#### Acceptance Criteria

1. THE User_Auth SHALL create exactly one User_Pool in each Stateful stack, with the construct ID `UserAuth` for the construct and `UserPool` for the pool, and with no `UserPoolName`.
2. THE User_Pool SHALL use the email address as the username (`UsernameAttributes` exactly `["email"]`) and SHALL have no `AliasAttributes` **(fixed at creation)**.
3. THE User_Pool SHALL treat usernames as case-insensitive (`UsernameConfiguration.CaseSensitive` false) **(fixed at creation)**.
4. THE User_Pool SHALL require only the `email` attribute, SHALL hold `email` as mutable, and SHALL hold `name` as an optional, mutable attribute (Q1) **(fixed at creation)**.
5. THE User_Pool SHALL define no custom attribute.
6. THE User_Pool SHALL use the Essentials feature plan.
7. THE User_Pool SHALL allow self sign-up and SHALL verify email addresses automatically.
8. WHEN a user changes their email address, THE User_Pool SHALL keep the previous address as the user's `email` until the new address is verified.
9. THE User_Pool SHALL require passwords of at least 12 characters that contain a lowercase letter, an uppercase letter, a digit and a symbol.
10. THE User_Pool SHALL offer account recovery by verified email only.
11. THE User_Pool SHALL make multi-factor authentication optional, with time-based one-time passwords (TOTP) as the only second factor.
12. THE User_Pool SHALL have no SMS configuration and no SMS role, because SMS can't be turned off once it has been turned on.
13. THE User_Pool SHALL send its emails with the Cognito default email sender. **Amended by S13** (`13-auth-email-from-domain` R1, D1, D8): where the stage's `authSenderAddress` is set (both stages since S13), the pool sends through the stage's SES identity (`EmailSendingAccount` `DEVELOPER`) from `CourtPing <no-reply@<sesIdentity>>`; `authSenderAddress: null` restores this criterion's default sender.
14. WHERE the Stage_Config's `retainData` is true, THE User_Pool SHALL have deletion protection on and the `Retain` deletion and update-replace policies.
15. WHERE the Stage_Config's `retainData` is false, THE User_Pool SHALL have deletion protection off and the `Delete` deletion and update-replace policies.
16. THE User_Auth SHALL create no user pool domain, Lambda trigger, identity provider, resource server, group or identity pool.
17. THE infrastructure tests SHALL lock the logical IDs of the User_Pool and the Spa_Client in both Stateful stacks.

### Requirement 2: SPA app client

**User Story:** As the owner, I want a single public app client for the SPA, with no OAuth surface and short-lived
tokens, so that the only way in is the SRP sign-in the SPA uses.

#### Acceptance Criteria

1. THE User_Auth SHALL create exactly one app client, the Spa_Client, with the construct ID `SpaClient` and no client secret **(fixed at creation)**.
2. THE Spa_Client SHALL allow the `ALLOW_USER_SRP_AUTH` flow and SHALL leave out `ALLOW_REFRESH_TOKEN_AUTH`, because Cognito refreshes tokens on a client with refresh-token rotation (R2.7) only through `GetTokensFromRefreshToken`.
3. WHERE the Stage_Config's `adminPasswordAuth` is true, THE Spa_Client SHALL also allow the `ALLOW_ADMIN_USER_PASSWORD_AUTH` flow; WHERE it is false, THE Spa_Client SHALL allow no other flow (Q2).
4. THE Stage_Config SHALL set `adminPasswordAuth` to true for dev and false for prod (Q2).
5. THE Spa_Client SHALL have no OAuth flow, OAuth scope, callback URL or logout URL, and `COGNITO` as its only identity provider.
6. THE Spa_Client SHALL prevent user-existence errors and SHALL have token revocation enabled.
7. THE Spa_Client SHALL rotate refresh tokens, with a 10-second grace period for the replaced token.
8. THE Spa_Client SHALL issue ID tokens and access tokens valid for 60 minutes and refresh tokens valid for 30 days.
9. THE Spa_Client SHALL read only the `email`, `email_verified` and `name` attributes and write only the `email` and `name` attributes.

### Requirement 3: Stateful to App wiring

**User Story:** As the owner, I want the App stack to reach the pool, the client and the tables only through typed
props, so that references stay weak and the stateful resources keep their identity.

#### Acceptance Criteria

1. THE StatefulStack SHALL expose the User_Pool and the Spa_Client to the AppStack through a typed prop separate from its tables.
2. THE AppStack SHALL pass the User_Pool, the Spa_Client, and the UserPreferences and NotificationHistory tables to the Preferences_Api, and the UserPreferences and CourtSubscription tables to the Notification_Engine.
3. THE synthesised templates SHALL contain no `Fn::ImportValue`.
4. THE AppStack of each stage SHALL depend on its own Stateful stack only.

### Requirement 4: HTTP API, stage and authorizer

**User Story:** As the owner, I want an HTTP API with exactly three authenticated routes, a throttled and logged
stage, and an authorizer bound to the SPA client, so that only signed-in users of this app reach the handlers and a
runaway client can't run up the bill unchecked.

#### Acceptance Criteria

1. THE Preferences_Api SHALL create one Http_Api with no default stage and exactly three routes, `GET /me/preferences`, `PUT /me/preferences` and `GET /me/notifications`, each integrated with its own Api_Handler through payload format 2.0, and SHALL create no `$default` route.
2. THE Preferences_Api SHALL create the Api_Stage with the name `$default`, automatic deployment, and stage throttling of 2 requests per second with a burst of 10 (Q3).
3. THE Api_Stage SHALL write one JSON access-log line per request to its own log group with 1-month retention, holding the fields that the design lists and no token, request body or email address.
4. THE Preferences_Api SHALL make the Jwt_Authorizer the authorizer of all three routes, with the User_Pool as issuer, the Spa_Client as the only audience, the `Authorization` header as identity source, and no authorization scopes.
5. WHERE the Stage_Config lists one or more site origins, THE Http_Api SHALL answer CORS preflight requests for exactly those origins, the methods `GET`, `PUT` and `OPTIONS`, the request headers `authorization` and `content-type`, and a maximum age of 1 hour.
6. WHERE the Stage_Config lists no site origin, THE Http_Api SHALL have no CORS configuration.
7. THE Stage_Config SHALL list `http://localhost:5173` as the only dev site origin and no prod site origin.
8. THE Preferences_Api SHALL grant API Gateway permission to invoke each Api_Handler only from that handler's own route.
9. THE Preferences_Api SHALL create no API key, usage plan, custom domain name or VPC link.

### Requirement 5: Identity from the token

**User Story:** As a user, I want the API to know me only from my signed ID token, so that nobody can read or change
my preferences by naming my user ID in a request.

#### Acceptance Criteria

1. WHEN an Api_Handler receives a request, THE Api_Handler SHALL take the Caller_Id only from the `sub` claim of the Token_Claims, and from no header, path, query-string or body value.
2. IF the Token_Claims `token_use` claim isn't `id`, THEN THE Api_Handler SHALL respond 401 with an Error_Response and SHALL make no repository call.
3. IF the request has no Token_Claims, or the `sub` claim isn't a lowercase UUID, or the `email` claim is missing or isn't a non-empty string, THEN THE Api_Handler SHALL respond 401 with an Error_Response and SHALL make no repository call.
4. IF the Put_Preferences_Handler receives an Id_Token whose `email_verified` claim is neither the boolean `true` nor the string `"true"`, THEN THE Put_Preferences_Handler SHALL respond 403 with an Error_Response and SHALL make no repository call.
5. THE Put_Preferences_Handler SHALL take the saved email from the `email` claim and the saved name from the `name` claim, with no name when the `name` claim is absent, and SHALL take neither from the request body.
6. FOR ALL Token_Claims maps, THE identity check SHALL accept a map exactly when its `token_use` is `id`, its `sub` is a lowercase UUID and its `email` is a non-empty string, and SHALL return that `sub`, `email`, `name` and `email_verified` unchanged.

### Requirement 6: Read my preferences (AP-09)

**User Story:** As a user, I want to see the preferences I saved, including paused ones, so that I can check and edit
them.

#### Acceptance Criteria

1. WHEN the Get_Preferences_Handler receives a request from a Caller with stored preferences, THE Get_Preferences_Handler SHALL read them with AP-09 and respond 200 with a Preferences_Response holding the stored email, the stored name when there is one, the courts in stored order, the day-time windows in stored order and the `active` flag.
2. WHEN the Caller's stored preferences have `active` false, THE Get_Preferences_Handler SHALL respond 200 with those preferences.
3. IF the Caller has never saved preferences, THEN THE Get_Preferences_Handler SHALL respond 404 with an Error_Response.
4. FOR ALL sets of users with stored preferences and any Caller, THE Get_Preferences_Handler SHALL respond with the Caller's own preferences only, or 404 when the Caller has none.

### Requirement 7: Save my preferences (AP-10)

**User Story:** As a user, I want to replace my preferences in one request and be told everything that's wrong with an
invalid one, so that I can fix it in one go.

#### Acceptance Criteria

1. WHEN the Put_Preferences_Handler receives an authorised request whose body passes the Preferences_Body schema and `Preferences.create`, THE Put_Preferences_Handler SHALL save the preferences with AP-10 through `SavePreferences` and respond 200 with the Preferences_Response of the saved preferences.
2. IF the request body is missing or isn't valid JSON, THEN THE Put_Preferences_Handler SHALL respond 400 with an Error_Response and SHALL make no repository call.
3. IF the request body fails the Preferences_Body schema, THEN THE Put_Preferences_Handler SHALL respond 400 with an Error_Response that lists one detail per failing field, and SHALL make no repository call.
4. IF the request body passes the Preferences_Body schema and `Preferences.create` rejects it, THEN THE Put_Preferences_Handler SHALL respond 400 with an Error_Response that lists every detail of the `ValidationError`, and SHALL make no repository call.
5. THE Preference_Policy SHALL use the catalogue `COURTS`, `maxCourts` 10 and `maxSubscriptionRows` 50, with the two caps defined once under `backend/src/config/`.
6. WHEN a Caller saves the same body twice, THE stored preferences after the second save SHALL equal those after the first save in every attribute except `updatedAt`.
7. FOR ALL request bodies and stored states, THE Put_Preferences_Handler SHALL either respond 200 and leave the Caller's stored preferences equal to `Preferences.create` of the body and the Caller's claims, or respond 400 and leave every user's stored preferences unchanged.

### Requirement 8: List my notifications (AP-11)

**User Story:** As a user, I want to page through the emails the system sent me, newest first, so that I can see what
I was told and when.

#### Acceptance Criteria

1. WHEN the List_Notifications_Handler receives a request with no `cursor` query parameter, THE List_Notifications_Handler SHALL read the Caller's first page with AP-11 through `ListNotifications`, 20 notifications at most and newest first, and respond 200 with a Notifications_Response.
2. WHEN the request has a `cursor` query parameter, THE List_Notifications_Handler SHALL pass its value unchanged to `ListNotifications` as the page cursor.
3. IF the `cursor` query parameter is empty or longer than 512 characters, THEN THE List_Notifications_Handler SHALL respond 400 with an Error_Response and SHALL make no repository call.
4. IF `ListNotifications` rejects the cursor as malformed or as issued for another user, THEN THE List_Notifications_Handler SHALL respond 400 with an Error_Response and return no notification.
5. THE Notifications_Response SHALL hold, for each notification, its `sentAt` as an ISO 8601 UTC string, its slots as court ID, date and start time, its slot count and its delivery status, and SHALL hold the page's next cursor, or null on the last page.
6. THE Notifications_Response SHALL hold no SES message ID.
7. FOR ALL pairs of distinct users with stored notifications, WHEN one user sends a cursor issued to the other, THE List_Notifications_Handler SHALL respond 400 and return none of the other user's notifications.

### Requirement 9: API errors and logs

**User Story:** As the owner, I want every failure to give the client a plain JSON error and me a log line, without
leaking personal data or internals, so that I can debug without exposing users.

#### Acceptance Criteria

1. IF an Api_Handler's use case throws an error other than `ValidationError` or `NotFoundError`, THEN THE Api_Handler SHALL respond 500 with an Error_Response whose only content is the message `Internal server error`, and SHALL log `request failed` at error level with the route key and the error's name, message and stack.
2. THE Api_Handlers SHALL send every response body as JSON with the header `content-type: application/json`, and every 4xx and 5xx body as an Error_Response.
3. WHEN the Put_Preferences_Handler saves preferences, THE Put_Preferences_Handler SHALL log `preferences saved` at info level with the Caller_Id, the number of courts, the number of day-time windows and the `active` flag.
4. THE Api_Handlers and the Subscription_Sync SHALL write no email address, name, token or request body into any log line.
5. WHEN an Api_Handler is invoked, THE Api_Handler SHALL add the Lambda context to its logger before it handles the request.

### Requirement 10: API contracts package

**User Story:** As a developer, I want the request and response shapes defined once as schemas that the backend and
the frontend both import, so that the two can't drift apart.

#### Acceptance Criteria

1. THE Api_Contracts SHALL export Zod schemas and their inferred types for the Preferences_Body, the Preferences_Response, the Notifications_Response and the Error_Response, and the three route paths.
2. THE Api_Contracts schemas SHALL reject unknown object keys and SHALL bound the length of every array and string they accept, with the bounds that the design lists.
3. THE Api_Handlers SHALL parse every request body with the Preferences_Body schema, and every response body they build SHALL pass its Api_Contracts schema.
4. FOR ALL valid `Preferences` whose courts are all in the catalogue, THE Preferences_Response built from them SHALL pass the Preferences_Response schema, and turning that response into a Preferences_Body and saving it with the same claims SHALL give equal `Preferences` (round trip).
5. FOR ALL valid pages of notifications, THE Notifications_Response built from them SHALL pass the Notifications_Response schema, and each slot in it SHALL turn back into the notification's `SlotId` (round trip).
6. THE Api_Contracts SHALL depend on `zod` only and SHALL use no Node.js API, so that the frontend can import it.

### Requirement 11: Subscription sync (AP-12, AP-13)

**User Story:** As a user, I want my subscription rows to follow my preferences a few seconds after every save, pause
or account deletion, so that I'm emailed about exactly the slots I asked for.

#### Acceptance Criteria

1. WHEN the Subscription_Sync receives an INSERT or MODIFY record, THE Subscription_Sync SHALL decode it with `decodePreferencesChange` and run `SyncSubscriptions`, which reads the user's Subscription_Rows with AP-12 and writes only the difference from the Desired_Keys with AP-13.
2. WHEN the record's new image has `active` false, THE Subscription_Sync SHALL remove all of that user's Subscription_Rows.
3. WHEN the Subscription_Sync receives a REMOVE record, THE Subscription_Sync SHALL remove all of that user's Subscription_Rows.
4. WHEN a user's Subscription_Rows already equal the Desired_Keys, THE Subscription_Sync SHALL make no AP-13 call for that record.
5. THE Subscription_Sync SHALL process the records of one batch one after another, in stream order.
6. IF a record fails to decode or its sync fails, THEN THE Subscription_Sync SHALL log `subscription sync failed` at error level with the record's event ID and sequence number and the error's name and message, SHALL report that record in `batchItemFailures`, and SHALL still process the other records of the batch. (Note: when every record of a batch fails, Powertools fails the invocation with `FullBatchFailureError` instead of returning `batchItemFailures`, and Lambda retries the whole batch.)
7. WHEN the Subscription_Sync has synced a record, THE Subscription_Sync SHALL log `subscriptions synced` at info level with the user ID, the event name and the numbers of rows added and removed.
8. FOR ALL batches of records for any users, WHEN the Subscription_Sync has processed the batch, THE Subscription_Rows of each user SHALL equal the Desired_Keys of that user's last successfully processed record in the batch.
9. FOR ALL batches, WHEN the Subscription_Sync processes the same batch a second time, THE Subscription_Rows of each user SHALL be unchanged. (Note: R11.4 covers each record on its own, with no AP-13 call when the rows already match; a second run may still re-apply an earlier record's keys before a later record for the same user restores them, because the records replay in stream order.)

### Requirement 12: Subscription-sync infrastructure

**User Story:** As the owner, I want the sync's function, stream mapping and failure queue set so that a bad record
can't block the stream or vanish silently.

#### Acceptance Criteria

1. THE Notification_Engine SHALL create the Subscription_Sync function with the construct ID `SubscriptionSync`, a 60-second timeout, and `COURT_SUBSCRIPTION_TABLE` as its only environment variable next to the `TennisFunction` defaults.
2. THE Notification_Engine SHALL map the Preferences_Stream to the Subscription_Sync with starting position `TRIM_HORIZON`, no filter, batch size 10, bisect on error, reported batch item failures, 5 retry attempts, a maximum record age of 24 hours, parallelization factor 1, and Sync_Failures as the on-failure destination.
3. THE Sync_Failures queue SHALL use SQS-managed encryption, deny requests without TLS, keep messages for 14 days, and have no consumer.
4. THE Notification_Engine SHALL acknowledge `AwsSolutions-SQS3` on Sync_Failures with a reason that names it as the Subscription_Sync mapping's on-failure destination.

### Requirement 13: Least-privilege permissions

**User Story:** As the owner, I want each new function to hold exactly the permissions its access patterns need, so
that a bug in one can't touch data it has no business with, and the sync can never write to UserPreferences.

#### Acceptance Criteria

1. THE Get_Preferences_Handler role's default policy SHALL hold exactly the X-Ray write statement and `dynamodb:GetItem` on the UserPreferences table ARN.
2. THE Put_Preferences_Handler role's default policy SHALL hold exactly the X-Ray write statement and `dynamodb:UpdateItem` on the UserPreferences table ARN.
3. THE List_Notifications_Handler role's default policy SHALL hold exactly the X-Ray write statement and `dynamodb:Query` on the NotificationHistory table ARN.
4. THE Subscription_Sync role's default policy SHALL hold exactly the X-Ray write statement, `dynamodb:BatchWriteItem` on the CourtSubscription table ARN, `dynamodb:Query` on that table's `index/SubscriptionsByUser` ARN, the stream-read statement from the event source on the Preferences_Stream ARN, and the send statement from the on-failure destination on Sync_Failures.
5. THE Subscription_Sync role SHALL hold no permission on the UserPreferences table itself, so that the sync can't write a record back to the stream it reads.
6. THE new roles SHALL hold no wildcard action, no `index/*` resource, and no `Resource: "*"` apart from the X-Ray write statement.

### Requirement 14: Functions, bundles and compliance

**User Story:** As the owner, I want the new functions to follow the project's Lambda, layout and compliance rules,
so that they behave like the polling functions and synthesis stays clean.

#### Acceptance Criteria

1. THE Preferences_Api SHALL create the Api_Handlers as `TennisFunction`s with the construct IDs `GetPreferences`, `PutPreferences` and `ListNotifications`, each with a 10-second timeout, with `USER_PREFERENCES_TABLE` as the only environment variable of the first two and `NOTIFICATION_HISTORY_TABLE` as the only one of the third, next to the `TennisFunction` defaults.
2. THE entry file of each Api_Handler and of the Subscription_Sync SHALL hold only imports and `export const handler = <factory>(…)`, and each handler factory SHALL import nothing from `composition/`, `config/`, `adapters/`, the AWS SDK or the Powertools Logger.
3. THE Subscription_Sync entry file SHALL import `decodePreferencesChange` from `adapters/dynamodb/streams/`, as the stream-handler entry imports `decodeSlotChange`, and no other entrypoint SHALL import from `adapters/`.
4. WHEN the bundle test imports each new function's bundle in a child Node process with no network access, THE bundle SHALL load and export a `handler` function.
5. THE app SHALL synthesise with cdk-nag and RequireRetention reporting no error, with the acknowledgements that the design lists, each with a written reason, and `npm run synth` SHALL succeed for all five stacks without AWS credentials.

### Requirement 15: What must not change

**User Story:** As the owner, I want S07 to add the auth and API path without disturbing the stored data, the polling
path or the work of S02 to S05, so that dev keeps polling and nothing stateful is replaced.

#### Acceptance Criteria

1. THE files under `legacy/`, `har/` and `docs/reference/`, root `SPEC.md` and root `ARCHITECTURE.md` SHALL be unchanged (Q4).
2. THE Stateful_Snapshots SHALL differ from `main` only by the User_Auth resources, their cdk-nag metadata, and the outputs that the App stacks read, and the four tables' logical IDs and properties SHALL be unchanged.
3. THE files under `backend/src/domain/`, `backend/src/application/ports/` and `backend/src/adapters/` SHALL be unchanged.
4. THE files under `backend/src/application/` SHALL be unchanged apart from the doc comments of `GetPreferences`, `SavePreferences` and `ListNotifications` that name their routes.
5. THE orchestrator, worker and stream-handler code, their schedules, queues, event source mappings and IAM statements SHALL be unchanged.
6. THE Repository SHALL add only these dependencies: `@aws-lambda-powertools/event-handler` 2.38.0 and `@tennis/api-contracts` to `backend/package.json`, `zod` 4.6.7 to `packages/api-contracts/package.json`, and the packages npm adds to `package-lock.json` for them.
7. THE existing behaviour of the test fakes SHALL be unchanged, with any new fake option added alongside the existing ones.
8. THE S01 to S05 tests SHALL pass with unchanged case names and expected outcomes, apart from the cases that the design's "Existing tests that change" table lists; outside those cases, test code may change only mechanically (imports, setup helpers, construct props and `StageConfig` literals).
9. THE App_Snapshots SHALL differ from `main` only by the Preferences_Api, Subscription_Sync and Sync_Failures resources, their cdk-nag metadata, the parameters that read the Stateful outputs, and `S3Key` lines.
10. THE Legacy_Stack SHALL keep running unchanged, because S07 deploys no legacy stack.

### Requirement 16: Dev deploy and evidence (user-run)

**User Story:** As the owner, I want S07 deployed to dev with evidence from a real test user, so that S06 and S10 build
on an auth and API path proven in AWS.

#### Acceptance Criteria

1. WHEN the User runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`, THE diff SHALL show, in `TennisDev-Stateful`, only the added User_Pool, Spa_Client and outputs, with no table changed or replaced, and, in `TennisDev-App`, only added resources and `Code.S3Key` changes, with no resource replaced or removed.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/`, immediately after the Agent's `npm run build` and Verify_Command have passed, both stacks SHALL reach `UPDATE_COMPLETE` in eu-west-2, and the IAM approval prompt SHALL list only the R13 statements, the Lambda trust statements, the TLS-only queue-policy statement for Sync_Failures, the `AWSLambdaBasicExecutionRole` attachments and the API Gateway invoke permissions.
3. WHEN the User reads the deployed User_Pool and Spa_Client with `describe-user-pool` and `describe-user-pool-client`, THE output SHALL show the R1.2 to R1.4, R1.6, R1.11 and R2.1 to R2.8 settings, and the deploy evidence SHALL record each one.
4. WHEN the User signs up a test user with the Cognito CLI and confirms it with the emailed code, THE User_Pool SHALL hold that user as `CONFIRMED` with `email_verified` true.
5. WHEN the User, with the test user's Id_Token, sends `GET /me/preferences` before any save, then `PUT /me/preferences` with a valid body, then `GET /me/preferences`, THE responses SHALL be 404, 200 and 200, and the last body SHALL equal the PUT response body.
6. WHEN the User sends `GET /me/preferences` with the test user's Access_Token, and again with no `Authorization` header, THE responses SHALL both be 401.
7. WHEN 60 seconds have passed after the PUT of R16.5, THE `SubscriptionsByUser` index SHALL list exactly the test user's Desired_Keys.
8. WHEN the User saves the same preferences with `active` false and 60 seconds have passed, THE `SubscriptionsByUser` index SHALL list no row for the test user.
9. WHEN the User sends `GET /me/notifications` with the Id_Token, and again with a `cursor` that isn't a cursor, THE responses SHALL be 200 with no notification and a null next cursor, and 400.
10. WHEN the evidence steps have finished, THE Sync_Failures queue SHALL report `ApproximateNumberOfMessages` 0, and the Subscription_Sync log group SHALL hold one `subscriptions synced` line for each save of R16.5 and R16.8.
11. THE deploy commands in this spec SHALL name only `TennisDev-Stateful` and `TennisDev-App`.

### Requirement 17: Documentation close-out

**User Story:** As a developer, I want the architecture docs to match what S07 built, so that S06, S09 and S10 start
from accurate auth, API and sync behaviour and costs.

#### Acceptance Criteria

1. THE INFRASTRUCTURE.md SHALL describe as built: the User_Pool and Spa_Client in §6.2 with the settings fixed at creation marked, the Preferences_Api in §6.3 with the Q3 throttle, the Subscription_Sync column of §6.4, the new roles in §7, the new acknowledgements in §8, the S07 deploy notes in §10, the Cognito and HTTP API costs with the worst case under the stage throttle in §11, and §12 items 1, 6 and 12 settled.
2. THE SOFTWARE_ARCHITECTURE.md SHALL describe the four use cases as wired in §5.1, `decodePreferencesChange` as used in §6.3, and the API entrypoints, `auth.ts`, the HTTP error mapping and the Api_Contracts in §7.
3. THE DATA_MODEL.md SHALL describe AP-09 to AP-13 as built, answer §8 Q1 with the S07 caps, and name S07 in its status line.
4. THE README.md SHALL describe the three routes and how to get a dev Id_Token and call the Http_Api from the command line.
5. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S07 as done and record its scope changes, including the contradiction with root SPEC.md FR4 and its non-goals (Q4), and its hand-offs to S06, S09 and S10.
6. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary SHALL be recorded in the final task.

## Gate 1 questions (answered)

You approved all four recommendations at gate 1. Q3 changes INFRASTRUCTURE.md §6.3's documented throttle, which the
close-out records (R17.1).

- **Q1. Is `name` required? (R1.4, fixed at creation.)** INFRASTRUCTURE.md §6.2 says `fullname: { required: true }`;
  S03 D11 left the choice to S07, and the domain treats `name` as optional. **Recommendation: optional.** Whichever
  is chosen can never change for this pool. Optional lets the SPA ask for a name without the pool refusing sign-ups
  that lack one (CLI sign-ups included), and the email already reads correctly without a name. Required would make
  every account carry a name, which nothing in the system needs. **Answer: optional** (R1.4).
- **Q2. A CLI way to get a dev token? (R2.3, R2.4.)** The plan's evidence signs up a test user "with the Cognito
  CLI" and calls the API with curl. The SPA client allows only SRP, which the AWS CLI can't compute. **Recommendation:
  allow `ALLOW_ADMIN_USER_PASSWORD_AUTH` on the dev client only.** `admin-initiate-auth` needs IAM credentials for
  `cognito-idp:AdminInitiateAuth`, so it isn't open to the public, and prod stays SRP-only. The flows can be changed
  later. The alternative is a token script that implements SRP, which needs a new dependency or hand-written crypto.
  **Answer: dev only** (R2.3, R2.4).
- **Q3. Stage throttle and the £5 flag. (R4.2.)** INFRASTRUCTURE.md §6.3 sets 10 requests per second, burst 20.
  Normal use is about 3,000 requests a month: about $0.003 in API calls, and nothing measurable elsewhere. But self
  sign-up is open, so anyone can create an account and send requests up to the throttle. Kept at 10 requests per
  second for a whole month, that is about 26 million requests: roughly $26 of HTTP API calls, $5 of Lambda
  requests, $3 of DynamoDB reads, $6 of access logs and $18 of X-Ray traces (Lambda's default sampling records
  about 1.45 requests a second at this rate), so roughly $60 a month at us-east-1 list prices (eu-west-2 prices
  weren't checked). **This is over £5.** No throttle value keeps the worst case under £5 while active tracing is
  on, because X-Ray records at least one request a second: 1 request a second still costs about $17.
  **Recommendation: lower the stage to 2 requests per second with a burst of 10.** That is still far above what 10
  users need (a page load makes 2 requests), cuts the worst case to about $21, and leaves S08's $6 budget alert as
  the backstop. **Answer: lowered to 2/10** (R4.2).
- **Q4. Root `SPEC.md` and `ARCHITECTURE.md`. (R15.1.)** Earlier specs left both unchanged because S00 rewrites them
  (S01 Q1, S05 D9). S07 contradicts SPEC.md directly: FR4 says "No API Gateway or public endpoints", and the
  non-goals say preferences are edited by hand in DynamoDB. **Recommendation: follow the precedent** and record the
  contradiction in the plan's S07 scope changes, so the S00 rewrite picks it up. The alternative is to edit just
  FR4 and that non-goal now, which would leave the rest of SPEC.md (for example "empty = all courts" and an
  inclusive `hourEnd`) still out of date. **Answer: leave both unchanged and record the contradiction** (R15.1,
  R17.5).
