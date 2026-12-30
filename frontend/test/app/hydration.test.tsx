// Start-up of a prerendered public page (S10 R30.2 to R30.5, R13.5): the entry hydrates the Landing_Page's markup,
// then checks for a stored session only in an idle callback, loading the Auth_Service lazily.
//
// The contract for task 15.2 (all new):
// - `src/app/start.tsx`: `start(container, options): Root`, the entry's logic, which main.tsx calls with the browser's
//   pieces. It calls `hydrateRoot` when `container` already holds element children (prerendered markup) and
//   `createRoot` otherwise, and returns the root. `options` is `StartOptions`: `fetch` (for /config.json and the API
//   client), `loadAuth` (resolves to the factory for the page's one Auth_Service; main.tsx passes
//   `loadCognitoAuthService`), `createApi` (as Boot's) and `whenIdle` (schedules a callback; main.tsx passes the one
//   below). On a hydrated page nothing reads /config.json, calls `loadAuth` or touches the Auth_Service or the
//   Http_Api before a callback given to `whenIdle` runs; that callback starts the session check (R30.3, R30.4). The
//   App_Shell (an empty root) starts as Boot does today: /config.json first, without waiting for `whenIdle`.
// - `src/app/publicPage.tsx`: `publicPageElement(path): ReactElement`, the element the prerender step renders into
//   `#root` for a public page, so the test's markup and the build's come from the same tree. jsdom has no web
//   streams for `react-dom/static`'s `prerender`, so the test renders it with `renderToString`; for a tree that
//   doesn't suspend the two give the same markup.
// - `src/app/whenIdle.ts`: `whenIdle(callback)`, through `requestIdleCallback` where the browser has it and a timer
//   otherwise (Safari and jsdom have none); never synchronously.
// - `src/lib/auth/loadAuthService.ts`: `loadCognitoAuthService()`, which loads `cognitoAuthConfig.ts` (and with it
//   the Auth_Library) by dynamic `import()` and resolves to `createCognitoAuthService`.
// - Head data (R30.5): on navigation the document's title, `<meta name="description">` and `<link rel="canonical">`
//   follow the route's head data (`useDocumentHead`), with one of each at most; a route without a description or a
//   canonical link (every app route, which app.html serves with noindex) leaves none in the document.
// - The public header shows a link "Open CourtPing" to /home while a session exists (R30.4).
//
// The Auth_Library is replaced by itself with a load counter, so "not loaded" is a count, not a guess.
import type { PreferencesResponse } from "@tennis/api-contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { createMemoryRouter, RouterProvider, type DataRouter } from "react-router";
import { publicPageElement } from "../../src/app/publicPage";
import { routes } from "../../src/app/routes";
import { start, type StartOptions } from "../../src/app/start";
import { whenIdle } from "../../src/app/whenIdle";
import type { RuntimeConfig } from "../../src/config/runtimeConfig";
import { LANDING } from "../../src/content/landing";
import type { Api } from "../../src/lib/api/Api";
import { ApiProvider } from "../../src/lib/api/ApiContext";
import type { HttpApiOptions } from "../../src/lib/api/HttpApi";
import { createQueryClient } from "../../src/lib/api/queryClient";
import { AuthProvider } from "../../src/lib/auth/AuthProvider";
import type { AuthService } from "../../src/lib/auth/AuthService";
import { loadCognitoAuthService } from "../../src/lib/auth/loadAuthService";
import { FakeApi } from "../fakes/FakeApi";
import { FakeAuthService } from "../fakes/FakeAuthService";
import { PREFERENCES_RESPONSE } from "../fixtures/api";
import { recordingFetch, type RecordedRequest, type Reply } from "../lib/api/recordingFetch";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";

jest.mock("amazon-cognito-identity-js", () => {
  // On globalThis rather than a module variable: a static import of the library from the modules above would run
  // this factory before any variable of this file is initialised.
  const counter = globalThis as { authLibraryLoads?: number };
  counter.authLibraryLoads = (counter.authLibraryLoads ?? 0) + 1;
  return jest.requireActual("amazon-cognito-identity-js");
});

