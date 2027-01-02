// The Privacy_Page at /privacy (S18 R1.1 to R1.5, R5.1, R6.2), rendered for a Visitor through the real route tree, with
// the Fake_Api and the Fake_Auth_Service behind them. Its words come from content/privacy.ts, which
// test/content/privacy.test.ts pins to the design; here the page must show them, in order, inside PublicLayout.
import { screen, waitFor, within } from "@testing-library/react";
import type { RouteObject } from "react-router";
import { routes } from "../../../src/app/routes";
import { PRIVACY } from "../../../src/content/privacy";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";
import { expectScreen, renderAuthApp, unmountAuthApp } from "../auth/authScreens";

const CANONICAL: string = "https://courtping.net/privacy";

/** The route with this path, searched through every layout route. */
function findRoute(path: string, list: readonly RouteObject[] = routes): RouteObject | undefined {
  for (const route of list) {
    if (route.path === path) return route;
    const found: RouteObject | undefined = findRoute(path, route.children ?? []);
    if (found !== undefined) return found;
  }
  return undefined;
}

async function openPrivacy(): Promise<void> {
  renderAuthApp("/privacy", { auth: new FakeAuthService() });
  await expectScreen(PRIVACY.title);
}

const cleanups: (() => void)[] = [];
beforeEach(() => {
  document.title = "";
  stubViewport(375);
});
afterEach(() => {
  unmountAuthApp();
  restoreViewport();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("S18 R1.1 the notice is a public page at /privacy", () => {
  it("shows for a Visitor without redirecting to sign-in", async () => {
    const { router } = renderAuthApp("/privacy", { auth: new FakeAuthService() });
    await expectScreen(PRIVACY.title);
    expect(router.state.location.pathname).toBe("/privacy");
  });
});

describe("S18 R1.2 the page holds the notice, as one h1 and the h2 sections in order", () => {
  it("has one <h1> and each section's <h2>, in order", async () => {
    await openPrivacy();
    const main: HTMLElement = screen.getByRole("main");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(PRIVACY.title);
    const h2s: string[] = within(main)
      .getAllByRole("heading", { level: 2 })
      .map((heading: HTMLElement) => heading.textContent?.trim() ?? "");
    expect(h2s).toEqual(PRIVACY.sections.map((section) => section.heading));
  });

  it("shows every paragraph and list item word for word", async () => {
    await openPrivacy();
    const main: HTMLElement = screen.getByRole("main");
    const normalise = (text: string): string => text.replace(/\s+/g, " ").trim();
    const shown: string = normalise(main.textContent ?? "");
    for (const section of PRIVACY.sections) {
      for (const text of [...(section.paragraphs ?? []), ...(section.items ?? [])]) {
        expect(shown).toContain(normalise(text));
      }
    }
  });
});

describe("S18 R1.3 the page shows the Last updated date", () => {
  it("says 'Last updated' with the notice's date", async () => {
    await openPrivacy();
    expect(screen.getByRole("main")).toHaveTextContent(/Last updated/i);
    // The date may be formatted for reading, so the year, and the day as a number, must both be there.
    const [year, , day] = PRIVACY.updated.split("-");
    expect(screen.getByRole("main")).toHaveTextContent(year as string);
    expect(screen.getByRole("main").textContent).toContain(String(Number(day)));
  });
});

describe("S18 R1.4 the page uses PublicLayout", () => {
  it("has the banner, the skip link and the Public_Footer around <main>", async () => {
    await openPrivacy();
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /skip to/i })).toBeInTheDocument();
    const footer: HTMLElement = screen.getByRole("contentinfo");
    expect(within(footer).getByRole("link", { name: "help@courtping.net" })).toBeInTheDocument();
    expect(screen.getByRole("main").contains(footer)).toBe(false);
  });

  it("has no axe violations", async () => {
    await openPrivacy();
    await expectNoAxeViolations(document.body, { checkLandmarks: true });
  });
});

describe("S18 R1.5 the page makes no API call and loads nothing third-party", () => {
  it("makes no network request", async () => {
    // jsdom has no fetch, so a stand-in is installed and then removed.
    const fetchSpy = jest.fn();
    const original = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    cleanups.push(() => {
      globalThis.fetch = original;
    });
    renderAuthApp("/privacy", { auth: new FakeAuthService() });
    await expectScreen(PRIVACY.title);
    await waitFor(() => expect(screen.getByRole("main")).toBeInTheDocument());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("loads no external script, stylesheet, image or frame", async () => {
    await openPrivacy();
    // `link[rel=canonical]` is left out: it names this page (R5.1) and loads nothing.
    const external: string[] = Array.from(
      document.querySelectorAll("script[src], link[href]:not([rel=canonical]), img[src], iframe[src]"),
    )
      .map((element: Element) => element.getAttribute("src") ?? element.getAttribute("href") ?? "")
      .filter((url: string) => /^(https?:)?\/\//.test(url));
    expect(external).toEqual([]);
  });
});

describe("S18 R5.1 the route's head data", () => {
  it("has a title, description and canonical on its handle, and no noindex", () => {
    const route: RouteObject | undefined = findRoute("privacy");
    expect(route).toBeDefined();
    const handle = route?.handle as { title?: string; description?: string; canonical?: string; noindex?: unknown };
    expect(handle.title).toContain("Privacy notice");
    expect(handle.title).toContain("CourtPing");
    expect(handle.title?.length).toBeLessThanOrEqual(60);
    expect(handle.description?.length).toBeGreaterThanOrEqual(70);
    expect(handle.description?.length).toBeLessThanOrEqual(155);
    expect(handle.canonical).toBe(CANONICAL);
    expect(handle).not.toHaveProperty("noindex");
  });

  it("sets the document title when it shows", async () => {
    await openPrivacy();
    const route: RouteObject | undefined = findRoute("privacy");
    await waitFor(() => expect(document.title).toBe((route?.handle as { title: string }).title));
    expect(document.querySelector('meta[name="robots"][content*="noindex"]')).toBeNull();
  });
});

describe("S18 R6.2 the notice is a lazy route chunk", () => {
  it("has a `lazy` loader and no eager Component, so the first load stays React and the router", () => {
    const route: RouteObject | undefined = findRoute("privacy");
    expect(route).toBeDefined();
    expect(typeof route?.lazy).toBe("function");
    expect(route?.Component).toBeUndefined();
    expect(route?.element).toBeUndefined();
  });
});
