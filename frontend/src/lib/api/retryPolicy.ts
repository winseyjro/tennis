// The retry policy for every API request (S10 R12.4 to R12.6), in TanStack Query's terms: after a failure it calls
// `retry(failureCount, error)` with the number of earlier failures (0 after the first), and waits
// `retryDelay(failureCount, error)` before that retry.
import { ApiError, NetworkError } from "./errors";

export interface RetryPolicy {
  retry(failureCount: number, error: unknown): boolean;
  retryDelay(failureCount: number, error: unknown): number;
}

const MAX_RETRIES: number = 2;
const FIRST_DELAY_MS: number = 1000;
const SECOND_DELAY_MS: number = 3000;
// Each delay is varied by up to 25 % either way, so clients that failed together don't all retry together.
const JITTER: number = 0.25;

/** `random` returns a number in [0, 1), as Math.random does; tests pass a fixed one to check the delays exactly. */
export function createRetryPolicy(random: () => number = Math.random): RetryPolicy {
  return {
    retry: (failureCount: number, error: unknown): boolean => failureCount < MAX_RETRIES && isRetryable(error),
    retryDelay: (failureCount: number): number =>
      (failureCount === 0 ? FIRST_DELAY_MS : SECOND_DELAY_MS) * (1 - JITTER + 2 * JITTER * random()),
  };
}

/**
 * Only failures that can pass on a second try: a network failure, throttling (429) or a server error (5xx). A 4xx
 * won't change (a 401 has its own single repeat in HttpApi), and neither will a ContractError or a bug.
 */
function isRetryable(error: unknown): boolean {
  if (error instanceof NetworkError) return true;
  return error instanceof ApiError && (error.status === 429 || error.status >= 500);
}

/** The policy the app's QueryClient uses, with Math.random as the jitter source. */
export const retryPolicy: RetryPolicy = createRetryPolicy();
