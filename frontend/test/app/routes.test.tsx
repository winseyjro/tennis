// The app's routes, guards, titles, focus and navigation layouts (S10 R13.1 to R13.9), rendered through the real
// React Router data router, TanStack Query and React Aria, with the Fake_Api and the Fake_Auth_Service behind them.
//
// The route tree is `routes` from src/app/routes.tsx, the same definitions the browser router and the build's
// Route_Manifest use (R30.7). Each test renders it in a memory router inside the providers start-up wraps it in:
// QueryClientProvider (createQueryClient), ApiProvider and AuthProvider. Screens are asserted by their document
// title and their one <h1> only, so these tests hold for 8.4's placeholder screens and for the real screens later.
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { PreferencesResponse } from "@tennis/api-contracts";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider, type DataRouter, type RouteObject } from "react-router";
import { routes } from "../../src/app/routes";
import { ApiProvider } from "../../src/lib/api/ApiContext";
import { createQueryClient } from "../../src/lib/api/queryClient";
import { AuthProvider } from "../../src/lib/auth/AuthProvider";
import { FakeApi } from "../fakes/FakeApi";
import { FakeAuthService } from "../fakes/FakeAuthService";
import { PREFERENCES_RESPONSE } from "../fixtures/api";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { restoreViewport, setViewportWidth, stubViewport } from "../support/viewport";
const EMAIL: string = "player@example.com";
/** The Landing_Page's promise (R20.1), which its <h1> carries. */
const LANDING_PROMISE: RegExp = /Get an email the moment a London court opens up/i;
/** Who opens the app: a Visitor, a Signed_In_User with saved preferences, or one with none yet (first run). */
type Session = "visitor" | "saved" | "firstRun";
const R13_1_PATHS: readonly string[] = [
  "/",
  "/privacy",
  "/home",
  "/sign-in",
  "/sign-up",
  "/confirm",
  "/forgot-password",
  "/reset-password",
  "/setup",
  "/alerts",
  "/history",
  "/account",
];
const AUTH_PATHS: readonly string[] = ["/sign-in", "/sign-up", "/confirm", "/forgot-password", "/reset-password"];
const PROTECTED_PATHS: readonly string[] = ["/home", "/setup", "/alerts", "/history", "/account"];
/** Each route's screen name, which the title shows as "<screen name> · CourtPing" (R13.8), and who can see it. */
const SCREENS: readonly { readonly path: string; readonly session: Session; readonly name: string }[] = [
  { path: "/sign-in", session: "visitor", name: "Sign in" },
  { path: "/sign-up", session: "visitor", name: "Create account" },
  { path: "/confirm", session: "visitor", name: "Confirm your email" },
  { path: "/forgot-password", session: "visitor", name: "Forgot password" },
  { path: "/reset-password", session: "visitor", name: "Reset password" },
  { path: "/home", session: "saved", name: "Home" },
  { path: "/setup", session: "firstRun", name: "Set up alerts" },
  { path: "/alerts", session: "saved", name: "Alerts" },
  { path: "/history", session: "saved", name: "History" },
  { path: "/account", session: "saved", name: "Account" },
];
const NAV_ITEMS: readonly { readonly name: string; readonly href: string }[] = [
  { name: "Home", href: "/home" },
  { name: "Alerts", href: "/alerts" },
  { name: "History", href: "/history" },
  { name: "Account", href: "/account" },
];
function title(screenName: string): string {
  return `${screenName} · CourtPing`;
}
interface RenderedApp {
  readonly router: DataRouter;
  readonly api: FakeApi;
  readonly auth: FakeAuthService;
  readonly user: UserEvent;
}
let mounted: { router: DataRouter; queryClient: QueryClient } | undefined;
function renderApp(path: string, session: Session): RenderedApp {
  const auth: FakeAuthService = session === "visitor" ? new FakeAuthService() : new FakeAuthService({ signedInAs: EMAIL });
  const preferences: PreferencesResponse | null = session === "saved" ? PREFERENCES_RESPONSE : null;
  const api: FakeApi = new FakeApi({ preferences, email: EMAIL });
  const queryClient: QueryClient = createQueryClient();
  const router: DataRouter = createMemoryRouter(routes, { initialEntries: [path] });
  mounted = { router, queryClient };
  const user: UserEvent = userEvent.setup();
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={api}>
          <AuthProvider auth={auth}>
            <RouterProvider router={router} />
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return { router, api, auth, user };
}
async function expectLocation(router: DataRouter, pathname: string): Promise<void> {
  await waitFor(() => expect(router.state.location.pathname).toBe(pathname));
}
async function expectTitle(screenName: string): Promise<void> {
  await waitFor(() => expect(document.title).toBe(title(screenName)));
}
/** Lets pending promises, timers and idle callbacks run, for checks that something did not happen. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}
/** Every route's full path, joining nested paths; an index route has its parent's path. */
function fullPaths(list: readonly RouteObject[], parent: string = ""): { path: string; route: RouteObject }[] {
  return list.flatMap((route: RouteObject) => {
    let path: string | undefined;
    if (route.index === true) path = parent === "" ? "/" : parent;
    else if (route.path !== undefined) {
      path = route.path.startsWith("/") ? route.path : `${parent.replace(/\/$/, "")}/${route.path}`;
    }
    const own = path === undefined ? [] : [{ path, route }];
    return [...own, ...fullPaths(route.children ?? [], path ?? parent)];
  });
}
function isLazy(route: RouteObject): boolean {
  const lazy: unknown = route.lazy;
  if (typeof lazy === "function") return true;
  return typeof lazy === "object" && lazy !== null && Object.values(lazy).every((load) => typeof load === "function");
}
/**
 * Which R13.7 layout a "Main" navigation is, read from the ui/ components 8.4 renders: TabBar is fixed to the
 * bottom (`bottom-0`), SideNav's vertical list (`flex-col`) is the sidebar, and its horizontal list the top bar.
 */
