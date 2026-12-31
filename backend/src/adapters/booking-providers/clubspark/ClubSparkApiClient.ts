import type { z } from "zod";

import type { Clock } from "../../../application/ports/Clock";
import type { ClubSparkVenue } from "../../../domain/courts/Court";
import type { LondonDate } from "../../../domain/shared/LondonDate";
import { systemClock } from "../../clock/systemClock";
import type { Fetch } from "../better/BetterApiClient";
import { ClubSparkSessionsResponse, type ClubSparkResource } from "./clubsparkApi";
import { httpsFetch } from "./httpsFetch";

export interface ClubSparkApiClientOptions {
  /** Defaults to httpsFetch, a node:https transport that looks up https.request on each call (D15). */
  readonly fetchImpl?: Fetch;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  /** Times the coalescing cache (S12 D6). Defaults to systemClock. */
  readonly clock?: Clock;
}

/**
 * What a reply said about itself, for telling a Cloudflare challenge from ClubSpark's own error (investigation I4
 * follow-up, 2026-12-30). Each field is set only when the reply had it.
 */
export interface ClubSparkReplyDetails {
  /** The HTTP status, for a non-2xx response only. */
  readonly status?: number;
  /** The `cf-mitigated` header; `challenge` when Cloudflare served a challenge page. */
  readonly cfMitigated?: string;
  /** The `cf-ray` header, which Cloudflare can look up. */
  readonly cfRay?: string;
  readonly contentType?: string;
  /** The body's first 300 characters, for a non-2xx response or a body that isn't JSON. */
  readonly bodyStart?: string;
}

/** Thrown for any failure to get a trustworthy sessions response: HTTP status, network, timeout or body shape. */
export class ClubSparkApiError extends Error {
  // The worker logs an error's name; without this it would read "Error".
  override readonly name: string = "ClubSparkApiError";
  // Own enumerable properties, so Powertools Logger prints them with the error in `court check failed`.
  readonly status?: number;
  readonly cfMitigated?: string;
  readonly cfRay?: string;
  readonly contentType?: string;
  readonly bodyStart?: string;

  constructor(
    message: string,
    readonly venueIdentifier: string,
    /** The requested range, YYYY-MM-DD, inclusive. */
    readonly from: string,
    readonly to: string,
    reply: ClubSparkReplyDetails = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.status = reply.status;
    this.cfMitigated = reply.cfMitigated;
    this.cfRay = reply.cfRay;
    this.contentType = reply.contentType;
    this.bodyStart = reply.bodyStart;
  }
}

const DEFAULT_BASE_URL: string = "https://clubspark.lta.org.uk/v0/VenueBooking";
// The same as BetterApiClient. A check makes one request (D6), so it waits one timeout at most, well inside the
// Worker's 30 s (S05 D1).
const DEFAULT_TIMEOUT_MS: number = 10_000;
// Longer than one check (the Worker times out at 30 s), so a check's parallel date calls share one request, and far
// shorter than the 5 minutes between the closest scheduled runs, so the next run always fetches afresh (D6).
const COALESCE_MS: number = 60_000;
// Enough of a challenge page to recognise it in a log line.
const BODY_START_CHARS: number = 300;
// A UTF-8 character is at most 4 bytes, so this many bytes always hold the first BODY_START_CHARS characters.
const BODY_START_MAX_BYTES: number = BODY_START_CHARS * 4;

// Clubspark authorised this app, so the requests say what they are: no browser headers and no `_` cache-buster
// (D11, I4, I11).
const HEADERS: Readonly<Record<string, string>> = {
  Accept: "application/json",
  "User-Agent": "CourtPing/1.0 (+https://courtping.net)",
};

interface CacheEntry {
  readonly response: Promise<ClubSparkSessionsResponse>;
  /** When the request succeeded, in epoch ms; undefined while it is in flight. */
  succeededAt?: number;
}

/** Reads ClubSpark's `GetVenueSessions` endpoint for one venue and a range of dates. */
export class ClubSparkApiClient {
  private readonly fetchImpl: Fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly clock: Clock;
  private readonly cache: Map<string, CacheEntry> = new Map();

