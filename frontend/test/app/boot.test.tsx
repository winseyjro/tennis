// Start-up (S10 R7.1 to R7.5). `Boot` loads /config.json through the `fetch` it is given, then builds the auth and
// API clients through the factories it is given and renders the app inside the providers. Here the factories are
// spies that return the Fake_Auth_Service and the Fake_Api, and the fetch is the recording fetch, so "created once"
// and "no other request" are plain counts, with no request-mocking library (R11.8). Rendered under StrictMode, as
// main.tsx does, so effects that run twice in development can't create a second client or a second request.
import { useQueryClient } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CognitoAuth } from "amazon-cognito-identity-js";
import { StrictMode, type ReactElement } from "react";
import { Boot } from "../../src/app/Boot";
import type { RuntimeConfig } from "../../src/config/runtimeConfig";
import type { Api } from "../../src/lib/api/Api";
import { useApi } from "../../src/lib/api/ApiContext";
import type { HttpApiOptions } from "../../src/lib/api/HttpApi";
import type { AuthService } from "../../src/lib/auth/AuthService";
import { cognitoAuthConfig } from "../../src/lib/auth/cognitoAuthConfig";
import { FakeApi } from "../fakes/FakeApi";
import { FakeAuthService } from "../fakes/FakeAuthService";
import { recordingFetch, type RecordedRequest, type Reply } from "../lib/api/recordingFetch";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";

// S09's documented dev example (S09 D13); all four values are public by design.
const CONFIG: RuntimeConfig = {
  apiUrl: "https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
  userPoolId: "eu-west-2_hHAKjxxDr",
  userPoolClientId: "1leqn50rieaqguluotski84j2a",
  region: "eu-west-2",
};
const GOOD_CONFIG: Reply = { status: 200, json: CONFIG };
const UNAVAILABLE: string = "CourtPing is unavailable right now";
const READY: string = "App ready";

interface Harness {
  readonly fetch: typeof fetch;
  readonly requests: readonly RecordedRequest[];
  readonly auth: FakeAuthService;
  readonly api: FakeApi;
  readonly createAuth: jest.Mock<AuthService, [RuntimeConfig]>;
  readonly createApi: jest.Mock<Api, [HttpApiOptions]>;
}

function harness(fetcher: { readonly fetch: typeof fetch; readonly requests: readonly RecordedRequest[] }): Harness {
  const auth: FakeAuthService = new FakeAuthService();
  const api: FakeApi = new FakeApi();
  return {
    fetch: fetcher.fetch,
    requests: fetcher.requests,
    auth,
    api,
    createAuth: jest.fn<AuthService, [RuntimeConfig]>(() => auth),
    createApi: jest.fn<Api, [HttpApiOptions]>(() => api),
  };
}

/**
 * A recording fetch whose answer waits until `release()`, to see what start-up shows while /config.json loads. The
 * request is recorded as soon as it is made.
 */
function gatedFetch(reply: Reply): {
  readonly fetch: typeof fetch;
  readonly requests: readonly RecordedRequest[];
  release(): void;
} {
  const recorder = recordingFetch(reply);
  // Unbound, as the recording fetch requires (it rejects any other `this`, as a browser's fetch does).
  const send: typeof fetch = recorder.fetch;
  let open: () => void = () => undefined;
  const gate: Promise<void> = new Promise<void>((resolve) => {
    open = resolve;
  });
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const answer: Promise<Response> = send(input, init);
    await gate;
    return answer;
  };
  return { fetch: fetchImpl as typeof fetch, requests: recorder.requests, release: () => open() };
}

/** Stands in for the app: it shows READY only inside a QueryClientProvider and an ApiProvider holding `api`. */
function AppProbe({ api }: { readonly api: Api }): ReactElement {
  const provided: Api = useApi();
  useQueryClient();
  return <p>{provided === api ? READY : "A different Api_Client"}</p>;
}

function tree(h: Harness): ReactElement {
  return (
    <StrictMode>
      <Boot fetch={h.fetch} createAuth={h.createAuth} createApi={h.createApi}>
        <AppProbe api={h.api} />
      </Boot>
    </StrictMode>
  );
}

/** True when the request is a GET of the site's own /config.json, written relative or absolute. */
function isConfigRequest(request: RecordedRequest): boolean {
  const url: URL = new URL(request.url, window.location.href);
  return (
    url.origin === window.location.origin &&
    url.pathname === "/config.json" &&
    url.search === "" &&
    (request.init.method ?? "GET").toUpperCase() === "GET"
  );
}

afterEach(() => {
  // Constructing a CognitoAuth (R7.4 below) may touch localStorage.
  window.localStorage.clear();
});

describe("R7.1 start-up loads /config.json before creating any client", () => {
  it("requests /config.json once with cache no-store, and creates no client until it has arrived", async () => {
    const gated = gatedFetch(GOOD_CONFIG);
    const h: Harness = harness(gated);
    render(tree(h));

    await waitFor(() => expect(gated.requests).toHaveLength(1));
    expect(isConfigRequest(gated.requests[0]!)).toBe(true);
    expect(gated.requests[0]!.init.cache).toBe("no-store");
    expect(h.createAuth).not.toHaveBeenCalled();
    expect(h.createApi).not.toHaveBeenCalled();

    gated.release();
    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(gated.requests).toHaveLength(1);
  });
});

