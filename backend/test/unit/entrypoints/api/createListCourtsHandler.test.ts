// The list-courts handler (S10 R2, design "Courts route"): a real ListCourts on the production catalogue and policy
// values, invoked with the HTTP API fixture event and a Lambda context, as Lambda would. Modelled on the S07 handler
// tests: the Router turns the route's Web Response into a payload-2.0 structured result, so every assertion reads
// statusCode, headers and the body string of that result.
import { CourtsResponse, ErrorResponse } from "@tennis/api-contracts";
import type { APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import { bookingUrlTemplate } from "../../../../src/adapters/booking-providers/bookingUrlTemplate";
import { type CourtList, ListCourts } from "../../../../src/application/use-cases/ListCourts";
import { MAX_COURTS, MAX_SUBSCRIPTION_ROWS } from "../../../../src/config/preferencePolicy";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { COURTS } from "../../../../src/domain/courts/courts";
import { type ApiHandler, createListCourtsHandler } from "../../../../src/entrypoints/api/createListCourtsHandler";
import { type LogEntry, RecordingLogSink } from "../../../fakes/RecordingLogSink";
import { lambdaContext } from "../handlerFixtures";
import { httpEvent, type HttpEventChanges, type HttpFixture } from "./httpEvents";

const ROUTE_KEY: string = "GET /courts";
const FUNCTION_NAME: string = "TennisDev-App-ListCourts";
const LIST: string = "list courts";
const CACHE_CONTROL: string = "private, max-age=3600";

type TemplateFor = (venue: Court["venue"]) => string;

/**
 * The production catalogue as the R2.2 body: catalogue order, display names, booking templates, limits 10 and 50.
 * S12 R17.1 adds each court's providerName and the five ClubSpark courts, whose templates are their LTA Play pages.
 */
const EXPECTED_BODY: CourtsResponse = {
  courts: [
    {
      id: "highbury-tennis",
      name: "Highbury Fields Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/{date}/by-time",
      lat: 51.5512,
      lng: -0.099,
      area: "Islington",
      courtCount: 11,
    },
    {
      id: "tennis-court-outdoor",
      name: "Islington Outdoor Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/islington-tennis-centre/tennis-court-outdoor/{date}/by-time",
      lat: 51.54568,
      lng: -0.12249,
      area: "Islington",
      courtCount: 2,
    },
    {
      id: "tufnell-park-tennis",
      name: "Tufnell Park Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/islington-tennis-centre/tufnell-park-tennis/{date}/by-time",
      lat: 51.55849,
      lng: -0.13291,
      area: "Islington",
      courtCount: 2,
    },
    {
      id: "islington-indoor-tennis",
      name: "Islington Indoor Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/islington-tennis-centre/tennis-court-indoor/{date}/by-time",
      lat: 51.54624,
      lng: -0.12111,
      area: "Islington",
      courtCount: 6,
    },
    {
      id: "lee-valley-indoor-tennis",
      name: "Lee Valley Indoor Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/lee-valley-hockey-and-tennis-centre/tennis-court-indoor/{date}/by-time",
      lat: 51.55325,
      lng: -0.01615,
      area: "Waltham Forest",
      courtCount: 4,
    },
    {
      id: "rosemary-gardens-tennis",
      name: "Rosemary Gardens Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/islington-tennis-centre/rosemary-gardens-tennis/{date}/by-time",
      lat: 51.53864,
      lng: -0.08846,
      area: "Islington",
      courtCount: 2,
    },
    {
      id: "gunnersbury-park-tennis",
      name: "Gunnersbury Park Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/gunnersbury-park-sports-hub/tennis-court-outdoor/{date}/by-time",
      lat: 51.49967,
      lng: -0.29296,
      area: "Hounslow",
      courtCount: 8,
    },
    {
      id: "lee-valley-outdoor-tennis",
      name: "Lee Valley Outdoor Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/lee-valley-hockey-and-tennis-centre/tennis-court-outdoor/{date}/by-time",
      lat: 51.55325,
      lng: -0.01615,
      area: "Waltham Forest",
      courtCount: 6,
    },
    {
      id: "whitton-tennis",
      name: "Whitton Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/whitton-sports-and-fitness-centre/tennis-court-outdoor/{date}/by-time",
      lat: 51.44674,
      lng: -0.35016,
      area: "Richmond upon Thames",
      courtCount: 3,
    },
    {
      id: "haggerston-tennis",
      name: "Haggerston Tennis",
      providerName: "Better",
      bookingUrlTemplate:
        "https://bookings.better.org.uk/location/hackney-parks/tennis-court-outdoor/{date}/by-time",
      lat: 51.53165,
      lng: -0.06857,
      area: "Hackney",
      courtCount: 3,
    },
    // The five ClubSpark courts are withheld from COURTS (Cloudflare challenges AWS IPs).
    // {
    //   id: "brockwell-park-tennis",
    //   name: "Brockwell Park Tennis",
    //   providerName: "ClubSpark",
    //   bookingUrlTemplate:
    //     "https://www.lta.org.uk/play/book-a-tennis-court/courts/brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/",
    // },
    // {
    //   id: "clapham-common-tennis",
    //   name: "Clapham Common Tennis",
    //   providerName: "ClubSpark",
    //   bookingUrlTemplate:
    //     "https://www.lta.org.uk/play/book-a-tennis-court/courts/clapham-common_2fb20762-62d1-4fc7-961c-f4404d4d1ae8/",
    // },
    // {
    //   id: "finsbury-park-tennis",
    //   name: "Finsbury Park Tennis",
    //   providerName: "ClubSpark",
    //   bookingUrlTemplate:
    //     "https://www.lta.org.uk/play/book-a-tennis-court/courts/finsbury-park_422ffc17-2283-483d-8ec3-65f7fda31a05/",
    // },
    // {
    //   id: "victoria-park-tennis",
    //   name: "Victoria Park Tennis",
    //   providerName: "ClubSpark",
    //   bookingUrlTemplate:
    //     "https://www.lta.org.uk/play/book-a-tennis-court/courts/victoria-park-tennis-courts_ad10232d-557e-49d8-a9fe-33cfa275be15/",
    // },
    // {
    //   id: "wimbledon-park-tennis",
    //   name: "Wimbledon Park Tennis",
    //   providerName: "ClubSpark",
    //   bookingUrlTemplate:
    //     "https://www.lta.org.uk/play/book-a-tennis-court/courts/wimbledon-park_b1a2dc34-d3b5-4b01-930e-bbd9c40b2464/",
    // },
  ],
  limits: { maxCourts: 10, maxSubscriptionRows: 50 },
};

/** A RecordingLogSink that also writes `addContext` into the journal, so the call order is visible. */
class JournalledLogSink extends RecordingLogSink {
  constructor(private readonly journal: string[]) {
    super();
  }

  override addContext(context: Context): void {
    this.journal.push("addContext");
    super.addContext(context);
  }
}

interface Harness {
  readonly handler: ApiHandler;
  readonly logger: RecordingLogSink;
  /** Every use-case call and the logger's addContext, in call order. */
  readonly journal: string[];
}

/**
 * The handler on a real ListCourts over the production catalogue and policy values. The use case is wrapped only to
 * write each call into the journal; the result is the real one.
 */
function harness(templateFor: TemplateFor = bookingUrlTemplate): Harness {
  const journal: string[] = [];
  const logger: RecordingLogSink = new JournalledLogSink(journal);
  const listCourts: ListCourts = new ListCourts({
    catalogue: new CourtCatalogue(COURTS),
    maxCourts: MAX_COURTS,
    maxSubscriptionRows: MAX_SUBSCRIPTION_ROWS,
  });
  const handler: ApiHandler = createListCourtsHandler({
    listCourts: {
      execute: (): CourtList => {
        journal.push(LIST);
        return listCourts.execute();
      },
    },
    bookingUrlTemplate: templateFor,
    logger,
  });
  return { handler, logger, journal };
}

function invoke(
  handler: ApiHandler,
  changes: HttpEventChanges = {},
  fixture: HttpFixture = "http-list-courts",
): Promise<APIGatewayProxyStructuredResultV2> {
  return handler(httpEvent(fixture, changes), lambdaContext(FUNCTION_NAME));
}

/** The parsed body, after checking the S07 rule every response follows: `content-type: application/json`. */
function jsonBody(result: APIGatewayProxyStructuredResultV2): unknown {
  expect(result.headers?.["content-type"]).toBe("application/json");
  expect(typeof result.body).toBe("string");
  return JSON.parse(result.body ?? "") as unknown;
}

/** The body of a 4xx or 5xx, after checking it is an Error_Response. */
function errorBody(result: APIGatewayProxyStructuredResultV2): unknown {
  const body: unknown = jsonBody(result);
  expect(ErrorResponse.safeParse(body).success).toBe(true);
  return body;
}

describe("R2.2 a caller with a valid ID token gets 200 and the Courts_Response", () => {
  it("answers 200 with every catalogue court in order and the limits 10 and 50", async () => {
    const { handler } = harness();

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler);

    expect(result.statusCode).toBe(200);
    const body: unknown = jsonBody(result);
    expect(body).toStrictEqual(EXPECTED_BODY);
    expect(CourtsResponse.safeParse(body).success).toBe(true);
  });

  it("calls the use case once", async () => {
    const { handler, journal } = harness();

    await invoke(handler);

    expect(journal.filter((entry: string) => entry === LIST)).toHaveLength(1);
  });

  // The template comes from the function the composition builder passes in, because entrypoints may not import
  // adapters (entrypoint-layout.test.ts).
  it("builds each court's bookingUrlTemplate with the function it was given", async () => {
    const templateFor: TemplateFor = (venue: Court["venue"]): string =>
      venue.system === "better"
        ? `https://example.test/${venue.activitySlug}/{date}`
        : `https://example.test/${venue.venueIdentifier}`;
    const { handler } = harness(templateFor);

    const body: unknown = jsonBody(await invoke(handler));

    expect((body as CourtsResponse).courts.map((c) => c.bookingUrlTemplate)).toEqual([
      "https://example.test/highbury-tennis/{date}",
      "https://example.test/tennis-court-outdoor/{date}",
      "https://example.test/tufnell-park-tennis/{date}",
      "https://example.test/tennis-court-indoor/{date}",
      "https://example.test/tennis-court-indoor/{date}",
      "https://example.test/rosemary-gardens-tennis/{date}",
      "https://example.test/tennis-court-outdoor/{date}",
      "https://example.test/tennis-court-outdoor/{date}",
      "https://example.test/tennis-court-outdoor/{date}",
      "https://example.test/tennis-court-outdoor/{date}",
      // The five ClubSpark courts are withheld from COURTS (Cloudflare challenges AWS IPs).
      // "https://example.test/brockwellpark",
      // "https://example.test/ClaphamCommon",
      // "https://example.test/FinsburyPark",
      // "https://example.test/VictoriaParkTennis",
      // "https://example.test/WimbledonPark",
    ]);
  });
});