  constructor(options: ClubSparkApiClientOptions = {}) {
    // node:https, not globalThis.fetch: Cloudflare challenges the TLS handshake of Node's fetch (D15). The transport
    // reads https.request at call time, so tests can replace it after modules load and prove no test reaches the
    // live API (R5.4 as amended, R13.1).
    this.fetchImpl = options.fetchImpl ?? httpsFetch;
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.clock = options.clock ?? systemClock;
  }

  /**
   * Sessions for every resource, for each date from `from` to `to` inclusive. A call for the same venue and range
   * as one in flight, or one that succeeded less than 60 s ago, shares its result instead of fetching again (D6,
   * R7.2); a failed request is forgotten at once, so the next call fetches again (R7.3). Throws ClubSparkApiError on
   * a non-2xx status, a network error, no complete response within the timeout, a body that fails
   * ClubSparkSessionsResponse, or a resource whose Days aren't exactly the requested dates. Never retries (R5.5).
   */
  fetchSessions(venue: ClubSparkVenue, from: LondonDate, to: LondonDate): Promise<ClubSparkSessionsResponse> {
    const now: number = this.clock.now().getTime();
    this.dropExpired(now);
    const key: string = `${venue.venueIdentifier}|${from.toString()}|${to.toString()}`;
    const cached: CacheEntry | undefined = this.cache.get(key);
    if (cached !== undefined) return cached.response;

    const response: Promise<ClubSparkSessionsResponse> = this.request(venue, from, to);
    const entry: CacheEntry = { response };
    this.cache.set(key, entry);
    // Attached before any caller's handler, so the entry is updated or gone by the time a caller sees the result.
    // The rejection handler also keeps this derived promise from being reported as unhandled; callers still get the
    // rejection through `response`.
    void response.then(
      (): void => {
        entry.succeededAt = this.clock.now().getTime();
      },
      (): void => {
        if (this.cache.get(key) === entry) this.cache.delete(key);
      },
    );
    return response;
  }

  /** Drops successes 60 s old or more, so a long-lived Lambda container doesn't keep every past range. */
  private dropExpired(now: number): void {
    for (const [key, entry] of this.cache) {
      if (entry.succeededAt !== undefined && now - entry.succeededAt >= COALESCE_MS) this.cache.delete(key);
    }
  }

  private async request(venue: ClubSparkVenue, from: LondonDate, to: LondonDate): Promise<ClubSparkSessionsResponse> {
    const start: string = from.toString();
    const end: string = to.toString();
    const label: string = `ClubSpark sessions for ${venue.venueIdentifier} from ${start} to ${end}`;
    const fail = (message: string, reply: ClubSparkReplyDetails = {}, cause?: unknown): ClubSparkApiError =>
      new ClubSparkApiError(
        `${label}: ${message}`,
        venue.venueIdentifier,
        start,
        end,
        reply,
        cause === undefined ? undefined : { cause },
      );
    // URLSearchParams would drop the empty values' `=`, so the query is written out. The dates are YYYY-MM-DD and
    // need no encoding.
    const url: string =
      `${this.baseUrl}/${encodeURIComponent(venue.venueIdentifier)}/GetVenueSessions` +
      `?resourceID=&startDate=${start}&endDate=${end}&roleId=`;

    // setTimeout and AbortController rather than AbortSignal.timeout, whose timer Jest's fake timers can't drive,
    // so the 10 s limit is testable without waiting (R5.3). One signal covers the request and the body read, so a
    // response that stalls mid-body also times out.
    const controller: AbortController = new AbortController();
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => controller.abort(), this.timeoutMs);
    let text: string;
    let contentType: string | undefined;
    try {
      const response: Response = await this.fetchImpl(url, {
        method: "GET",
        headers: HEADERS,
        signal: controller.signal,
      });
      contentType = header(response, "content-type");
      if (!response.ok) {
        const reply: ClubSparkReplyDetails = {
          status: response.status,
          cfMitigated: header(response, "cf-mitigated"),
          cfRay: header(response, "cf-ray"),
          contentType,
          bodyStart: await readBodyStart(response),
        };
        throw fail(`HTTP ${response.status}${describeReply(reply)}`, reply);
      }
      text = await response.text();
    } catch (error: unknown) {
      if (error instanceof ClubSparkApiError) throw error;
      if (controller.signal.aborted) throw fail(`timed out after ${this.timeoutMs} ms`, {}, error);
      throw fail(`request failed: ${describeError(error)}`, {}, error);
    } finally {
      clearTimeout(timer);
    }

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (error: unknown) {
      // A Cloudflare challenge page can arrive as HTML with status 200 (design Error Handling).
      throw fail("body is not JSON", { contentType, bodyStart: firstChars(text) }, error);
    }