// The module object start.tsx's `import { hydrateRoot, createRoot } from "react-dom/client"` reads at call time, so
// the spies below see the real calls (and pass them through). A namespace import would be a copy with fixed getters.
const ReactDOMClient = jest.requireActual<typeof import("react-dom/client")>("react-dom/client");

function authLibraryLoads(): number {
  return (globalThis as { authLibraryLoads?: number }).authLibraryLoads ?? 0;
}

// S09's documented dev example (S09 D13), as in boot.test.tsx; all four values are public by design.
const CONFIG: RuntimeConfig = {
  apiUrl: "https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
  userPoolId: "eu-west-2_hHAKjxxDr",
  userPoolClientId: "1leqn50rieaqguluotski84j2a",
  region: "eu-west-2",
};
const GOOD_CONFIG: Reply = { status: 200, json: CONFIG };
const EMAIL: string = "player@example.com";
const PROD_ORIGIN: string = "https://courtping.net";
const OPEN_COURTPING: string = "Open CourtPing";
/** What React logs when hydration finds markup that doesn't match its first render. */
const HYDRATION_PROBLEM: RegExp = /hydrat|didn't match|did not match|server rendered|server-rendered/i;

/** A whenIdle the test runs by hand, standing in for requestIdleCallback (which jsdom lacks). */
interface IdleQueue {
  readonly whenIdle: jest.Mock<void, [() => void]>;
  readonly pending: () => number;
  /** Runs every queued callback, then lets what they started settle. */
  run(): Promise<void>;
}

function idleQueue(): IdleQueue {
  const queued: (() => void)[] = [];
  return {
    whenIdle: jest.fn<void, [() => void]>((callback: () => void) => {
      queued.push(callback);
    }),
    pending: () => queued.length,
    async run(): Promise<void> {
      await act(async () => {
        for (const callback of queued.splice(0)) callback();
      });
      await settle();
    },
  };
}

interface Started {
  readonly root: Root;
  readonly container: HTMLElement;
  readonly requests: readonly RecordedRequest[];
  readonly loadAuth: jest.Mock<Promise<(config: RuntimeConfig) => AuthService>, []>;
  readonly createAuth: jest.Mock<AuthService, [RuntimeConfig]>;
  readonly auth: FakeAuthService;
  readonly api: FakeApi;
  readonly idle: IdleQueue;
}

let started: Started | undefined;
let consoleErrors: jest.SpyInstance | undefined;

/** Lets pending promises and timers run, for checks that something did not happen. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}

/** A #root holding the prerendered markup of the public page at `path`, as index.html carries it. */
function prerenderedRoot(path: string): HTMLElement {
  const container: HTMLElement = document.createElement("div");
  container.id = "root";
  container.innerHTML = renderToString(publicPageElement(path));
  document.body.append(container);
  return container;
}

/** The App_Shell's empty #root, as app.html carries it. */
function emptyRoot(): HTMLElement {
  const container: HTMLElement = document.createElement("div");
  container.id = "root";
  document.body.append(container);
  return container;
}

/** The head tags the prerender step writes into index.html for the Landing_Page. */
function seedLandingHead(): void {
  document.title = LANDING.title;
  const description: HTMLMetaElement = document.createElement("meta");
  description.name = "description";
  description.content = LANDING.description;
  const canonical: HTMLLinkElement = document.createElement("link");
  canonical.rel = "canonical";
  canonical.href = `${PROD_ORIGIN}/`;
  document.head.append(description, canonical);
}

