/**
 * Jest global setup — runs before all tests.
 * Sets stub environment variables so config.ts doesn't throw.
 */

process.env.AWS_REGION = "eu-west-1";
process.env.SES_FROM_EMAIL = "test@example.com";
process.env.DYNAMODB_TABLE_NAME = "test-table";
process.env.NOTIFY_HOUR_START = "7";
process.env.NOTIFY_HOUR_END = "22";
process.env.DAYS_AHEAD = "6";