    const result: z.ZodSafeParseResult<ClubSparkSessionsResponse> = ClubSparkSessionsResponse.safeParse(body);
    if (!result.success) {
      const issues: string = result.error.issues.map(describeIssue).join("; ");
      throw fail(`unexpected body: ${issues}`, {}, result.error);
    }

    // ClubSpark answers for the range it was asked about; anything else means the API changed, and reading those
    // days as the requested dates would be wrong (R6.3).
    const expected: readonly string[] = datesFrom(from, to);
    result.data.Resources.forEach((resource: ClubSparkResource, index: number): void => {
      const got: string[] = resource.Days.map((day: { readonly Date: string }) => day.Date.slice(0, 10));
      if (got.length !== expected.length || got.some((date: string, i: number) => date !== expected[i])) {
        throw fail(`Resources.${index} (${resource.ID}) has Days [${got.join(", ")}], expected each date in the range`);
      }
    });
    return result.data;
  }
}

function header(response: Response, name: string): string | undefined {
  return response.headers.get(name) ?? undefined;
}

/**
 * The first BODY_START_CHARS characters of a body nobody else reads. Reads at most BODY_START_MAX_BYTES, then
 * cancels the rest, so a large or endless body can't hold the check. Undefined for an empty or unreadable body:
 * the status matters more than the body, so a failed read doesn't replace it.
 */
async function readBodyStart(response: Response): Promise<string | undefined> {
  if (response.body === null) return undefined;
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const decoder: TextDecoder = new TextDecoder();
  let text: string = "";
  let bytes: number = 0;
  try {
    while (bytes < BODY_START_MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // Keep what was read: a body that fails mid-way still shows its start.
  } finally {
    // Releases the connection without reading the rest.
    await reader.cancel().catch((): void => undefined);
  }
  const start: string = firstChars(text);
  return start === "" ? undefined : start;
}

/** The first BODY_START_CHARS characters, counted in code points so no surrogate pair is split. */
function firstChars(text: string): string {
  return Array.from(text.slice(0, BODY_START_CHARS * 2))
    .slice(0, BODY_START_CHARS)
    .join("");
}

/** ` (cf-mitigated: challenge, cf-ray: …, text/html)`, with only the parts the reply had; empty when it had none. */
function describeReply(reply: ClubSparkReplyDetails): string {
  const parts: string[] = [];
  if (reply.cfMitigated !== undefined) parts.push(`cf-mitigated: ${reply.cfMitigated}`);
  if (reply.cfRay !== undefined) parts.push(`cf-ray: ${reply.cfRay}`);
  if (reply.contentType !== undefined) parts.push(reply.contentType);
  return parts.length === 0 ? "" : ` (${parts.join(", ")})`;
}

/** The dates `from` to `to` inclusive, YYYY-MM-DD. Empty when `to` is before `from`. */
function datesFrom(from: LondonDate, to: LondonDate): readonly string[] {
  const last: string = to.toString();
  const dates: string[] = [];
  // YYYY-MM-DD strings sort as dates do. The checks look at most a fortnight ahead, so the bound is never reached.
  for (let date: LondonDate = from; date.toString() <= last && dates.length <= 400; date = date.plusDays(1)) {
    dates.push(date.toString());
  }
  return dates;
}

function describeIssue(issue: z.core.$ZodIssue): string {
  const path: string = issue.path.length > 0 ? issue.path.map(String).join(".") : "body";
  return `${path}: ${issue.message}`;
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