async function startAt(
  path: string,
  container: HTMLElement,
  options: { readonly session?: "visitor" | "signedIn"; readonly preferences?: PreferencesResponse | null } = {},
): Promise<Started> {
  window.history.replaceState(null, "", path);
  const auth: FakeAuthService =
    options.session === "signedIn" ? new FakeAuthService({ signedInAs: EMAIL }) : new FakeAuthService();
  const api: FakeApi = new FakeApi({ preferences: options.preferences ?? null, email: EMAIL });
  const fetcher = recordingFetch(GOOD_CONFIG);
  const createAuth = jest.fn<AuthService, [RuntimeConfig]>(() => auth);
  const loadAuth = jest.fn<Promise<(config: RuntimeConfig) => AuthService>, []>(async () => createAuth);
  const idle: IdleQueue = idleQueue();
  const startOptions: StartOptions = {
    fetch: fetcher.fetch,
    loadAuth,
    createApi: jest.fn<Api, [HttpApiOptions]>(() => api),
    whenIdle: idle.whenIdle,
  };
  let root: Root | undefined;
  await act(async () => {
    root = start(container, startOptions);
  });
  await settle();
  started = {
    root: root as Root,
    container,
    requests: fetcher.requests,
    loadAuth,
    createAuth,
    auth,
    api,
    idle,
  };
  return started;
}

function hydrationProblems(): string[] {
  return (consoleErrors?.mock.calls ?? [])
    .map((args: unknown[]) => args.map((arg: unknown) => (arg instanceof Error ? arg.message : String(arg))).join(" "))
    .filter((message: string) => HYDRATION_PROBLEM.test(message));
}

function requestedUrls(): string[] {
  return (started?.requests ?? []).map((request: RecordedRequest) => request.url);
}

function landingHeading(): HTMLElement {
  return screen.getByRole("heading", { level: 1, name: LANDING.promise });
}

function descriptionTags(): string[] {
  return Array.from(document.head.querySelectorAll('meta[name="description"]')).map(
    (meta: Element) => meta.getAttribute("content") ?? "",
  );
}

function canonicalTags(): string[] {
  return Array.from(document.head.querySelectorAll('link[rel="canonical"]')).map(
    (link: Element) => link.getAttribute("href") ?? "",
  );
}

beforeEach(() => {
  document.title = "";
  consoleErrors = jest.spyOn(console, "error");
});

afterEach(async () => {
  if (started !== undefined) {
    const { root, container } = started;
    await act(async () => root.unmount());
    container.remove();
    started = undefined;
  }
  cleanup();
  for (const tag of Array.from(document.head.querySelectorAll('meta[name="description"], link[rel="canonical"]'))) {
    tag.remove();
  }
  // React Aria's live announcer outlives each render (see frontend/test/features/auth/authScreens.tsx).
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
  window.history.replaceState(null, "", "/");
  jest.restoreAllMocks();
  jest.useRealTimers();
  delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
});

describe("R30.2 hydrateRoot for prerendered markup, createRoot otherwise", () => {
  it("hydrates the prerendered Landing_Page in place with hydrateRoot and logs no hydration mismatch", async () => {
    const hydrateRoot = jest.spyOn(ReactDOMClient, "hydrateRoot");
    const createRoot = jest.spyOn(ReactDOMClient, "createRoot");
    const container: HTMLElement = prerenderedRoot("/");
    const heading: Element | null = container.querySelector("h1");
    const main: Element | null = container.querySelector("main");
    expect(heading).toHaveTextContent(LANDING.promise);
    await startAt("/", container);
    expect(hydrateRoot).toHaveBeenCalledTimes(1);
    expect(hydrateRoot.mock.calls[0]?.[0]).toBe(container);
    expect(createRoot).not.toHaveBeenCalled();
    // Hydration adopts the server's nodes; a client render after a mismatch would replace them.
    expect(container.querySelector("h1")).toBe(heading);
    expect(container.querySelector("main")).toBe(main);
    expect(hydrationProblems()).toEqual([]);
    expect(landingHeading()).toBeInTheDocument();
    await started?.idle.run();
    expect(hydrationProblems()).toEqual([]);
    expect(container.querySelector("h1")).toBe(heading);
    await expectNoAxeViolations();
  });

  it("renders an empty root with createRoot, and the App_Shell starts from /config.json without waiting for idle", async () => {
    const hydrateRoot = jest.spyOn(ReactDOMClient, "hydrateRoot");
    const createRoot = jest.spyOn(ReactDOMClient, "createRoot");
    const container: HTMLElement = emptyRoot();
    const { loadAuth, createAuth } = await startAt("/sign-in", container);
    expect(createRoot).toHaveBeenCalledTimes(1);
    expect(createRoot.mock.calls[0]?.[0]).toBe(container);
    expect(hydrateRoot).not.toHaveBeenCalled();
    await waitFor(() => expect(document.title).toBe("Sign in · CourtPing"));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(requestedUrls()).toEqual(["/config.json"]);
    expect(loadAuth).toHaveBeenCalledTimes(1);
    expect(createAuth).toHaveBeenCalledTimes(1);
    expect(createAuth.mock.calls[0]?.[0]).toEqual(CONFIG);
    expect(hydrationProblems()).toEqual([]);
    await expectNoAxeViolations();
  });
});

