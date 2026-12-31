import * as fc from "fast-check";

import {
  ClubSparkApiClient,
  ClubSparkApiError,
} from "../../../../../src/adapters/booking-providers/clubspark/ClubSparkApiClient";
import type { ClubSparkSessionsResponse } from "../../../../../src/adapters/booking-providers/clubspark/clubsparkApi";
import type { Clock } from "../../../../../src/application/ports/Clock";
import type { ClubSparkVenue } from "../../../../../src/domain/courts/Court";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import { fetchThat, forbidLiveFetch, type FakeFetch } from "../better/betterFixtures";
import {
  BROCKWELL_VENUE,
  forbidLiveHttps,
  loadClubSparkFixture,
  loadSessionsFixtureFile,
  replyWith,
  servingFixture,
  sessionsFixtureNames,
  spanRange,
  startLocalServer,
  wireDate,
  type LocalServer,
} from "./clubsparkFixtures";

const RECORDED_DATE: LondonDate = LondonDate.parse("2026-12-30");
const WEEK_END: LondonDate = LondonDate.parse("2027-01-06");
const SESSIONS_URL: string = "https://clubspark.lta.org.uk/v0/VenueBooking/brockwellpark/GetVenueSessions";

// The client is built before forbidLiveHttps's beforeEach replaces https.request, so a test that sees the spy
// called proves the default transport reads https.request at call time, not at construction (R5.4, D15).
const builtBeforeTheSpy: ClubSparkApiClient = new ClubSparkApiClient();

const liveFetch = forbidLiveFetch();
const liveHttps = forbidLiveHttps();

/** A clock a test can move, so the 60 s coalescing window can be crossed without waiting (R7.2). */
class MovableClock implements Clock {
  private instant: number;
  constructor(start: Date) {
    this.instant = start.getTime();
  }
  now(): Date {
    return new Date(this.instant);
  }
  advance(ms: number): void {
    this.instant += ms;
  }
}

const T0: Date = new Date("2026-12-30T10:00:00Z");

function clientFor(fake: FakeFetch, clock: Clock = new MovableClock(T0)): ClubSparkApiClient {
  return new ClubSparkApiClient({ fetchImpl: fake.fetchImpl, clock });
}

/** The Brockwell recording, padded to `from`…`to` so its Days match the range the client asks for. */
function brockwellFor(from: LondonDate, to: LondonDate): unknown {
  return spanRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"), from, to);
}

/** Resolves to the error fetchSessions rejects with, so a test can check its type and message together. */
async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof Error) return error;
    throw new Error(`Rejected with a non-Error: ${String(error)}`, { cause: error });
  }
  throw new Error("Expected fetchSessions to reject, but it resolved");
}

function expectNamesVenueAndRange(error: Error, venue: string, from: string, to: string): void {
  expect(error).toBeInstanceOf(ClubSparkApiError);
  expect(error.message).toContain(venue);
  expect(error.message).toContain(from);
  expect(error.message).toContain(to);
}

/** A free session that passes the schema, for cases that break exactly one field. */
function validSession(): Record<string, unknown> {
  return { StartTime: 420, EndTime: 540, Interval: 60, Capacity: 1, Category: 0, Cost: 8 };
}

/** A one-resource, one-day body for RECORDED_DATE holding `sessions`. */
function bodyWith(sessions: readonly unknown[], top: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    TimeZone: "Europe/London",
    MinimumInterval: 60,
    Resources: [{ ID: "r1", Name: "Court 1", Category: 1, Days: [{ Date: wireDate(RECORDED_DATE), Sessions: sessions }] }],
    ...top,
  };
}

