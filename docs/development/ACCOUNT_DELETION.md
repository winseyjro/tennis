# Account deletion runbook

> **Status:** written in S18 task 7.1, to be tried once in dev (task 7.2). **Last updated:** January 2027
> Not legal advice.

The privacy notice promises to delete a user's data on request, within one month. There is no delete route or button
(DATA_MODEL.md §8 Q4), so you run these steps by hand. The notice's wording about how long copies last comes from the
last section here.

Every command uses `aws-vault exec tennis --` and `eu-west-2`. Set the stage first: `STACK=TennisDev` to try it in dev,
`STACK=TennisProd` for a real request. **Check `$STACK` before every delete.** Nothing here is reversible.

```sh
export AWS_REGION=eu-west-2
STACK=TennisDev        # or TennisProd
EMAIL='person@example.com'   # the address they signed up with, and wrote to you from
```

## 0. Check who is asking

Only delete when the request comes from the address they signed up with. If it comes from another address, reply
asking them to write from the registered one. Record the date you got the request: the one-month clock starts then.

## 1. Find the stack's resources

Tables and the user pool have no fixed names (each stage gets generated ones), so read them from CloudFormation.

```sh
aws-vault exec tennis -- aws cloudformation list-stack-resources --region eu-west-2 \
  --stack-name "$STACK-Stateful" \
  --query "StackResourceSummaries[?ResourceType=='AWS::Cognito::UserPool' || ResourceType=='AWS::DynamoDB::GlobalTable'].[LogicalResourceId,PhysicalResourceId]" \
  --output table
```

Set the three values it prints (the logical IDs start with `UserPool`, `UserPreferences` and `NotificationHistory`;
the `CourtSubscription` table needs no step of its own):

```sh
POOL_ID=eu-west-2_xxxxxxxxx
PREFS_TABLE=...       # logical ID starts UserPreferences
HISTORY_TABLE=...     # logical ID starts NotificationHistory
```

## 2. Find the user's `sub`

The `sub` is the `userId` in both tables and is the Cognito username.

```sh
aws-vault exec tennis -- aws cognito-idp list-users --region eu-west-2 \
  --user-pool-id "$POOL_ID" --filter "email = \"$EMAIL\"" \
  --query "Users[].[Username,UserStatus,Attributes[?Name=='sub'].Value|[0]]" --output text
```

Expect exactly one line. Set `SUB` to the third column. If there is no line, the user isn't in Cognito (or the address
differs): check the spelling with them, and do step 6 for their support emails.

```sh
SUB=...
```

## 3. Delete the alert choices (and the subscription rows)

```sh
aws-vault exec tennis -- aws dynamodb delete-item --region eu-west-2 \
  --table-name "$PREFS_TABLE" --key "{\"userId\":{\"S\":\"$SUB\"}}"
```

The table's stream runs subscription-sync, which removes the user's `CourtSubscription` rows within a minute. Check:

```sh
aws-vault exec tennis -- aws dynamodb get-item --region eu-west-2 \
  --table-name "$PREFS_TABLE" --key "{\"userId\":{\"S\":\"$SUB\"}}"
```

It should print nothing. (`CourtSubscription` is keyed by court, day and hour, so it is not searched by user from the
CLI. Its `SubscriptionsByUser` index is, and the sync reads that; leave it to the stream.)

## 4. Delete the alert history

It expires by itself 90 days after each alert (TTL), but the notice promises deletion on request, so remove it now.

```sh
aws-vault exec tennis -- aws dynamodb query --region eu-west-2 \
  --table-name "$HISTORY_TABLE" \
  --key-condition-expression "userId = :u" --expression-attribute-values "{\":u\":{\"S\":\"$SUB\"}}" \
  --projection-expression "sentAt" --query "Items[].sentAt.S" --output text
```

For each `sentAt` it prints (tab-separated; none means there is no history, so go on):

