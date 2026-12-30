// The retry policy TanStack Query uses for every API request (S10 R12.4 to R12.6). TanStack calls
// `retry(failureCount, error)` after each failure with the number of earlier failures (0 after the first), and
// `retryDelay(failureCount, error)` for the wait before that retry, so retries 1 and 2 wait retryDelay(0) and
// retryDelay(1). `createRetryPolicy(random)` takes the jitter source so the delays can be checked exactly.
import * as fc from "fast-check";
import { ApiError, ContractError, NetworkError } from "../../../src/lib/api/errors";
import { createRetryPolicy, retryPolicy, type RetryPolicy } from "../../../src/lib/api/retryPolicy";
/** One request outcome as the query sees it, with whether R12.5 counts it as retryable. */
interface Outcome {
  readonly error: unknown;
  readonly retryable: boolean;
}
const statusOutcome: fc.Arbitrary<Outcome> = fc
  .integer({ min: 300, max: 599 })
  .map((status: number) => ({
    error: new ApiError(status, `Status ${status}`),
    retryable: status === 429 || status >= 500,
  }));
// Weighted towards the statuses the API actually returns, so each branch is hit in every run.
const commonStatusOutcome: fc.Arbitrary<Outcome> = fc
  .constantFrom(400, 401, 403, 404, 429, 500, 502, 503, 504)
  .map((status: number) => ({
    error: new ApiError(status, `Status ${status}`, status === 400 ? ["courts: unknown court x"] : undefined),
    retryable: status === 429 || status >= 500,
  }));
const otherOutcome: fc.Arbitrary<Outcome> = fc.constantFrom<Outcome>(
  { error: new NetworkError({ cause: new TypeError("Failed to fetch") }), retryable: true },
  { error: new NetworkError(), retryable: true },
  // A body that fails its schema won't pass on a second try either.
  { error: new ContractError("courts response failed its schema"), retryable: false },
  // A raw TypeError is a bug in the client, not a network failure: the Http_Api_Client wraps fetch's own failures.
  { error: new TypeError("Cannot read properties of undefined"), retryable: false },
  { error: new Error("Something else"), retryable: false },
  { error: "a thrown string", retryable: false },
  { error: undefined, retryable: false },
);
const outcome: fc.Arbitrary<Outcome> = fc.oneof(statusOutcome, commonStatusOutcome, otherOutcome);
const random: fc.Arbitrary<number> = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true });
describe("R12.6 the retry policy", () => {
  // Feature: 10-frontend-app, Property 5: The retry policy never retries a client error
  // **Validates: Requirements 12.4, 12.5, 12.6**
  it("Property 5: retries only 429, 5xx and network failures, and never more than twice", async () => {
    await fc.assert(
      fc.property(outcome, fc.nat({ max: 10 }), random, (result: Outcome, failureCount: number, r: number) => {
        const policy: RetryPolicy = createRetryPolicy(() => r);
        expect(policy.retry(failureCount, result.error)).toBe(result.retryable && failureCount < 2);
      }),
      { numRuns: 100 },
    );
  });
});
describe("R12.4 no retry on a 4xx", () => {
  it.each([400, 401, 403, 404])("doesn't retry %i even on the first failure", (status: number) => {
    expect(retryPolicy.retry(0, new ApiError(status, "No"))).toBe(false);
  });
});
describe("R12.5 two retries, about 1 s and then about 3 s later", () => {
  it.each([429, 500, 503])("retries %i after the first and second failures only", (status: number) => {
    const error: ApiError = new ApiError(status, "Try again");
    expect([0, 1, 2].map((failureCount: number) => retryPolicy.retry(failureCount, error))).toEqual([
      true,
      true,
      false,
    ]);
  });
  it("retries a network failure after the first and second failures only", () => {
    const error: NetworkError = new NetworkError({ cause: new TypeError("Failed to fetch") });
    expect([0, 1, 2].map((failureCount: number) => retryPolicy.retry(failureCount, error))).toEqual([
      true,
      true,
      false,
    ]);
  });
  it.each([
    { random: 0, first: 750, second: 2250 },
    { random: 0.5, first: 1000, second: 3000 },
  ])("waits $first ms and then $second ms when the jitter source gives $random", ({ random: r, first, second }) => {
    const policy: RetryPolicy = createRetryPolicy(() => r);
    const error: ApiError = new ApiError(503, "Try again");
    expect(policy.retryDelay(0, error)).toBeCloseTo(first, 6);
    expect(policy.retryDelay(1, error)).toBeCloseTo(second, 6);
  });
  it("stays within 25 % of 1 s and 3 s for a jitter source just below 1", () => {
    const policy: RetryPolicy = createRetryPolicy(() => 0.999999);
    const error: NetworkError = new NetworkError();
    expect(policy.retryDelay(0, error)).toBeGreaterThan(1240);
    expect(policy.retryDelay(0, error)).toBeLessThanOrEqual(1250);
    expect(policy.retryDelay(1, error)).toBeGreaterThan(3740);
    expect(policy.retryDelay(1, error)).toBeLessThanOrEqual(3750);
  });
  it("uses Math.random by default, so the shipped delays vary and stay within 25 %", () => {
    const error: ApiError = new ApiError(500, "Try again");
    const firsts: number[] = Array.from({ length: 100 }, () => retryPolicy.retryDelay(0, error));
    const seconds: number[] = Array.from({ length: 100 }, () => retryPolicy.retryDelay(1, error));
    for (const delay of firsts) expect(delay >= 750 && delay <= 1250).toBe(true);
    for (const delay of seconds) expect(delay >= 2250 && delay <= 3750).toBe(true);
    expect(new Set(firsts).size).toBeGreaterThan(1);
  });
});
