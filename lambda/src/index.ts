/**
 * Entry point — works both as a local script and as an AWS Lambda handler.
 *
 * NOTE: This is the LEGACY notifier - replaced by the new event-driven architecture.
 * Kept for reference only. The new system uses:
 * - orchestrator.ts → worker.ts → stream-handler.ts → notifier.ts
 *
 * Local:  npx ts-node src/index.ts
 * Lambda: handler export is picked up automatically by the runtime.
 */

import { checkAllCourts } from "./checker";
// import { notifyAllUsers } from "./notifier"; // OLD function removed
import { getActiveUsers } from "./userStore";

// ---------------------------------------------------------------------------
// Core run function
// ---------------------------------------------------------------------------

async function run(): Promise<void> {
  console.log(`[${new Date().toISOString()}] Starting tennis court check...`);
  console.log("ERROR: Legacy notifier removed. Use the new event-driven architecture instead.");
  console.log("New flow: orchestrator → worker → stream-handler → notifier");

  // // 1. Fetch all available slots across all courts and dates
  // const available = await checkAllCourts();
  // console.log(`\nFound ${available.length} court/date combination(s) with available slots.`);

  // // 2. Load all active user preferences from DynamoDB
  // const users = await getActiveUsers();
  // console.log(`Loaded ${users.length} active user(s) from DynamoDB.`);

  // // 3. Send each user a personalised email for their matching slots
  // await notifyAllUsers(users, available);

  console.log(`\n[${new Date().toISOString()}] Done.`);
}

// ---------------------------------------------------------------------------
// Lambda handler
// ---------------------------------------------------------------------------

/** AWS Lambda handler — called by EventBridge Scheduler on each trigger */
export const handler = async (): Promise<{ statusCode: number; body: string }> => {
  await run();
  return { statusCode: 200, body: "OK" };
};

// ---------------------------------------------------------------------------
// Local script entrypoint
// ---------------------------------------------------------------------------

if (require.main === module) {
  run().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
}