describe("R2.4 a 200 carries `Cache-Control: private, max-age=3600`", () => {
  it("sets the header on the 200", async () => {
    const { handler } = harness();

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler);

    expect(result.statusCode).toBe(200);
    expect(result.headers?.["cache-control"]).toBe(CACHE_CONTROL);
  });

  // The browser keys its cache by URL, not by token, so a cached 401 would outlive the sign-in that should fix it.
  it("doesn't set it on a 401", async () => {
    const { handler } = harness();

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler, { claims: { token_use: "access" } });

    expect(result.statusCode).toBe(401);
    expect(result.headers?.["cache-control"]).toBeUndefined();
  });
});

describe("R2.3 an access token gets 401", () => {
  const ACCESS_TOKEN: HttpEventChanges = { claims: { token_use: "access" } };

  it("answers 401 with the fixed reason and doesn't call the use case", async () => {
    const { handler, journal } = harness();

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler, ACCESS_TOKEN);

    expect(result.statusCode).toBe(401);
    expect(errorBody(result)).toStrictEqual({ message: "an ID token is required" });
    expect(journal).not.toContain(LIST);
  });

  it("logs `request rejected` at warn with the route key, status 401 and the reason", async () => {
    const { handler, logger } = harness();

    await invoke(handler, ACCESS_TOKEN);

    const lines: LogEntry[] = logger.withMessage("request rejected");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toStrictEqual({
      routeKey: ROUTE_KEY,
      status: 401,
      reason: "an ID token is required",
    });
  });
});

