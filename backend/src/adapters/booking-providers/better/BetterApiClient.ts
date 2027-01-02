import type { z } from "zod";

import type { BetterVenue } from "../../../domain/courts/Court";
import type { LondonDate } from "../../../domain/shared/LondonDate";
import { BetterDateNotViewable, BetterTimesResponse, type BetterSlot } from "./betterApi";

/** The part of the WHATWG fetch the client uses, so tests can inject one that serves recorded fixtures (D11). */
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export interface BetterApiClientOptions {
  /** Defaults to globalThis.fetch, looked up on each call. */
  readonly fetchImpl?: Fetch;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

/** Thrown for any failure to get a trustworthy times response: HTTP status, network, timeout or body shape. */
export class BetterApiError extends Error {
  // The worker logs an error's name (R8.3); without this it would read "Error".
  override readonly name: string = "BetterApiError";

  constructor(
    message: string,
    /** The requested London date, YYYY-MM-DD. */
    readonly date: string,
    /** The HTTP status, for a non-2xx response only. */
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

const DEFAULT_BASE_URL: string = "https://better-admin.org.uk/api";
// The legacy axios timeout (legacy/lambda/src/betterClient.ts). The worker fetches its 7 dates in parallel, so one
// check waits about one timeout at most, well inside the Worker's 30 s (S05 D1, D23).
const DEFAULT_TIMEOUT_MS: number = 10_000;

/** The header values of the legacy client, so Better sees the same requests from both paths (R5.1). */
const HEADERS: Readonly<Record<string, string>> = {
  Accept: "application/json",
  Origin: "https://bookings.better.org.uk",
  Referer: "https://bookings.better.org.uk/",
  "User-Agent": "Mozilla/5.0 (compatible; TennisCourtNotifier/1.0)",
};

/** Reads the Better `/v2/times` endpoint for one venue and date. Ported from legacy/lambda/src/betterClient.ts. */
export class BetterApiClient {
  private readonly fetchImpl: Fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: BetterApiClientOptions = {}) {
    // A wrapper instead of a reference to globalThis.fetch, so the global is read at call time. Tests replace it
    // after modules load, to prove no test reaches the live API (R15.1).
    this.fetchImpl = options.fetchImpl ?? ((input: string, init: RequestInit): Promise<Response> => fetch(input, init));
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * Every entry for `date`, BOOK and FULL alike, in response order. An entry Better lists but can't book yet has
   * status null, as does one with no status key (S06 D1); BetterProvider drops both. Returns [] for a 422 whose JSON
   * body has a non-empty `errors.date` list, which is how Better answers for a date it hasn't released yet (D32).
   * Throws BetterApiError on any other non-2xx status, a network error, no complete response within the timeout, or
   * a body that fails BetterTimesResponse or holds an entry for another date.
   */
  async fetchTimes(venue: BetterVenue, date: LondonDate): Promise<BetterTimesResponse["data"]> {
    const day: string = date.toString();
    const label: string = `Better times for ${venue.venueSlug}/${venue.activitySlug} on ${day}`;
    const url: string =
      `${this.baseUrl}/activities/venue/${encodeURIComponent(venue.venueSlug)}` +
      `/activity/${encodeURIComponent(venue.activitySlug)}/v2/times?${new URLSearchParams({ date: day }).toString()}`;
    // One signal for the request and the body read, so a response that stalls mid-body also times out.
    const signal: AbortSignal = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(url, { method: "GET", headers: HEADERS, signal });
      if (response.status === 422) {
        // Better answers 422 with a date error for a date outside its bookable window. CheckCourtAvailability only
        // asks for today + 7 from the 22:00 run (S19), so this is now the exception, not the daily state: it happens
        // if Better moves its window, or when a run asks for today + 7 before Better shows it (about 10pm; the exact
        // minute isn't verified). It means "no slots yet", not a failure: failing would make SQS redeliver the whole
        // court (about 4 more times, refetching every date from Better) on each run that hits it (D32). Any other
        // 422 body still fails, so an unexpected validation error isn't hidden.
        if (isDateNotViewable(await response.text())) return [];
        throw new BetterApiError(`${label}: HTTP 422 without a date error`, day, 422);
      }
      if (!response.ok) {
        // Release the connection without reading a body nobody uses.
        await response.body?.cancel().catch((): void => undefined);
        throw new BetterApiError(`${label}: HTTP ${response.status}`, day, response.status);
      }
      text = await response.text();
    } catch (error: unknown) {
      if (error instanceof BetterApiError) throw error;
      if (signal.aborted) {
        throw new BetterApiError(`${label}: timed out after ${this.timeoutMs} ms`, day, undefined, { cause: error });
      }
      throw new BetterApiError(`${label}: request failed: ${describeError(error)}`, day, undefined, { cause: error });
    }

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (error: unknown) {
      throw new BetterApiError(`${label}: body is not JSON`, day, undefined, { cause: error });
    }

    const result: z.ZodSafeParseResult<BetterTimesResponse> = BetterTimesResponse.safeParse(body);
    if (!result.success) {
      const issues: string = result.error.issues.map(describeIssue).join("; ");
      throw new BetterApiError(`${label}: unexpected body: ${issues}`, day, undefined, { cause: result.error });
    }

    // Better answers for the date it was asked about; anything else means the API changed, and storing those
    // entries under the requested date would be wrong.
    result.data.data.forEach((entry: BetterSlot, index: number): void => {
      if (entry.date !== day) {
        throw new BetterApiError(`${label}: data.${index}.date is ${entry.date}, expected ${day}`, day);
      }
    });
    return result.data.data;
  }
}

function isDateNotViewable(text: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return false;
  }
  return BetterDateNotViewable.safeParse(body).success;
}

function describeIssue(issue: z.core.$ZodIssue): string {
  const path: string = issue.path.length > 0 ? issue.path.map(String).join(".") : "body";
  return `${path}: ${issue.message}`;
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