describe("R30.3 R30.4 nothing loads before the idle callback", () => {
  it("importing the entry module loads no Auth_Library code", () => {
    // Every module of this file has been imported by now, start.tsx and its imports included.
    expect(authLibraryLoads()).toBe(0);
  });

  it("makes no /config.json fetch, no Auth_Service load or call and no Http_Api call until the idle callback runs", async () => {
    const { loadAuth, createAuth, auth, api, idle } = await startAt("/", prerenderedRoot("/"));
    expect(requestedUrls()).toEqual([]);
    expect(loadAuth).not.toHaveBeenCalled();
    expect(createAuth).not.toHaveBeenCalled();
    expect(auth.calls).toEqual([]);
    expect(api.calls).toEqual([]);
    expect(authLibraryLoads()).toBe(0);
    expect(idle.pending()).toBeGreaterThan(0);
    expect(landingHeading()).toBeInTheDocument();
    await idle.run();
    // The idle callback is what checks the session: config, then the Auth_Service, then the stored session.
    expect(requestedUrls()).toEqual(["/config.json"]);
    expect(loadAuth).toHaveBeenCalledTimes(1);
    expect(createAuth).toHaveBeenCalledTimes(1);
    expect(createAuth.mock.calls[0]?.[0]).toEqual(CONFIG);
    expect(auth.callsTo("currentUser").length).toBeGreaterThan(0);
    // A Visitor stays on the Landing_Page, which makes no Http_Api request (R20.2).
    expect(window.location.pathname).toBe("/");
    expect(landingHeading()).toBeInTheDocument();
    expect(api.calls).toEqual([]);
    await expectNoAxeViolations();
  });
});

describe("R13.5 R30.4 / for a Signed_In_User", () => {
  it("shows the Landing_Page until the idle check finds the session, then goes to /home", async () => {
    const { idle } = await startAt("/", prerenderedRoot("/"), {
      session: "signedIn",
      preferences: PREFERENCES_RESPONSE,
    });
    expect(window.location.pathname).toBe("/");
    expect(landingHeading()).toBeInTheDocument();
    await idle.run();
    await waitFor(() => expect(window.location.pathname).toBe("/home"));
    await waitFor(() => expect(document.title).toBe("Home · CourtPing"));
    expect(hydrationProblems()).toEqual([]);
    await expectNoAxeViolations();
  });
});