function layoutOf(nav: HTMLElement): "tab bar" | "top bar" | "sidebar" {
  if (nav.classList.contains("bottom-0")) return "tab bar";
  return nav.querySelector("ul")?.classList.contains("flex-col") === true ? "sidebar" : "top bar";
}
beforeEach(() => {
  document.title = "";
  stubViewport(375);
});
afterEach(() => {
  // Unmount before disposing the router, so no screen renders against a disposed router.
  cleanup();
  mounted?.router.dispose();
  mounted?.queryClient.clear();
  mounted = undefined;
  restoreViewport();
});
describe("R13.1 R13.2 the route definitions", () => {
  it("define exactly the R13.1 paths and a catch-all, and no path contains a dot", () => {
    const paths: string[] = fullPaths(routes).map(({ path }) => path);
    const concrete: string[] = [...new Set(paths.filter((path: string) => !path.endsWith("*")))].sort();
    expect(concrete).toEqual([...R13_1_PATHS].sort());
    expect(paths.some((path: string) => path.endsWith("*"))).toBe(true);
    expect(paths.filter((path: string) => path.includes("."))).toEqual([]);
  });
  it.each(["/sign-in", "/sign-up", "/confirm", "/forgot-password", "/reset-password", "/setup", "/alerts", "/history", "/account"])(
    "R13.9 %s is a lazy route chunk",
    (path: string) => {
      const matching: RouteObject[] = fullPaths(routes)
        .filter((entry) => entry.path === path)
        .map(({ route }) => route);
      expect(matching.length).toBeGreaterThan(0);
      expect(matching.some(isLazy)).toBe(true);
    },
  );
});
describe("R13.1 R13.8 each route shows its screen with its title", () => {
  it.each(SCREENS)("$path shows the $name screen with one <h1>", async ({ path, session, name }) => {
    const { router } = renderApp(path, session);
    await expectTitle(name);
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
  it.each([
    { path: "/no-such-page", session: "visitor" as const },
    { path: "/alerts/extra", session: "visitor" as const },
    { path: "/no-such-page", session: "saved" as const },
  ])("R13.1 $path shows the Not Found screen to a $session", async ({ path, session }) => {
    const { router } = renderApp(path, session);
    await expectTitle("Page not found");
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    await expectNoAxeViolations();
  });
});
describe("R13.5 the Landing_Page at /", () => {
  it("is shown to a Visitor, who stays on / and causes no Http_Api request", async () => {
    const { router, api } = renderApp("/", "visitor");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LANDING_PROMISE);
    await settle();
    expect(router.state.location.pathname).toBe("/");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LANDING_PROMISE);
    expect(document.title).toContain("CourtPing");
    expect(api.calls).toEqual([]);
    await expectNoAxeViolations();
  });
  it("is shown to a Signed_In_User first, then goes to /home once the session check finds the session", async () => {
    const { router } = renderApp("/", "saved");
    // Rendered straight away, without waiting for the session check (R30.4: the check runs after hydration).
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LANDING_PROMISE);
    await expectLocation(router, "/home");
    await expectTitle("Home");
  });
});
describe("R13.3 protected routes for a Visitor", () => {
  it.each([...PROTECTED_PATHS, "/home?pause=1", "/history?from=email"])(
    "%s goes to /sign-in?next=<path and query> without calling the Http_Api",
    async (path: string) => {
      const { router, api } = renderApp(path, "visitor");
      await expectLocation(router, "/sign-in");
      expect(new URLSearchParams(router.state.location.search).get("next")).toBe(path);
      await expectTitle("Sign in");
      expect(api.calls).toEqual([]);
    },
  );
  it("shows the sign-in screen without axe violations after the redirect", async () => {
    renderApp("/alerts", "visitor");
    await expectTitle("Sign in");
    await expectNoAxeViolations();
  });
});
describe("R13.5 auth routes for a Signed_In_User", () => {
  it.each(AUTH_PATHS)("%s goes to /home", async (path: string) => {
    const { router } = renderApp(path, "saved");
    await expectLocation(router, "/home");
    await expectTitle("Home");
  });
});
describe("R13.6 first-run redirects", () => {
  it.each(["/home", "/alerts", "/history"])(
    "%s goes to /setup for a Signed_In_User with no saved preferences",
    async (path: string) => {
      const { router } = renderApp(path, "firstRun");
      await expectLocation(router, "/setup");
      await expectTitle("Set up alerts");
    },
  );
  it("/account stays on /account for a Signed_In_User with no saved preferences", async () => {
    const { router } = renderApp("/account", "firstRun");
    await expectTitle("Account");
    await settle();
    expect(router.state.location.pathname).toBe("/account");
  });
  it("/setup goes to /alerts for a Signed_In_User with saved preferences", async () => {
    const { router } = renderApp("/setup", "saved");
    await expectLocation(router, "/alerts");
    await expectTitle("Alerts");
  });
  it.each(["/home", "/alerts", "/history"])(
    "%s stays put for a Signed_In_User with saved preferences",
    async (path: string) => {
      const { router } = renderApp(path, "saved");
      await expectTitle(SCREENS.find((entry) => entry.path === path)?.name ?? "");
      await settle();
      expect(router.state.location.pathname).toBe(path);
    },
  );
});
describe("R13.8 title and focus on route change", () => {
  it.each([
    { link: "Alerts", path: "/alerts", name: "Alerts" },
    { link: "History", path: "/history", name: "History" },
    { link: "Account", path: "/account", name: "Account" },
  ])("going from Home to $link sets the title and focuses the new <h1>", async ({ link, path, name }) => {
    const { router, user } = renderApp("/home", "saved");
    await expectTitle("Home");
    const nav: HTMLElement = screen.getByRole("navigation", { name: "Main" });
    await user.click(within(nav).getByRole("link", { name: link }));
    await expectLocation(router, path);
    await expectTitle(name);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });
  it("moving between auth screens sets the title and focuses the new <h1>", async () => {
    const { router } = renderApp("/sign-in", "visitor");
    await expectTitle("Sign in");
    await act(async () => {
      await router.navigate("/forgot-password");
    });
    await expectTitle("Forgot password");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });
});
describe("R13.7 navigation layouts", () => {
  it.each([
    { width: 375, layout: "tab bar" },
    { width: 800, layout: "top bar" },
    { width: 1280, layout: "sidebar" },
  ])("at $width px shows one Main navigation, the $layout, with the four destinations", async ({ width, layout }) => {
    stubViewport(width);
    renderApp("/home", "saved");
    await expectTitle("Home");
    const navs: HTMLElement[] = screen.getAllByRole("navigation", { name: "Main" });
    expect(navs).toHaveLength(1);
    const nav: HTMLElement = navs[0] as HTMLElement;
    expect(layoutOf(nav)).toBe(layout);
    const links: HTMLElement[] = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent?.trim(), link.getAttribute("href")])).toEqual(
      NAV_ITEMS.map((item) => [item.name, item.href]),
    );
    expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expectNoAxeViolations(document.body, { checkLandmarks: true });
  });
  it("switches layout when the viewport width changes", async () => {
    renderApp("/alerts", "saved");
    await expectTitle("Alerts");
    expect(layoutOf(screen.getByRole("navigation", { name: "Main" }))).toBe("tab bar");
    act(() => setViewportWidth(1280));
    await waitFor(() => expect(layoutOf(screen.getByRole("navigation", { name: "Main" }))).toBe("sidebar"));
    act(() => setViewportWidth(800));
    await waitFor(() => expect(layoutOf(screen.getByRole("navigation", { name: "Main" }))).toBe("top bar"));
    const nav: HTMLElement = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Alerts" })).toHaveAttribute("aria-current", "page");
  });
});