describe("R5.1 ClubSparkApiClient sends one GET to GetVenueSessions for the range", () => {
  it("sends the exact URL for Brockwell for 2026-12-30 to 2027-01-06", async () => {
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, WEEK_END));

    await clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END);

    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.url).toBe(
      `${SESSIONS_URL}?resourceID=&startDate=2026-12-30&endDate=2027-01-06&roleId=`,
    );
    expect(fake.requests[0]?.init.method ?? "GET").toBe("GET");
  });

  it("URL-encodes the venue identifier", async () => {
    const venue: ClubSparkVenue = { ...BROCKWELL_VENUE, venueIdentifier: "Some Venue/Park" };
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, RECORDED_DATE));

    await clientFor(fake).fetchSessions(venue, RECORDED_DATE, RECORDED_DATE);

    expect(new URL(fake.requests[0]?.url ?? "").pathname).toBe(
      "/v0/VenueBooking/Some%20Venue%2FPark/GetVenueSessions",
    );
  });

  it("puts the path under a given baseUrl", async () => {
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, RECORDED_DATE));

    await new ClubSparkApiClient({ fetchImpl: fake.fetchImpl, baseUrl: "https://clubspark.test/v0/VenueBooking" })
      .fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, RECORDED_DATE);

    expect(fake.requests[0]?.url).toBe(
      "https://clubspark.test/v0/VenueBooking/brockwellpark/GetVenueSessions" +
      "?resourceID=&startDate=2026-12-30&endDate=2026-12-30&roleId=",
    );
  });
});

describe("R5.2 ClubSparkApiClient sends honest headers and no browser imitation", () => {
  it("sends exactly Accept and User-Agent, and no Origin, Referer, X-Requested-With or `_`", async () => {
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, WEEK_END));

    await clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END);

    // Headers normalises a plain object, an array of pairs or a Headers instance, so 3.2 may pass any of them.
    const headers: Headers = new Headers(fake.requests[0]?.init.headers);
    expect([...headers.keys()].sort()).toEqual(["accept", "user-agent"]);
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("user-agent")).toBe("CourtPing/1.0 (+https://courtping.net)");
    expect(headers.has("origin")).toBe(false);
    expect(headers.has("referer")).toBe(false);
    expect(headers.has("x-requested-with")).toBe(false);
    const url: URL = new URL(fake.requests[0]?.url ?? "");
    expect([...url.searchParams.keys()]).toEqual(["resourceID", "startDate", "endDate", "roleId"]);
  });
});

