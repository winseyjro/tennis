// Better test support: loads the response bodies in backend/test/fixtures/better/, serves them through an injected
// fetch (D11), and guards against any live call (R15.1). No test in this folder reaches better-admin.org.uk.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Fetch } from "../../../../../src/adapters/booking-providers/better/BetterApiClient";
import type { BetterVenue, Court } from "../../../../../src/domain/courts/Court";
import { CourtId } from "../../../../../src/domain/courts/CourtId";

/**
 * `times-highbury-tennis-2026-11-12` is the recorded body from the HAR (D19), and `times-not-viewable-422` is the
 * body of the live 422 for an unreleased date, recorded in task 13.1 (D32). The others are hand-written edge cases
 * holding only the five fields the adapter reads, so they also show that nothing else is required.
 */
export type BetterFixture =
  | "times-highbury-tennis-2026-11-12"
  | "times-not-viewable-422"
  | "times-empty"
  | "times-malformed"
  | "times-date-mismatch"
  | "times-odd-price-full"
  | "times-odd-price-book";

const BETTER_DIR: string = join(__dirname, "../../../../fixtures/better");

/** The fixture's parsed JSON. `unknown`, because the adapter must not trust its shape. Read with fs because
 *  resolveJsonModule is off. */
export function loadBetterFixture(name: BetterFixture): unknown {
  return JSON.parse(readFileSync(join(BETTER_DIR, `${name}.json`), "utf8")) as unknown;
}

/** The venue and court behind the recorded fixture. Built here, not taken from COURTS, so these tests keep their
 *  meaning when S05 changes the catalogue. */
export const HIGHBURY_VENUE: BetterVenue = {
  system: "better",
  venueSlug: "islington-tennis-centre",
  activitySlug: "highbury-tennis",
};

export const HIGHBURY: Court = {
  id: CourtId.of("highbury-tennis"),
  displayName: "Highbury Fields Tennis",
  venue: HIGHBURY_VENUE,
  daysAhead: 6,
  location: { lat: 51.5, lng: -0.1 },
  area: "Islington",
  courtCount: 1,
};

export interface RecordedRequest {
  readonly url: string;
  readonly init: RequestInit;
}

export interface FakeFetch {
  readonly fetchImpl: Fetch;
  readonly requests: RecordedRequest[];
}

/** A JSON body (serialised here) or a raw text body, for responses that aren't JSON. */
export type FetchReply =
  | { readonly status?: number; readonly json: unknown }
  | { readonly status?: number; readonly text: string };

/** A fetch that records every request and answers each one with `reply` (status 200 unless given). */
export function fakeFetch(reply: FetchReply): FakeFetch {
  const requests: RecordedRequest[] = [];
  const fetchImpl: Fetch = async (input: string, init: RequestInit): Promise<Response> => {
    requests.push({ url: String(input), init });
    const body: string = "json" in reply ? JSON.stringify(reply.json) : reply.text;
    return new Response(body, { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { fetchImpl, requests };
}

/** A fetch that records the request and then behaves as `behaviour` says, for network errors and timeouts. */
export function fetchThat(behaviour: (init: RequestInit) => Promise<Response>): FakeFetch {
  const requests: RecordedRequest[] = [];
  const fetchImpl: Fetch = (input: string, init: RequestInit): Promise<Response> => {
    requests.push({ url: String(input), init });
    return behaviour(init);
  };
  return { fetchImpl, requests };
}

export interface LiveFetchGuard {
  /** The spy on globalThis.fetch; it rejects unless a test gives it a reply. */
  readonly spy: () => jest.SpiedFunction<typeof fetch>;
  /** Lets the current test make exactly `n` calls to globalThis.fetch (only the default-fetch test needs this). */
  readonly allowCalls: (n: number) => void;
}

/**
 * Replaces globalThis.fetch for every test in the calling file and fails the test if it was called, so a client
 * that ignored the injected fetch could never reach the live API (R15.1). Registers its own beforeEach/afterEach.
 */
export function forbidLiveFetch(): LiveFetchGuard {
  let spy: jest.SpiedFunction<typeof fetch> | undefined;
  let allowed: number = 0;
  beforeEach(() => {
    allowed = 0;
    spy = jest
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("globalThis.fetch called from a unit test; inject fetchImpl instead (R15.1)"));
  });
  afterEach(() => {
    const calls: number = spy?.mock.calls.length ?? 0;
    spy?.mockRestore();
    expect(calls).toBe(allowed);
  });
  return {
    spy: (): jest.SpiedFunction<typeof fetch> => {
      if (spy === undefined) throw new Error("forbidLiveFetch: spy is only available inside a test");
      return spy;
    },
    allowCalls: (n: number): void => {
      allowed = n;
    },
  };
}