describe("R2.3 a request without usable claims gets 401", () => {
  const badClaims: [string, HttpEventChanges, string][] = [
    ["no claims at all", { withoutAuthorizer: true }, "the request carries no token claims"],
    ["no email claim", { claims: { email: undefined } }, "the token has no email claim"],
  ];

  it.each(badClaims)(
    "%s: 401 with the fixed reason and no use-case call",
    async (_case: string, changes: HttpEventChanges, reason: string) => {
      const { handler, journal, logger } = harness();

      const result: APIGatewayProxyStructuredResultV2 = await invoke(handler, changes);

      expect(result.statusCode).toBe(401);
      expect(errorBody(result)).toStrictEqual({ message: reason });
      expect(journal).not.toContain(LIST);
      const lines: LogEntry[] = logger.withMessage("request rejected");
      expect(lines).toHaveLength(1);
      expect(lines[0]?.level).toBe("warn");
      expect(lines[0]?.attributes).toStrictEqual({ routeKey: ROUTE_KEY, status: 401, reason });
    },
  );
});

describe("R2.7 a use case that throws gets 500", () => {
  const failure: Error = new Error("catalogue unavailable at /var/task/courts");

  function failingHandler(logger: RecordingLogSink): ApiHandler {
    return createListCourtsHandler({
      listCourts: {
        execute: (): CourtList => {
          throw failure;
        },
      },
      bookingUrlTemplate,
      logger,
    });
  }

  it("answers 500 with exactly { message: 'Internal server error' } and no Cache-Control", async () => {
    const result: APIGatewayProxyStructuredResultV2 = await invoke(failingHandler(new RecordingLogSink()));

    expect(result.statusCode).toBe(500);
    expect(errorBody(result)).toStrictEqual({ message: "Internal server error" });
    expect(result.headers?.["cache-control"]).toBeUndefined();
  });

  // Logged as a plain { name, message, stack } object, as the S07 handlers do, so Powertools doesn't serialise every
  // own property of an Error instance.
  it("logs `request failed` at error with the route key and the error as a plain object", async () => {
    const logger: RecordingLogSink = new RecordingLogSink();

    await invoke(failingHandler(logger));

    const lines: LogEntry[] = logger.withMessage("request failed");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("error");
    expect(lines[0]?.attributes["routeKey"]).toBe(ROUTE_KEY);
    const logged: unknown = lines[0]?.attributes["error"];
    expect(logged).not.toBeInstanceOf(Error);
    expect(logged).toMatchObject({ name: "Error", message: failure.message });
    expect(logger.withMessage("request rejected")).toHaveLength(0);
  });
});