describe("R5.3 ClubSparkApiClient gives up after 10 seconds", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("passes an AbortSignal, so a slow response can be cut off", async () => {
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, RECORDED_DATE));

    await clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, RECORDED_DATE);

    expect(fake.requests[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("aborts a fetch that never resolves and throws ClubSparkApiError at 10 s, not before", async () => {
    // Fake timers drive the timeout, so the timer must be one Jest fakes (setTimeout + AbortController). A client
    // using AbortSignal.timeout would wait a real 10 s and fail this test on Jest's 5 s limit.
    jest.useFakeTimers();
    // Behaves like Node's fetch: never answers, and rejects with the signal's reason once it aborts. Without a
    // signal it fails at once, so a client that forgot the timeout fails this test instead of hanging it.
    const fake: FakeFetch = fetchThat(
      (init: RequestInit) =>
        new Promise<Response>((_resolve: (response: Response) => void, reject: (reason: unknown) => void) => {
          const signal: AbortSignal | null | undefined = init.signal;
          if (signal === null || signal === undefined) {
            reject(new Error("fetchSessions passed no AbortSignal"));
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const client: ClubSparkApiClient = new ClubSparkApiClient({ fetchImpl: fake.fetchImpl });

    let settled: boolean = false;
    const result: Promise<Error> = rejectionOf(client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END)).finally(
      () => {
        settled = true;
      },
    );

    await jest.advanceTimersByTimeAsync(9_999);
    expect(settled).toBe(false);
    expect(fake.requests[0]?.init.signal?.aborted).toBe(false);

    await jest.advanceTimersByTimeAsync(1);
    const error: Error = await result;
    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2027-01-06");
    expect(error.message).toMatch(/time(d)? ?out/i);
    expect(fake.requests[0]?.init.signal?.aborted).toBe(true);
  });
});

// R5.4 as amended on 2026-12-30 (D15): the default transport is node:https, not globalThis.fetch, because Cloudflare
// challenges the TLS handshake of Node's fetch.
describe("R5.4 ClubSparkApiClient uses the fetch it is given, or the node:https transport", () => {
  it("uses an injected fetch, and neither globalThis.fetch nor https.request", async () => {
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, RECORDED_DATE));

    await clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, RECORDED_DATE);

    expect(fake.requests).toHaveLength(1);
    expect(liveFetch.spy()).not.toHaveBeenCalled();
    expect(liveHttps.spy()).not.toHaveBeenCalled();
  });

  it("with no fetchImpl, sends through https.request read at call time, never globalThis.fetch (here the guard's spy forwards to a local server)", async () => {
    const server: LocalServer = await startLocalServer(
      replyWith(200, JSON.stringify(brockwellFor(RECORDED_DATE, RECORDED_DATE))),
    );
    try {
      liveHttps.allowCalls(1);
      liveHttps.spy().mockImplementation(server.request);

      const response: ClubSparkSessionsResponse = await builtBeforeTheSpy.fetchSessions(
        BROCKWELL_VENUE,
        RECORDED_DATE,
        RECORDED_DATE,
      );

      expect(response.Resources.length).toBeGreaterThan(0);
      expect(liveHttps.spy()).toHaveBeenCalledTimes(1);
      expect(String(liveHttps.spy().mock.calls[0]?.[0])).toBe(
        `${SESSIONS_URL}?resourceID=&startDate=2026-12-30&endDate=2026-12-30&roleId=`,
      );
      expect(server.received[0]?.headers["accept"]).toBe("application/json");
      expect(server.received[0]?.headers["user-agent"]).toBe("CourtPing/1.0 (+https://courtping.net)");
      expect(server.received[0]?.headers).not.toHaveProperty("accept-encoding");
      expect(liveFetch.spy()).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });
});

describe("R5.5 ClubSparkApiClient doesn't retry", () => {
  it("calls fetch once for a 500", async () => {
    const fake: FakeFetch = servingFixture(loadClubSparkFixture("sessions-unknown-venue-500"), 500);

    await expect(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END)).rejects.toBeInstanceOf(
      ClubSparkApiError,
    );

    expect(fake.requests).toHaveLength(1);
  });

  it("calls fetch once for a network error", async () => {
    const fake: FakeFetch = fetchThat(() => Promise.reject(new TypeError("fetch failed")));

    await expect(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END)).rejects.toBeInstanceOf(
      ClubSparkApiError,
    );

    expect(fake.requests).toHaveLength(1);
  });
});

describe("R6.1 / R6.2 ClubSparkApiClient rejects a body that fails the schema", () => {
  it.each<[string, Record<string, unknown>, string | undefined]>([
    ["a missing MinimumInterval", bodyWith([validSession()], { MinimumInterval: undefined }), "MinimumInterval"],
    ["a MinimumInterval of 0", bodyWith([validSession()], { MinimumInterval: 0 }), "MinimumInterval"],
    ["no Resources", bodyWith([validSession()], { Resources: undefined }), "Resources"],
    ["a non-integer StartTime", bodyWith([{ ...validSession(), StartTime: 420.5 }]), "StartTime"],
    ["a missing Capacity", bodyWith([{ ...validSession(), Capacity: undefined }]), "Capacity"],
    ["a negative Cost", bodyWith([{ ...validSession(), Cost: -1 }]), "Cost"],
    ["an EndTime equal to StartTime", bodyWith([{ ...validSession(), EndTime: 420 }]), undefined],
    ["an EndTime before StartTime", bodyWith([{ ...validSession(), EndTime: 360 }]), undefined],
    ["a length that isn't a multiple of Interval", bodyWith([{ ...validSession(), EndTime: 510 }]), undefined],
    ["an Interval of 0", bodyWith([{ ...validSession(), Interval: 0 }]), undefined],
  ])("throws ClubSparkApiError for %s", async (_case: string, body: Record<string, unknown>, field?: string) => {
    const fake: FakeFetch = servingFixture(body);

    const error: Error = await rejectionOf(
      clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, RECORDED_DATE),
    );

    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2026-12-30");
    if (field !== undefined) expect(error.message).toContain(field);
  });

  it("accepts the valid body those cases break one field of", async () => {
    const fake: FakeFetch = servingFixture(bodyWith([validSession()]));

    await expect(
      clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, RECORDED_DATE),
    ).resolves.toBeDefined();
  });
});

