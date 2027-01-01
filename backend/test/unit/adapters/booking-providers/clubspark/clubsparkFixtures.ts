// ClubSpark test support: loads the recorded responses in backend/test/fixtures/clubspark/ (investigation §7) and
// serves them through an injected fetch (R13.1). The fixtures aren't edited: spanRange builds range responses from
// them in memory. Live calls are guarded twice: forbidLiveFetch from ../better/betterFixtures fails a test that
// reaches globalThis.fetch, and forbidLiveHttps below fails one that reaches https.request, which the client's
// default transport uses (S12 D15).
import { readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import type { ClubSparkVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { Fetch } from "../../../../../src/adapters/booking-providers/better/BetterApiClient";
import type { RequestFunction } from "../../../../../src/adapters/booking-providers/clubspark/httpsFetch";
import { fakeFetch, type FakeFetch, type RecordedRequest } from "../better/betterFixtures";

/** The recorded `GetVenueSessions` bodies. Battersea's are used for parser and algorithm tests, though Battersea
 *  isn't in the catalogue (D10). */
export type ClubSparkSessionsFixture =
  | "sessions-battersea-2026-12-29-to-2027-01-04"
  | "sessions-battersea-2026-12-30"
  | "sessions-battersea-2027-01-12-out-of-window"
  | "sessions-brockwellpark-2026-12-30"
  | "sessions-unknown-venue-500"
  | "sessions-wimbledonpark-2026-12-30";

export type ClubSparkSettingsFixture = "settings-battersea" | "settings-brockwellpark" | "settings-wimbledonpark";

export const CLUBSPARK_DIR: string = join(__dirname, "../../../../fixtures/clubspark");

/** The fixture's parsed JSON. `unknown`, because the adapter must not trust its shape. */
export function loadClubSparkFixture(name: ClubSparkSessionsFixture | ClubSparkSettingsFixture): unknown {
  return JSON.parse(readFileSync(join(CLUBSPARK_DIR, `${name}.json`), "utf8")) as unknown;
}

/** Every `sessions-*.json` file name in the fixtures folder, without `.json`, so a new recording is covered too. */
export function sessionsFixtureNames(): readonly string[] {
  return readdirSync(CLUBSPARK_DIR)
    .filter((file: string) => /^sessions-.*\.json$/.test(file))
    .map((file: string) => file.replace(/\.json$/, ""))
    .sort();
}

/** The parsed JSON of a fixture found by sessionsFixtureNames. */
export function loadSessionsFixtureFile(name: string): unknown {
  return JSON.parse(readFileSync(join(CLUBSPARK_DIR, `${name}.json`), "utf8")) as unknown;
}

/** Brockwell Park, as its withheld COURTS entry has it; its recording is `sessions-brockwellpark-2026-12-30`. */
export const BROCKWELL: Court = {
  id: CourtId.of("brockwell-park-tennis"),
  displayName: "Brockwell Park Tennis",
  venue: {
    system: "clubspark",
    venueIdentifier: "brockwellpark",
    advancedBookingDays: 7,
    releaseMinute: 1200,
    bookingPageUrl:
      "https://www.lta.org.uk/play/book-a-tennis-court/courts/brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/",
  },
  daysAhead: 7,
  location: { lat: 51.5, lng: -0.1 },
  area: "Islington",
  courtCount: 1,
};

export const BROCKWELL_VENUE: ClubSparkVenue = ((): ClubSparkVenue => {
  if (BROCKWELL.venue.system !== "clubspark") throw new Error("clubsparkFixtures: Brockwell isn't a ClubSpark court");
  return BROCKWELL.venue;
})();

/** A fetch that records every request and answers each with `body` as JSON, with `status` (200 unless given). */
export function servingFixture(body: unknown, status: number = 200): FakeFetch {
  return fakeFetch({ status, json: body });
}

// The parts of the wire shape spanRange touches. Everything else is carried over untouched.
interface WireDay {
  readonly Date: string;
  readonly Sessions: readonly unknown[];
}
interface WireResource {
  readonly Days: readonly WireDay[];
  readonly [field: string]: unknown;
}
interface WireResponse {
  readonly EarliestStartTime?: number;
  readonly LatestEndTime?: number;
  readonly Resources: readonly WireResource[];
  readonly [field: string]: unknown;
}

/** ClubSpark's day key: the London date at midnight, with no zone (`2026-12-30T00:00:00`). */
export function wireDate(date: LondonDate): string {
  return `${date.toString()}T00:00:00`;
}

/** The dates `from` to `to` inclusive. `to` must not be before `from`. */
export function datesBetween(from: LondonDate, to: LondonDate): readonly LondonDate[] {
  const dates: LondonDate[] = [];
  for (let date: LondonDate = from; dates.length <= 400; date = date.plusDays(1)) {
    dates.push(date);
    if (date.equals(to)) return dates;
  }
  throw new Error(`datesBetween: ${to.toString()} is before ${from.toString()} or over 400 days later`);
}

/**
 * A response for the whole range `from` to `to`, built in memory from a recorded body. Each resource keeps its
 * recorded days that fall inside the range, on their own dates; every other date gets one `Category` 8000 "Closed"
 * session spanning the venue's opening hours, shaped like the recorded closures (I7). Recorded days outside the
 * range are dropped. So the provider's range requests can be served from single-day fixtures without editing them.
 */
export function spanRange(body: unknown, from: LondonDate, to: LondonDate): unknown {
  const recorded: WireResponse = structuredClone(body) as WireResponse;
  const start: number = recorded.EarliestStartTime ?? 420;
  const end: number = recorded.LatestEndTime ?? 1320;
  const dates: readonly string[] = datesBetween(from, to).map(wireDate);
  return {
    ...recorded,
    Resources: recorded.Resources.map((resource: WireResource) => ({
      ...resource,
      Days: dates.map(
        (date: string): WireDay =>
          resource.Days.find((day: WireDay) => day.Date === date) ?? { Date: date, Sessions: [closedSession(start, end)] },
      ),
    })),
  };
}

/**
 * A fetch that records every request and answers it with `spanRange(body, startDate, endDate)` for the range in the
 * request's query, so a provider test can serve one recorded or generated day whatever range the provider asks for.
 * The tests that care about the range (R7.1, R7.5) check `requestedRange` separately.
 */
export function servingRange(body: unknown): FakeFetch {
  const requests: RecordedRequest[] = [];
  const fetchImpl: Fetch = async (input: string, init: RequestInit): Promise<Response> => {
    requests.push({ url: String(input), init });
    const { from, to } = rangeOf(String(input));
    return new Response(JSON.stringify(spanRange(body, from, to)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetchImpl, requests };
}

/** The `startDate` and `endDate` of a `GetVenueSessions` URL. */
export function rangeOf(url: string): { readonly from: LondonDate; readonly to: LondonDate } {
  const query: URLSearchParams = new URL(url).searchParams;
  return {
    from: LondonDate.parse(query.get("startDate") ?? ""),
    to: LondonDate.parse(query.get("endDate") ?? ""),
  };
}

/** Every range the fake was asked for, as `[startDate, endDate]` strings, in request order. */
export function requestedRanges(fake: FakeFetch): readonly (readonly [string, string])[] {
  return fake.requests.map((request: RecordedRequest): readonly [string, string] => {
    const { from, to } = rangeOf(request.url);
    return [from.toString(), to.toString()];
  });
}

export interface LiveHttpsGuard {
  /** The spy on https.request; it throws unless a test gives it an implementation. */
  readonly spy: () => jest.SpiedFunction<typeof https.request>;
  /** Lets the current test make exactly `n` calls to https.request (only the default-transport tests need this). */
  readonly allowCalls: (n: number) => void;
}

/**
 * Replaces https.request for every test in the calling file and fails the test if it was called more often than
 * allowed, so a client built without a fetchImpl can never reach ClubSpark (R13.1, R13.7). The client's default
 * transport reads https.request at call time, so the spy sees every such request. A test that means to use the
 * default transport calls allowCalls and points the spy at a LocalServer's `request`. Registers its own
 * beforeEach/afterEach; call it once per file.
 */
export function forbidLiveHttps(): LiveHttpsGuard {
  let spy: jest.SpiedFunction<typeof https.request> | undefined;
  let allowed: number = 0;
  beforeEach(() => {
    allowed = 0;
    spy = jest.spyOn(https, "request").mockImplementation((): never => {
      throw new Error("https.request called from a unit test; inject fetchImpl or serve a LocalServer (S12 R13.1)");
    });
  });
  afterEach(() => {
    const calls: number = spy?.mock.calls.length ?? 0;
    spy?.mockRestore();
    expect(calls).toBe(allowed);
  });
  return {
    spy: (): jest.SpiedFunction<typeof https.request> => {
      if (spy === undefined) throw new Error("forbidLiveHttps: spy is only available inside a test");
      return spy;
    },
    allowCalls: (n: number): void => {
      allowed = n;
    },
  };
}

/** A request as the local server saw it: the path and query, and the headers as Node lowercased them. */
export interface ReceivedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: http.IncomingHttpHeaders;
}

export interface LocalServer {
  /**
   * Sends a request for any URL to this server instead, keeping its path and query, over plain HTTP. It has the
   * shape of https.request, so it can be injected into the transport or given to the forbidLiveHttps spy.
   */
  readonly request: RequestFunction;
  readonly received: ReceivedRequest[];
  /** Ends every open connection and stops the server, so no keep-alive socket outlives the test. */
  readonly close: () => Promise<void>;
}

/** A node:http server on 127.0.0.1 and a free port: no certificate and no network beyond the loopback. */
export async function startLocalServer(
  handler: (request: http.IncomingMessage, response: http.ServerResponse) => void,
): Promise<LocalServer> {
  const received: ReceivedRequest[] = [];
  const server: http.Server = http.createServer((request: http.IncomingMessage, response: http.ServerResponse) => {
    received.push({ method: request.method ?? "", path: request.url ?? "", headers: request.headers });
    handler(request, response);
  });
  await new Promise<void>((resolve: () => void) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const request: RequestFunction = (url, options, callback) => {
    const target: URL = new URL(url);
    return http.request({ ...options, host: "127.0.0.1", port, path: `${target.pathname}${target.search}` }, callback);
  };
  const close = (): Promise<void> =>
    new Promise<void>((resolve: () => void) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return { request, received, close };
}

/** A handler that answers every request with `status`, `headers` and `body`. */
export function replyWith(
  status: number,
  body: string,
  headers: http.OutgoingHttpHeaders = { "content-type": "application/json" },
): (request: http.IncomingMessage, response: http.ServerResponse) => void {
  return (_request: http.IncomingMessage, response: http.ServerResponse): void => {
    response.writeHead(status, headers);
    response.end(body);
  };
}

/** A handler that answers like servingRange: `spanRange(body, startDate, endDate)` for the range in the query. */
export function replyWithRange(body: unknown): (request: http.IncomingMessage, response: http.ServerResponse) => void {
  return (request: http.IncomingMessage, response: http.ServerResponse): void => {
    const { from, to } = rangeOf(`http://127.0.0.1${request.url ?? ""}`);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(spanRange(body, from, to)));
  };
}

function closedSession(start: number, end: number): Record<string, unknown> {
  return {
    ID: "00000000-0000-0000-0000-000000000000",
    Category: 8000,
    SubCategory: 0,
    Name: "Closed",
    Colour: "#d1d1d1",
    StartTime: start,
    EndTime: end,
    Interval: end - start,
    IsCompletedEarly: false,
    MaxSinglesSlots: 0,
    MaxDoublesSlots: 0,
    Capacity: 0,
    Recurrence: false,
    CostFrom: 0,
    CourtCost: 0,
    LightingCost: 0,
    MemberPrice: 0,
    GuestPrice: 0,
  };
}
