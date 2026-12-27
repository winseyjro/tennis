// Shared inputs for the handler-factory tests: the hand-written events in backend/test/fixtures/events/ and a Lambda
// context, so the orchestrator, worker and stream-handler tests (8.1, 8.3) invoke handlers the same way Lambda does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "aws-lambda";

const EVENTS_DIR: string = join(__dirname, "../../fixtures/events");

/** The parsed fixture, untyped: handlers validate their own input, so tests shouldn't assume its shape. */
export function loadEventFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(EVENTS_DIR, `${name}.json`), "utf8")) as unknown;
}

/** A Lambda context with fixed values. The deprecated callback methods throw, because no handler may use them. */
export function lambdaContext(functionName: string = "TennisDev-App-Orchestrator"): Context {
  const unused = (): never => {
    throw new Error("Handlers return promises; the callback-style context methods must not be called");
  };
  return {
    callbackWaitsForEmptyEventLoop: true,
    functionName,
    functionVersion: "$LATEST",
    invokedFunctionArn: `arn:aws:lambda:eu-west-2:123456789012:function:${functionName}`,
    memoryLimitInMB: "256",
    awsRequestId: "c6af9ac6-7b61-11e6-9a41-93e812345678",
    logGroupName: `/aws/lambda/${functionName}`,
    logStreamName: "2026/12/27/[$LATEST]0123456789abcdef0123456789abcdef",
    getRemainingTimeInMillis: (): number => 10_000,
    done: unused,
    fail: unused,
    succeed: unused,
  };
}