describe("R6.1 ClubSparkApiClient keeps Restrictions", () => {
  it("returns a session's Restrictions as sent, beside the fields the provider reads, and strips the rest", async () => {
    const restrictions: unknown[] = [{ Type: 1, Description: "Members only" }];
    const fake: FakeFetch = servingFixture(
      bodyWith([{ ...validSession(), Name: "Default", ID: "s1", Colour: "#fff", Restrictions: restrictions }]),
    );

    const response: ClubSparkSessionsResponse = await clientFor(fake).fetchSessions(
      BROCKWELL_VENUE,
      RECORDED_DATE,
      RECORDED_DATE,
    );

    expect(response.Resources[0]?.Days[0]?.Sessions[0]).toStrictEqual({ ...validSession(), Restrictions: restrictions });
  });
});

describe("R6.3 ClubSparkApiClient rejects Days that don't match the range", () => {
  it.each<[string, string, string]>([
    ["a range longer than the Days", "2026-12-30", "2026-12-31"],
    ["a range that starts after the Days", "2026-12-31", "2026-12-31"],
    ["a range that ends before the Days", "2026-12-29", "2026-12-29"],
  ])("names the venue and the range for %s", async (_case: string, from: string, to: string) => {
    const fake: FakeFetch = servingFixture(loadClubSparkFixture("sessions-brockwellpark-2026-12-30"));

    const error: Error = await rejectionOf(
      clientFor(fake).fetchSessions(BROCKWELL_VENUE, LondonDate.parse(from), LondonDate.parse(to)),
    );

    expectNamesVenueAndRange(error, "brockwellpark", from, to);
  });

  it("rejects a response where one resource lacks a date the others have", async () => {
    const body = brockwellFor(RECORDED_DATE, WEEK_END) as { Resources: { Days: unknown[] }[] };
    body.Resources[1]?.Days.pop();
    const fake: FakeFetch = servingFixture(body);

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2027-01-06");
  });
});

describe("R6.4 / R13.5 ClubSparkApiClient throws ClubSparkApiError with the status for a non-2xx", () => {
  it("gives status 500 for the recorded unknown-venue body", async () => {
    const fake: FakeFetch = servingFixture(loadClubSparkFixture("sessions-unknown-venue-500"), 500);

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2027-01-06");
    expect((error as ClubSparkApiError).status).toBe(500);
    expect(error.message).toContain("500");
  });

  it.each([403, 404, 429, 503])("gives the status for HTTP %i", async (status: number) => {
    const fake: FakeFetch = servingFixture({ Message: "nope" }, status);

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expect(error).toBeInstanceOf(ClubSparkApiError);
    expect((error as ClubSparkApiError).status).toBe(status);
  });
});