describe('R30.4 "Open CourtPing" in the public header', () => {
  let router: DataRouter | undefined;

  afterEach(() => {
    cleanup();
    router?.dispose();
    router = undefined;
  });

  /** A public page that doesn't redirect a Signed_In_User: Not Found, inside the public layout. */
  function renderPublicPage(auth: FakeAuthService): void {
    router = createMemoryRouter(routes, { initialEntries: ["/no-such-page"] });
    render(
      <StrictMode>
        <QueryClientProvider client={createQueryClient()}>
          <ApiProvider api={new FakeApi({ email: EMAIL })}>
            <AuthProvider auth={auth}>
              <RouterProvider router={router} />
            </AuthProvider>
          </ApiProvider>
        </QueryClientProvider>
      </StrictMode>,
    );
  }

  it("links to /home when a session exists", async () => {
    renderPublicPage(new FakeAuthService({ signedInAs: EMAIL }));
    const link: HTMLElement = await within(screen.getByRole("banner")).findByRole("link", { name: OPEN_COURTPING });
    expect(link).toHaveAttribute("href", "/home");
    await expectNoAxeViolations();
  });

  it("isn't there for a Visitor", async () => {
    renderPublicPage(new FakeAuthService());
    await waitFor(() => expect(document.title).toBe("Page not found · CourtPing"));
    await settle();
    expect(screen.queryByRole("link", { name: OPEN_COURTPING })).toBeNull();
    await expectNoAxeViolations();
  });

  it("isn't on the hydrated Landing_Page before the idle check", async () => {
    await startAt("/", prerenderedRoot("/"), { session: "signedIn", preferences: PREFERENCES_RESPONSE });
    expect(screen.queryByRole("link", { name: OPEN_COURTPING })).toBeNull();
  });
});

describe("R30.5 useDocumentHead follows the route's head data on navigation", () => {
  it("keeps one landing title, description and canonical link, drops them on an app route and restores them on /", async () => {
    seedLandingHead();
    const { idle } = await startAt("/", prerenderedRoot("/"));
    await idle.run();
    expect(document.title).toBe(LANDING.title);
    expect(descriptionTags()).toEqual([LANDING.description]);
    expect(canonicalTags()).toEqual([`${PROD_ORIGIN}/`]);

    const user = userEvent.setup();
    await user.click(within(screen.getByRole("banner")).getByRole("link", { name: "Sign in" }));
    await waitFor(() => expect(window.location.pathname).toBe("/sign-in"));
    await waitFor(() => expect(document.title).toBe("Sign in · CourtPing"));
    expect(descriptionTags()).toEqual([]);
    expect(canonicalTags()).toEqual([]);

    await user.click(within(screen.getByRole("banner")).getByRole("link", { name: "CourtPing" }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    await waitFor(() => expect(document.title).toBe(LANDING.title));
    expect(descriptionTags()).toEqual([LANDING.description]);
    expect(canonicalTags()).toEqual([`${PROD_ORIGIN}/`]);
    expect(hydrationProblems()).toEqual([]);
    await expectNoAxeViolations();
  });
});

describe("R30.4 whenIdle", () => {
  it("hands the callback to requestIdleCallback where the browser has it", () => {
    const requestIdleCallback = jest.fn<number, [IdleRequestCallback, IdleRequestOptions?]>(() => 1);
    (window as { requestIdleCallback?: unknown }).requestIdleCallback = requestIdleCallback;
    const callback = jest.fn<void, []>();
    whenIdle(callback);
    expect(callback).not.toHaveBeenCalled();
    expect(requestIdleCallback).toHaveBeenCalledTimes(1);
    const scheduled = requestIdleCallback.mock.calls[0]?.[0];
    scheduled?.({ didTimeout: false, timeRemaining: () => 50 });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("falls back to a timer without requestIdleCallback, and never runs the callback synchronously", () => {
    jest.useFakeTimers();
    expect("requestIdleCallback" in window).toBe(false);
    const callback = jest.fn<void, []>();
    whenIdle(callback);
    expect(callback).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe("R30.4 the lazy Auth_Service loader", () => {
  it("loads the Auth_Library only when called, and resolves to the Cognito_Auth_Service factory", async () => {
    const before: number = authLibraryLoads();
    expect(before).toBe(0);
    const factory = await loadCognitoAuthService();
    expect(authLibraryLoads()).toBe(1);
    const { createCognitoAuthService } = await import("../../src/lib/auth/cognitoAuthConfig");
    expect(factory).toBe(createCognitoAuthService);
  });
});
