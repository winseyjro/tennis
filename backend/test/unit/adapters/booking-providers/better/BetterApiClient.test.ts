import { BetterApiClient, BetterApiError } from "../../../../../src/adapters/booking-providers/better/BetterApiClient";
import type { BetterTimesResponse } from "../../../../../src/adapters/booking-providers/better/betterApi";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import {
  HIGHBURY_VENUE,
  fakeFetch,
  fetchThat,
  forbidLiveFetch,
  loadBetterFixture,
  type FakeFetch,
} from "./betterFixtures";

type BetterSlot = BetterTimesResponse["data"][number];

const RECORDED_DATE: LondonDate = LondonDate.parse("2026-11-12");
const TIMES_URL: string =
  "https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/highbury-tennis/v2/times";

const liveFetch = forbidLiveFetch();

function clientFor(fake: FakeFetch, options: { timeoutMs?: number } = {}): BetterApiClient {
  return new BetterApiClient({ fetchImpl: fake.fetchImpl, ...options });
}

/** Resolves to the error fetchTimes rejects with, so a test can check its type and message together. */
async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof Error) return error;
    throw new Error(`Rejected with a non-Error: ${String(error)}`, { cause: error });
  }
  throw new Error("Expected fetchTimes to reject, but it resolved");
}

describe("R5.1 BetterApiClient sends the legacy request", () => {
  it("sends one GET to the v2 times URL for the venue, with only the date in the query", async () => {
    const fake: FakeFetch = fakeFetch({ json: { data: [] } });

    await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    expect(fake.requests).toHaveLength(1);
    const url: URL = new URL(fake.requests[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(TIMES_URL);
    expect([...url.searchParams.entries()]).toEqual([["date", "2026-11-12"]]);
    expect(fake.requests[0]?.init.method ?? "GET").toBe("GET");
  });

  it("sends the four header values of legacy/lambda/src/betterClient.ts", async () => {
    const fake: FakeFetch = fakeFetch({ json: { data: [] } });

    await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    // Headers normalises a plain object, an array of pairs or a Headers instance, so 7.2 may pass any of them.
    const headers: Headers = new Headers(fake.requests[0]?.init.headers);
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("origin")).toBe("https://bookings.better.org.uk");
    expect(headers.get("referer")).toBe("https://bookings.better.org.uk/");
    expect(headers.get("user-agent")).toBe("Mozilla/5.0 (compatible; TennisCourtNotifier/1.0)");
  });

  it("passes an AbortSignal, so a slow response can be cut off (D11)", async () => {
    const fake: FakeFetch = fakeFetch({ json: { data: [] } });

    await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    expect(fake.requests[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("uses the slugs of the venue it is given", async () => {
    const fake: FakeFetch = fakeFetch({ json: { data: [] } });

    await clientFor(fake).fetchTimes(
      { system: "better", venueSlug: "some-centre", activitySlug: "some-tennis" },
      LondonDate.parse("2027-01-02"),
    );

    const url: URL = new URL(fake.requests[0]?.url ?? "");
    expect(url.pathname).toBe("/api/activities/venue/some-centre/activity/some-tennis/v2/times");
    expect(url.searchParams.get("date")).toBe("2027-01-02");
  });

  it("puts the path under a given baseUrl", async () => {
    const fake: FakeFetch = fakeFetch({ json: { data: [] } });

    await new BetterApiClient({ fetchImpl: fake.fetchImpl, baseUrl: "https://better.test/api" }).fetchTimes(
      HIGHBURY_VENUE,
      RECORDED_DATE,
    );

    expect(fake.requests[0]?.url).toBe(
      "https://better.test/api/activities/venue/islington-tennis-centre/activity/highbury-tennis/v2/times?date=2026-11-12",
    );
  });

  it("uses globalThis.fetch when no fetchImpl is given (here the guard's spy serves the reply)", async () => {
    liveFetch.allowCalls(1);
    liveFetch.spy().mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }));

    await expect(new BetterApiClient().fetchTimes(HIGHBURY_VENUE, RECORDED_DATE)).resolves.toEqual([]);

    expect(liveFetch.spy()).toHaveBeenCalledTimes(1);
    expect(String(liveFetch.spy().mock.calls[0]?.[0])).toBe(`${TIMES_URL}?date=2026-11-12`);
  });
});

describe("R5.2 / R5.3 BetterApiClient returns the parsed entries", () => {
  it("returns all 8 recorded entries, BOOK and FULL, in response order", async () => {
    const fake: FakeFetch = fakeFetch({ json: loadBetterFixture("times-highbury-tennis-2026-11-12") });

    const entries: readonly BetterSlot[] = await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    expect(entries.map((entry: BetterSlot) => entry.starts_at.format_24_hour)).toEqual([
      "13:00",
      "14:00",
      "15:00",
      "16:00",
      "17:00",
      "18:00",
      "19:00",
      "20:00",
    ]);
    expect(entries.map((entry: BetterSlot) => entry.action_to_show.status)).toEqual([
      "BOOK",
      "BOOK",
      "BOOK",
      "FULL",
      "FULL",
      "BOOK",
      "BOOK",
      "BOOK",
    ]);
  });

  it("keeps only the five fields the adapter reads and strips the rest", async () => {
    const fake: FakeFetch = fakeFetch({ json: loadBetterFixture("times-highbury-tennis-2026-11-12") });

    const entries: readonly BetterSlot[] = await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    // The recorded entry also has ends_at, composite_key, first_bookable_at, restrictions and more (design Data
    // Models: "Other fields are stripped"), so a change to those can't fail a court check.
    expect(entries[0]).toStrictEqual({
      starts_at: { format_24_hour: "13:00" },
      action_to_show: { status: "BOOK" },
      spaces: 4,
      price: { formatted_amount: "£12.85" },
      date: "2026-11-12",
    });
  });

  it("returns an empty list for a 200 with an empty data list (Q3)", async () => {
    const fake: FakeFetch = fakeFetch({ json: loadBetterFixture("times-empty") });

    await expect(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE)).resolves.toEqual([]);
  });

  it("does not check prices, so an odd price on a FULL entry passes the client", async () => {
    const fake: FakeFetch = fakeFetch({ json: loadBetterFixture("times-odd-price-full") });

    const entries: readonly BetterSlot[] = await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    expect(entries.map((entry: BetterSlot) => entry.price.formatted_amount)).toEqual(["£12.85", "Members only"]);
  });
});

describe("R5.4 BetterApiClient throws BetterApiError for transport failures", () => {
  it.each([400, 404, 429, 500, 503])("names the date and the status for HTTP %i", async (status: number) => {
    const fake: FakeFetch = fakeFetch({ status, text: '{"message":"nope"}' });

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
    expect(error.message).toContain(String(status));
  });

  it("is an Error named BetterApiError, so the worker's failure log shows its name (R8.3)", async () => {
    const fake: FakeFetch = fakeFetch({ status: 503, text: "" });

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("BetterApiError");
  });

  it("names the date for a network error", async () => {
    const fake: FakeFetch = fetchThat(() => Promise.reject(new TypeError("fetch failed")));

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
  });

  it("names the date when no response arrives within timeoutMs", async () => {
    // Behaves like Node's fetch: never answers, and rejects with the signal's reason once it aborts. Without a
    // signal it fails at once, so a client that forgot the timeout fails this test instead of hanging it.
    const fake: FakeFetch = fetchThat(
      (init: RequestInit) =>
        new Promise<Response>((_resolve: (response: Response) => void, reject: (reason: unknown) => void) => {
          const signal: AbortSignal | null | undefined = init.signal;
          if (signal === null || signal === undefined) {
            reject(new Error("fetchTimes passed no AbortSignal"));
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );

    const client: BetterApiClient = clientFor(fake, { timeoutMs: 20 });
    const error: Error = await rejectionOf(client.fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
    expect(error.message).toMatch(/time(d)? ?out/i);
  });
});

describe("R5.8 / D32 BetterApiClient treats Better's 422 date error as an unreleased date", () => {
  it("returns [] for the recorded 422 body, after one request", async () => {
    const fake: FakeFetch = fakeFetch({ status: 422, json: loadBetterFixture("times-not-viewable-422") });

    await expect(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE)).resolves.toEqual([]);
    expect(fake.requests).toHaveLength(1);
  });

  it("returns [] for any 422 whose errors.date is a non-empty list, whatever else the body holds", async () => {
    const fake: FakeFetch = fakeFetch({ status: 422, json: { errors: { date: ["not yet"] } } });

    await expect(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE)).resolves.toEqual([]);
  });

  it.each<[string, string]>([
    ["no errors object", '{"message":"The given data was invalid."}'],
    ["errors without date", '{"errors":{"venue":["unknown venue"]}}'],
    ["an empty errors.date list", '{"errors":{"date":[]}}'],
    ["errors.date that isn't a list", '{"errors":{"date":"too far ahead"}}'],
    ["errors.date holding a non-string", '{"errors":{"date":[42]}}'],
    ["a body that isn't JSON", "<html>Unprocessable</html>"],
    ["an empty body", ""],
  ])("throws BetterApiError naming the date and 422 for a 422 with %s", async (_case: string, text: string) => {
    const fake: FakeFetch = fakeFetch({ status: 422, text });

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
    expect(error.message).toContain("422");
    expect((error as BetterApiError).status).toBe(422);
  });

  it.each([400, 404, 409, 429, 500])(
    "still throws for HTTP %i, even with the recorded date-error body",
    async (status: number) => {
      const fake: FakeFetch = fakeFetch({ status, json: loadBetterFixture("times-not-viewable-422") });

      const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

      expect(error).toBeInstanceOf(BetterApiError);
      expect(error.message).toContain("2026-11-12");
      expect(error.message).toContain(String(status));
    },
  );
});

describe("R5.5 BetterApiClient throws BetterApiError for a body it can't trust", () => {
  it("names the date for a body that isn't JSON", async () => {
    const fake: FakeFetch = fakeFetch({ text: "<html>maintenance</html>" });

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
  });

  it("names the date and the field when an entry fails the schema (spaces as a string)", async () => {
    const fake: FakeFetch = fakeFetch({ json: loadBetterFixture("times-malformed") });

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
    expect(error.message).toContain("spaces");
  });

  it.each<[string, unknown, string]>([
    ["no data list", {}, "data"],
    ["data that isn't a list", { data: { slots: [] } }, "data"],
    ["a missing start time", { data: [{ ...validEntry(), starts_at: {} }] }, "format_24_hour"],
    [
      "a start time that isn't HH:mm",
      { data: [{ ...validEntry(), starts_at: { format_24_hour: "1pm" } }] },
      "format_24_hour",
    ],
    ["negative spaces", { data: [{ ...validEntry(), spaces: -1 }] }, "spaces"],
    ["fractional spaces", { data: [{ ...validEntry(), spaces: 1.5 }] }, "spaces"],
    ["a missing price", { data: [{ ...validEntry(), price: undefined }] }, "price"],
    ["a non-string price", { data: [{ ...validEntry(), price: { formatted_amount: 12.85 } }] }, "formatted_amount"],
    ["a date that isn't YYYY-MM-DD", { data: [{ ...validEntry(), date: "12/11/2026" }] }, "date"],
  ])("names the date and the field for %s", async (_case: string, body: unknown, field: string) => {
    const fake: FakeFetch = fakeFetch({ json: body });

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
    expect(error.message).toContain(field);
  });

  it("names the requested date, the field and the entry's date when an entry is for another date", async () => {
    const fake: FakeFetch = fakeFetch({ json: loadBetterFixture("times-date-mismatch") });

    const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

    expect(error).toBeInstanceOf(BetterApiError);
    expect(error.message).toContain("2026-11-12");
    expect(error.message).toContain("date");
    expect(error.message).toContain("2026-11-13");
  });
});

describe("S06 R1 BetterApiClient accepts entries that can't be booked yet", () => {
  it("R1.1 returns an entry whose status is null with its status unchanged", async () => {
    const fake: FakeFetch = fakeFetch({ json: { data: [{ ...validEntry(), action_to_show: { status: null } }] } });

    const entries: readonly BetterSlot[] = await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    expect(entries).toStrictEqual([{ ...validEntry(), action_to_show: { status: null } }]);
  });

  it("R1.2 returns an entry with no status key with status null", async () => {
    const fake: FakeFetch = fakeFetch({ json: { data: [{ ...validEntry(), action_to_show: {} }] } });

    const entries: readonly BetterSlot[] = await clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE);

    expect(entries).toStrictEqual([{ ...validEntry(), action_to_show: { status: null } }]);
  });

  // "action_to_show" or "status" in the message is the field; both sit in the issue path data.0.action_to_show….
  it.each<[string, Record<string, unknown>, string]>([
    ["action_to_show missing", { ...validEntry(), action_to_show: undefined }, "action_to_show"],
    ["action_to_show null", { ...validEntry(), action_to_show: null }, "action_to_show"],
    ["action_to_show a string", { ...validEntry(), action_to_show: "BOOK" }, "action_to_show"],
    ["status 42", { ...validEntry(), action_to_show: { status: 42 } }, "status"],
    ["status true", { ...validEntry(), action_to_show: { status: true } }, "status"],
    ["status {}", { ...validEntry(), action_to_show: { status: {} } }, "status"],
    ["status []", { ...validEntry(), action_to_show: { status: [] } }, "status"],
  ])(
    "R1.4 throws BetterApiError naming the date and the field for %s",
    async (_case: string, item: Record<string, unknown>, field: string) => {
      const fake: FakeFetch = fakeFetch({ json: { data: [item] } });

      const error: Error = await rejectionOf(clientFor(fake).fetchTimes(HIGHBURY_VENUE, RECORDED_DATE));

      expect(error).toBeInstanceOf(BetterApiError);
      expect(error.message).toContain("2026-11-12");
      expect(error.message).toContain(field);
    },
  );
});

/** One entry that passes the schema, for cases that break exactly one field. */
function validEntry(): Record<string, unknown> {
  return {
    starts_at: { format_24_hour: "13:00" },
    action_to_show: { status: "BOOK" },
    spaces: 4,
    price: { formatted_amount: "£12.85" },
    date: "2026-11-12",
  };
}