// The dev deploy's 403s said only "HTTP 403"; these details tell a Cloudflare challenge from ClubSpark's own refusal
// (investigation I4 follow-up, 2026-12-30).
describe("R6.4 ClubSparkApiError carries Cloudflare's details for a non-2xx", () => {
  // Shaped like Cloudflare's "Just a moment..." page, and longer than the 300 characters kept.
  const CHALLENGE_PAGE: string =
    '<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title>' +
    '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="robots" content="noindex,nofollow">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box;margin:0;padding:0}' +
    "html{line-height:1.15;-webkit-text-size-adjust:100%;color:#313131}</style></head><body><div class=\"main-wrapper\" " +
    'role="main"><div class="main-content"><noscript>Enable JavaScript and cookies to continue</noscript></div></div>' +
    "</body></html>";
  const CHALLENGE_HEADERS: Record<string, string> = {
    "content-type": "text/html; charset=UTF-8",
    "cf-mitigated": "challenge",
    "cf-ray": "a724b22069bc3840-LHR",
  };

  it("puts cf-mitigated, cf-ray, content-type and the body's first 300 characters on a 403 challenge", async () => {
    expect(CHALLENGE_PAGE.length).toBeGreaterThan(300);
    const fake: FakeFetch = fetchThat(async () =>
      new Response(CHALLENGE_PAGE, { status: 403, headers: CHALLENGE_HEADERS }),
    );

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2027-01-06");
    expect(error).toMatchObject({
      status: 403,
      cfMitigated: "challenge",
      cfRay: "a724b22069bc3840-LHR",
      contentType: "text/html; charset=UTF-8",
      bodyStart: CHALLENGE_PAGE.slice(0, 300),
    });
    expect(error.message).toContain(
      "HTTP 403 (cf-mitigated: challenge, cf-ray: a724b22069bc3840-LHR, text/html; charset=UTF-8)",
    );
  });

  it("reads a bounded part of the body and cancels the rest", async () => {
    let pulls: number = 0;
    let cancelled: boolean = false;
    // An endless body: a client that read it all would never finish.
    const endless: ReadableStream<Uint8Array> = new ReadableStream<Uint8Array>({
      pull(controller: ReadableStreamDefaultController<Uint8Array>): void {
        pulls += 1;
        controller.enqueue(new TextEncoder().encode("x".repeat(1024)));
      },
      cancel(): void {
        cancelled = true;
      },
    });
    const fake: FakeFetch = fetchThat(async () => new Response(endless, { status: 403, headers: CHALLENGE_HEADERS }));

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expect((error as ClubSparkApiError).bodyStart).toBe("x".repeat(300));
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(10);
  });

  it("leaves the Cloudflare fields out when the reply has none, and keeps the message to the status", async () => {
    const fake: FakeFetch = fetchThat(async () => new Response(null, { status: 502 }));

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expect((error as ClubSparkApiError).status).toBe(502);
    expect((error as ClubSparkApiError).cfMitigated).toBeUndefined();
    expect((error as ClubSparkApiError).cfRay).toBeUndefined();
    expect((error as ClubSparkApiError).contentType).toBeUndefined();
    expect((error as ClubSparkApiError).bodyStart).toBeUndefined();
    expect(error.message).toMatch(/HTTP 502$/);
  });
});

describe("R6.5 ClubSparkApiClient throws ClubSparkApiError for a body that isn't JSON or no response", () => {
  it("names the venue and range for an HTML challenge page with status 200", async () => {
    const fake: FakeFetch = fetchThat(async () =>
      new Response("<!DOCTYPE html><html><title>Just a moment...</title></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2027-01-06");
  });

  it("puts the content-type and the body's first 300 characters on the error for a 200 that isn't JSON", async () => {
    const page: string = `<!DOCTYPE html><html><title>Just a moment...</title><body>${"<p>wait</p>".repeat(40)}</body></html>`;
    const fake: FakeFetch = fetchThat(async () =>
      new Response(page, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } }),
    );

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expect(error).toBeInstanceOf(ClubSparkApiError);
    expect(error.message).toContain("body is not JSON");
    expect(error).toMatchObject({ contentType: "text/html; charset=UTF-8", bodyStart: page.slice(0, 300) });
    expect((error as ClubSparkApiError).status).toBeUndefined();
  });

  it("names the venue and range for a network error", async () => {
    const fake: FakeFetch = fetchThat(() => Promise.reject(new TypeError("fetch failed")));

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2027-01-06");
  });
});