describe("R7.2 a failed or invalid /config.json shows the unavailable page", () => {
  it.each<{ readonly name: string; readonly reply: Reply }>([
    { name: "the request fails at the network", reply: { reject: new TypeError("Failed to fetch") } },
    { name: "the answer is a 404", reply: { status: 404, text: "Not Found" } },
    { name: "the answer is a 503", reply: { status: 503, text: "Service Unavailable" } },
    // What a misrouted request gets back from CloudFront: the app's own HTML.
    { name: "the body isn't JSON", reply: { status: 200, text: "<!doctype html><title>CourtPing</title>" } },
    { name: "the config has an unknown key", reply: { status: 200, json: { ...CONFIG, identityPoolId: "x" } } },
    { name: "the apiUrl isn't https", reply: { status: 200, json: { ...CONFIG, apiUrl: "http://api.example.com" } } },
    {
      name: "a field is missing",
      reply: { status: 200, json: { apiUrl: CONFIG.apiUrl, userPoolId: CONFIG.userPoolId, region: CONFIG.region } },
    },
  ])("when $name: a full page with Retry, no client and no other request", async ({ reply }) => {
    const recorder = recordingFetch(reply);
    const h: Harness = harness(recorder);
    render(tree(h));

    expect(await screen.findByRole("heading", { level: 1, name: UNAVAILABLE })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(screen.queryByText(READY)).not.toBeInTheDocument();
    // No client means no Cognito and no Http_Api request can be made; the one request was the config.
    expect(h.createAuth).not.toHaveBeenCalled();
    expect(h.createApi).not.toHaveBeenCalled();
    expect(recorder.requests).toHaveLength(1);
    expect(isConfigRequest(recorder.requests[0]!)).toBe(true);
    expect(h.api.calls).toEqual([]);
    await expectNoAxeViolations(document.body, { checkLandmarks: true });
  });

  it("Retry loads /config.json again and starts the app once the config is good", async () => {
    const user = userEvent.setup();
    const recorder = recordingFetch({ status: 503, text: "Service Unavailable" }, GOOD_CONFIG);
    const h: Harness = harness(recorder);
    render(tree(h));

    await user.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: UNAVAILABLE })).not.toBeInTheDocument();
    expect(recorder.requests).toHaveLength(2);
    expect(recorder.requests.every(isConfigRequest)).toBe(true);
    expect(recorder.requests[1]!.init.cache).toBe("no-store");
    expect(h.createAuth).toHaveBeenCalledTimes(1);
    expect(h.createApi).toHaveBeenCalledTimes(1);
  });

  it("Retry that fails again keeps the unavailable page, still with no client", async () => {
    const user = userEvent.setup();
    const recorder = recordingFetch({ reject: new TypeError("Failed to fetch") }, { status: 404, text: "Not Found" });
    const h: Harness = harness(recorder);
    render(tree(h));

    await user.click(await screen.findByRole("button", { name: "Retry" }));

    await waitFor(() => expect(recorder.requests).toHaveLength(2));
    expect(await screen.findByRole("heading", { level: 1, name: UNAVAILABLE })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(h.createAuth).not.toHaveBeenCalled();
    expect(h.createApi).not.toHaveBeenCalled();
  });
});

describe("R7.4 one auth client and one API client per page load", () => {
  it("creates each client once from the config, and gives the API client the auth client's tokens", async () => {
    const recorder = recordingFetch(GOOD_CONFIG);
    const h: Harness = harness(recorder);
    const { rerender } = render(tree(h));

    expect(await screen.findByText(READY)).toBeInTheDocument();
    rerender(tree(h));
    expect(screen.getByText(READY)).toBeInTheDocument();

    expect(h.createAuth).toHaveBeenCalledTimes(1);
    expect(h.createAuth).toHaveBeenCalledWith(CONFIG);
    expect(h.createApi).toHaveBeenCalledTimes(1);
    const options: HttpApiOptions = h.createApi.mock.calls[0]![0];
    expect(options.apiUrl).toBe(CONFIG.apiUrl);
    // The same fetch, so every request the app makes goes through the one start-up was given.
    expect(options.fetch).toBe(h.fetch);
    expect(options.tokens).toBe(h.auth);
    expect(typeof options.onSessionEnded).toBe("function");
    expect(recorder.requests).toHaveLength(1);
  });

  it("configures CognitoAuth with the pool, the client, the region and a 300-second refresh threshold", () => {
    expect(cognitoAuthConfig(CONFIG)).toEqual({
      userPoolId: CONFIG.userPoolId,
      clientId: CONFIG.userPoolClientId,
      region: CONFIG.region,
      tokenRefreshThreshold: 300,
    });
    // The real library accepts it.
    expect(new CognitoAuth(cognitoAuthConfig(CONFIG))).toBeInstanceOf(CognitoAuth);
  });
});

describe("R7.5 the app shell's skeleton shows while start-up loads", () => {
  it("shows a busy main region of skeleton blocks until the app renders", async () => {
    const gated = gatedFetch(GOOD_CONFIG);
    const h: Harness = harness(gated);
    const { container } = render(tree(h));

    // AppShell's <main id="main">: the space the final content uses. The busy region is main itself or inside it.
    const main: HTMLElement = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "main");
    const busy: Element | null = main.matches('[aria-busy="true"]') ? main : main.querySelector('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    expect(busy!.querySelectorAll('[aria-hidden="true"].animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: UNAVAILABLE })).not.toBeInTheDocument();
    await expectNoAxeViolations(document.body, { checkLandmarks: true });

    gated.release();
    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.querySelector(".animate-pulse")).toBeNull();
  });
});