```sh
for SENT_AT in $(aws-vault exec tennis -- aws dynamodb query --region eu-west-2 \
    --table-name "$HISTORY_TABLE" \
    --key-condition-expression "userId = :u" --expression-attribute-values "{\":u\":{\"S\":\"$SUB\"}}" \
    --projection-expression "sentAt" --query "Items[].sentAt.S" --output text); do
  aws-vault exec tennis -- aws dynamodb delete-item --region eu-west-2 \
    --table-name "$HISTORY_TABLE" \
    --key "{\"userId\":{\"S\":\"$SUB\"},\"sentAt\":{\"S\":\"$SENT_AT\"}}"
done
```

A query returns up to 1 MB per call, far more than one user's history. Run the query again: it should print nothing.

## 5. Delete the Cognito user

Do this after steps 3 and 4 so the `sub` is still known if a step fails.

```sh
aws-vault exec tennis -- aws cognito-idp admin-delete-user --region eu-west-2 \
  --user-pool-id "$POOL_ID" --username "$SUB"
```

Confirm the sign-in no longer works (the sign-in page says the email or password is wrong), and the step 2 command
prints nothing.

## 6. Support emails (prod only)

Messages the person sent to `help@courtping.net` sit in two places. The dev stack has no inbox, so skip this in the
dev trial.

**S3 (raw messages, kept 30 days).** The bucket belongs to the account-wide `TennisAccount` stack and is not
versioned, so a delete is final. Objects are named `inbound/<SES message id>`, with no index by sender, so search the
headers:

```sh
INBOX=$(aws-vault exec tennis -- aws cloudformation list-stack-resources --region eu-west-2 \
  --stack-name TennisAccount \
  --query "StackResourceSummaries[?ResourceType=='AWS::S3::Bucket' && starts_with(LogicalResourceId,'SupportInbox')].PhysicalResourceId" \
  --output text)
echo "$INBOX"     # one bucket name; stop if it prints more than one
for KEY in $(aws-vault exec tennis -- aws s3api list-objects-v2 --region eu-west-2 \
    --bucket "$INBOX" --prefix inbound/ --query "Contents[].Key" --output text); do
  if aws-vault exec tennis -- aws s3 cp --region eu-west-2 "s3://$INBOX/$KEY" - | grep -aqi -- "$EMAIL"; then
    echo "$KEY"
  fi
done
```

Read the keys it prints (they should be that person's messages only; a message that merely mentions the address in
its body also matches, which is fine to delete if it is theirs). Delete each:

```sh
aws-vault exec tennis -- aws s3 rm --region eu-west-2 "s3://$INBOX/inbound/<message id>"
```

**Gmail (the forwarded copy).** Search the owner's mailbox for `from:$EMAIL OR to:$EMAIL`, delete every thread
including your replies, then empty Trash (Gmail keeps Trash 30 days otherwise).

## 7. Reply and record

Reply to the person once done, within the month. Keep a note of the date of request and the date of deletion, with no
other personal data. If the user writes to sign up again later, that is a new account.

## What remains after the steps

| Copy | How long it lasts after deletion | Why it is left |
|---|---|---|
| DynamoDB point-in-time recovery of `UserPreferences` | Up to **35 days**. PITR is on for this table only (`DataTables.ts`, `pointInTimeRecoverySpecification`), with no `recoveryPeriodInDays` set, so it uses DynamoDB's 35-day default window. The deleted item exists only in those restore points, which are never browsable: reaching it means restoring a new table. | Can't be removed early. |
| `CourtSubscription`, `NotificationHistory`, `CourtAvailability` | None. Those tables have no PITR or other backup. | |
| Cognito | None. The pool has no backup feature. | |
| Lambda logs and the API access log | Up to **one month** from the request that wrote them. The API access log holds the `sub` and the IP address, and no email. | Left to expire. |
| Raw support emails in S3 | Gone after step 6; otherwise 30 days from receipt (lifecycle rule). | |
| DynamoDB stream records | Up to 24 hours, then gone. | |
| Gmail | Gone after step 6. | |

There is no AWS Backup plan, no S3 versioning on the inbox or any data bucket, and no other export of user data in
`infrastructure/lib`. If a PITR restore is ever done to recover `UserPreferences`, restore into a new table and
re-run step 3 for anyone deleted in the last 35 days before it is used.

The privacy notice says backups of alert choices "can last up to 35 days after deletion". That matches the table above,
and it is the notice's only backup line.