describe("R6.6 ClubSparkApiError's name and message", () => {
  it("is an Error named ClubSparkApiError whose message names the venue identifier and the range", async () => {
    const fake: FakeFetch = servingFixture({ Message: "An error has occurred." }, 503);

    const error: Error = await rejectionOf(clientFor(fake).fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END));

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ClubSparkApiError");
    expectNamesVenueAndRange(error, "brockwellpark", "2026-12-30", "2027-01-06");
  });
});

describe("R7.2 / R7.3 ClubSparkApiClient coalesces requests for one venue and range", () => {
  it("R7.2 makes one fetch for 8 parallel calls, and gives all 8 the same result", async () => {
    // The reply is held until every call has started, so the 8 calls overlap one in-flight request.
    let release: () => void = (): void => undefined;
    const gate: Promise<void> = new Promise<void>((resolve: () => void) => {
      release = resolve;
    });
    const body: unknown = brockwellFor(RECORDED_DATE, WEEK_END);
    const fake: FakeFetch = fetchThat(async () => {
      await gate;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const client: ClubSparkApiClient = clientFor(fake);

    const calls: Promise<ClubSparkSessionsResponse>[] = Array.from({ length: 8 }, () =>
      client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END),
    );
    release();
    const results: ClubSparkSessionsResponse[] = await Promise.all(calls);

    expect(fake.requests).toHaveLength(1);
    for (const result of results) expect(result).toEqual(results[0]);
  });

  it("R7.2 reuses a success for 59 s, and fetches again 61 s after it", async () => {
    const clock: MovableClock = new MovableClock(T0);
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, WEEK_END));
    const client: ClubSparkApiClient = clientFor(fake, clock);

    await client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END);
    clock.advance(59_000);
    await client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END);
    expect(fake.requests).toHaveLength(1);

    clock.advance(2_000);
    await client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END);
    expect(fake.requests).toHaveLength(2);
  });

  it("R7.2 makes a separate request for another range or another venue", async () => {
    const fake: FakeFetch = servingFixture(brockwellFor(RECORDED_DATE, WEEK_END));
    const client: ClubSparkApiClient = clientFor(fake);
    const other: ClubSparkVenue = { ...BROCKWELL_VENUE, venueIdentifier: "ClaphamCommon" };

    await client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END);
    await client.fetchSessions(other, RECORDED_DATE, WEEK_END);
    // Same venue, a range the body doesn't match: a new request, which then fails the R6.3 check.
    await expect(client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, RECORDED_DATE)).rejects.toBeInstanceOf(
      ClubSparkApiError,
    );

    expect(fake.requests).toHaveLength(3);
  });

  it("R7.3 forgets a failed request, so the next call fetches again", async () => {
    let calls: number = 0;
    const body: string = JSON.stringify(brockwellFor(RECORDED_DATE, WEEK_END));
    const fake: FakeFetch = fetchThat(async () => {
      calls += 1;
      return calls === 1
        ? new Response('{"Message":"An error has occurred."}', { status: 500 })
        : new Response(body, { status: 200 });
    });
    const client: ClubSparkApiClient = clientFor(fake);

    await expect(client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END)).rejects.toBeInstanceOf(
      ClubSparkApiError,
    );
    await expect(client.fetchSessions(BROCKWELL_VENUE, RECORDED_DATE, WEEK_END)).resolves.toBeDefined();

    expect(fake.requests).toHaveLength(2);
  });
});