describe("R2.7 a request for another route gets the fixed 404", () => {
  // API Gateway sends this function only GET /courts; the get-preferences event stands for anything else.
  it("answers 404 with exactly { message: 'Not found' }, without the path, and doesn't call the use case", async () => {
    const { handler, journal } = harness();

    const result: APIGatewayProxyStructuredResultV2 = await invoke(handler, {}, "http-get-preferences");

    expect(result.statusCode).toBe(404);
    expect(errorBody(result)).toStrictEqual({ message: "Not found" });
    expect(result.body).not.toContain("/me/preferences");
    expect(journal).not.toContain(LIST);
  });

  it("logs `request rejected` at warn with the event's route key and status 404", async () => {
    const { handler, logger } = harness();

    await invoke(handler, {}, "http-get-preferences");

    const lines: LogEntry[] = logger.withMessage("request rejected");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe("warn");
    expect(lines[0]?.attributes).toMatchObject({ routeKey: "GET /me/preferences", status: 404 });
  });
});

describe("R2.7 the handler adds the Lambda context to its logger before it calls the use case", () => {
  it("calls addContext once with the invocation's context, before the use case", async () => {
    const { handler, logger, journal } = harness();
    const context: Context = lambdaContext(FUNCTION_NAME);

    await handler(httpEvent("http-list-courts"), context);

    expect(logger.contexts).toHaveLength(1);
    expect(logger.contexts[0]).toBe(context);
    expect(journal).toEqual(["addContext", LIST]);
  });
});