// Feature: 12-clubspark-provider, Property 5: Coalescing makes one request per check
// **Validates: Requirements 7.2, 7.3**
describe("Property 5: Coalescing makes one request per check (R7.2, R7.3)", () => {
  const venueIdentifier: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,23}$/);
  const BASE: LondonDate = LondonDate.parse("2026-01-01");

  it("calls fetch once for any parallel calls and later calls within 60 s, and once more after a rejection", async () => {
    await fc.assert(
      fc.asyncProperty(
        venueIdentifier,
        fc.integer({ min: 0, max: 730 }),
        fc.integer({ min: 0, max: 14 }),
        fc.integer({ min: 1, max: 16 }),
        fc.array(fc.integer({ min: 0, max: 59_999 }), { maxLength: 5 }),
        fc.boolean(),
        async (
          identifier: string,
          startOffset: number,
          span: number,
          parallel: number,
          laterOffsets: number[],
          failFirst: boolean,
        ) => {
          const venue: ClubSparkVenue = { ...BROCKWELL_VENUE, venueIdentifier: identifier };
          const from: LondonDate = BASE.plusDays(startOffset);
          const to: LondonDate = from.plusDays(span);
          const body: string = JSON.stringify(brockwellFor(from, to));
          let fetches: number = 0;
          const fake: FakeFetch = fetchThat(async () => {
            fetches += 1;
            return failFirst && fetches === 1
              ? new Response('{"Message":"An error has occurred."}', { status: 500 })
              : new Response(body, { status: 200 });
          });
          const clock: MovableClock = new MovableClock(T0);
          const client: ClubSparkApiClient = clientFor(fake, clock);
          const check = (): Promise<ClubSparkSessionsResponse>[] =>
            Array.from({ length: parallel }, () => client.fetchSessions(venue, from, to));

          if (failFirst) {
            const failed: PromiseSettledResult<ClubSparkSessionsResponse>[] = await Promise.allSettled(check());
            // Every caller sharing the failed request sees its rejection; none is served a stale success.
            for (const outcome of failed) {
              expect(outcome.status).toBe("rejected");
              if (outcome.status === "rejected") expect(outcome.reason).toBeInstanceOf(ClubSparkApiError);
            }
            expect(fake.requests).toHaveLength(1);
          }

          await Promise.all(check());
          const succeededAt: number = clock.now().getTime();
          for (const offset of [...laterOffsets].sort((a: number, b: number) => a - b)) {
            clock.advance(succeededAt + offset - clock.now().getTime());
            await client.fetchSessions(venue, from, to);
          }

          // Oracle: one request for the check, plus one for the rejected attempt when there was one.
          expect(fake.requests).toHaveLength(failFirst ? 2 : 1);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("R5 / R6 / R13.8 the recorded fixtures", () => {
  /** The range a recording covers: its first and last day, as the client was asked for when it was recorded. */
  function recordedRange(body: { Resources: { Days: { Date: string }[] }[] }): [LondonDate, LondonDate] {
    const dates: string[] = body.Resources.flatMap((r: { Days: { Date: string }[] }) =>
      r.Days.map((d: { Date: string }) => d.Date.slice(0, 10)),
    ).sort();
    return [LondonDate.parse(dates[0] ?? ""), LondonDate.parse(dates[dates.length - 1] ?? "")];
  }

  const parsable: readonly string[] = sessionsFixtureNames().filter(
    (name: string) => name !== "sessions-unknown-venue-500",
  );

  it("finds the five recorded sessions bodies besides the 500", () => {
    expect(parsable).toHaveLength(5);
  });

  it.each(parsable)("%s parses, keeping every resource and day", async (name: string) => {
    const body = loadSessionsFixtureFile(name) as { Resources: { Days: { Date: string }[] }[] };
    const [from, to] = recordedRange(body);
    const fake: FakeFetch = servingFixture(body);

    const response: ClubSparkSessionsResponse = await clientFor(fake).fetchSessions(BROCKWELL_VENUE, from, to);

    expect(response.Resources).toHaveLength(body.Resources.length);
    expect(response.Resources.map((r) => r.Days.length)).toEqual(body.Resources.map((r) => r.Days.length));
  });

  it.each(sessionsFixtureNames())("%s holds no Category 2000 session, the kind that carries a person's name", (name: string) => {
    const body = loadSessionsFixtureFile(name) as {
      Resources?: { Days: { Sessions: { Category: number }[] }[] }[];
    };

    const categories: number[] = (body.Resources ?? []).flatMap((r) =>
      r.Days.flatMap((d) => d.Sessions.map((s) => s.Category)),
    );

    expect(categories).not.toContain(2000);
  });
});
