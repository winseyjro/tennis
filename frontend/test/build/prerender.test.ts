// What the build writes for search (S10 R30.1, R30.7, R13.5), read from frontend/dist: the prerendered Landing_Page
// in index.html with its head, the App_Shell in app.html, and the Route_Manifest. Part of the `frontend-build` Jest
// project, which the verify `frontend-build` step runs after `npm run build -w frontend` (see distFiles.ts).
//
// The link-preview image, the Twitter tags, the CSP meta and the icons are task 16.1's checks (R20.3, R24.1).
import type { RouteObject } from "react-router";
import { routes } from "../../src/app/routes";
import { LANDING } from "../../src/content/landing";
import { PRIVACY } from "../../src/content/privacy";
import { SOFTWARE_APPLICATION, WEBSITE } from "../../src/features/landing/structuredData";
import {
  BUILD_HINT,
  distFileExists,
  jsonLdBlocks,
  onlyAttribute,
  PROD_ORIGIN,
  readDist,
  readDistHtml,
  readRouteManifest,
  readRouteManifestJson,
  ROUTE_MANIFEST_FILE,
  type RouteManifest,
} from "./distFiles";

/** The section headings of R20.1, in order. */
const SECTION_HEADINGS: readonly string[] = ["How it works", "Courts we watch", "What an alert looks like", "Questions"];
/** D36: lower case, no trailing slash, no dot (D25). */
const CANONICAL_PATH: RegExp = /^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/;

/** Every route's full path, joining nested paths; an index route has its parent's path. */
function fullPaths(list: readonly RouteObject[], parent: string = ""): string[] {
  return list.flatMap((route: RouteObject) => {
    let path: string | undefined;
    if (route.index === true) path = parent === "" ? "/" : parent;
    else if (route.path !== undefined) {
      path = route.path.startsWith("/") ? route.path : `${parent.replace(/\/$/, "")}/${route.path}`;
    }
    const own: string[] = path === undefined ? [] : [path];
    return [...own, ...fullPaths(route.children ?? [], path ?? parent)];
  });
}

/** The router's concrete paths: every route with a path, without the Not Found catch-all. */
function routerPaths(): string[] {
  return [...new Set(fullPaths(routes).filter((path: string) => !path.includes("*")))].sort();
}

function text(element: Element | null): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function metaContent(document: Document, selector: string): string | null {
  return onlyAttribute(document, selector, "content");
}

/** The module scripts and stylesheets an HTML file loads, which must be the one entry for both pages (R30.2). */
function entryAssets(document: Document): { scripts: string[]; styles: string[] } {
  return {
    scripts: Array.from(document.querySelectorAll('script[type="module"][src]')).map(
      (script: Element) => script.getAttribute("src") ?? "",
    ),
    styles: Array.from(document.querySelectorAll('link[rel="stylesheet"][href]')).map(
      (link: Element) => link.getAttribute("href") ?? "",
    ),
  };
}

describe("R30.1 frontend/dist", () => {
  it(`holds index.html, app.html and the Route_Manifest (otherwise: ${BUILD_HINT})`, () => {
    const missing: string[] = ["index.html", "app.html", ROUTE_MANIFEST_FILE].filter(
      (file: string) => !distFileExists(file),
    );
    if (missing.length > 0) throw new Error(`frontend/dist lacks ${missing.join(", ")}: ${BUILD_HINT}`);
  });
});

describe("R30.1 index.html holds the prerendered Landing_Page", () => {
  it("holds the landing content inside #root: the one <h1>, the sections, the courts, the FAQ and both links", () => {
    const page: Document = readDistHtml("index.html");
    const root: Element | null = page.getElementById("root");
    expect(root).not.toBeNull();
    const h1s: Element[] = Array.from(page.querySelectorAll("h1"));
    expect(h1s.map(text)).toEqual([LANDING.promise]);
    expect(root?.contains(h1s[0] as Element)).toBe(true);
    const h2s: string[] = Array.from(root?.querySelectorAll("main h2") ?? []).map(text);
    expect(h2s).toEqual(SECTION_HEADINGS);
    const h3s: string[] = Array.from(root?.querySelectorAll("main h3") ?? []).map(text);
    const courtItems: string[] = Array.from(root?.querySelectorAll("#courts li") ?? []).map(text);
    expect(courtItems).toHaveLength(LANDING.courts.length);
    for (const court of LANDING.courts) expect(courtItems.some((item: string) => item.includes(court.name))).toBe(true);
    for (const entry of LANDING.faq) expect(h3s).toContain(entry.question);
    const hrefs: string[] = Array.from(root?.querySelectorAll("main a[href]") ?? []).map(
      (link: Element) => link.getAttribute("href") ?? "",
    );
    expect(hrefs).toEqual(expect.arrayContaining(["/sign-up", "/sign-in"]));
    expect(root?.querySelector("footer")).not.toBeNull();
  });

  it("has the landing title, description and canonical link once each", () => {
    const page: Document = readDistHtml("index.html");
    expect(Array.from(page.querySelectorAll("title")).map(text)).toEqual([LANDING.title]);
    expect(metaContent(page, 'meta[name="description"]')).toBe(LANDING.description);
    expect(onlyAttribute(page, 'link[rel="canonical"]', "href")).toBe(`${PROD_ORIGIN}/`);
  });

  it("has the Open Graph title, description, type and url of the page", () => {
    const page: Document = readDistHtml("index.html");
    expect(metaContent(page, 'meta[property="og:title"]')).toBe(LANDING.title);
    expect(metaContent(page, 'meta[property="og:description"]')).toBe(LANDING.description);
    expect(metaContent(page, 'meta[property="og:type"]')).toBe("website");
    expect(metaContent(page, 'meta[property="og:url"]')).toBe(`${PROD_ORIGIN}/`);
  });

  it("carries the WebSite and SoftwareApplication JSON-LD exactly as structuredData.ts defines them", () => {
    const blocks: unknown[] = jsonLdBlocks(readDistHtml("index.html")).map((block: string) => JSON.parse(block));
    expect(blocks).toHaveLength(2);
    expect(blocks).toEqual(expect.arrayContaining([WEBSITE, SOFTWARE_APPLICATION]));
  });

  it("is indexable: no robots noindex", () => {
    const robots: string[] = Array.from(readDistHtml("index.html").querySelectorAll('meta[name="robots"]')).map(
      (meta: Element) => meta.getAttribute("content") ?? "",
    );
    expect(robots.filter((content: string) => /noindex/i.test(content))).toEqual([]);
  });

  it("keeps the document language", () => {
    expect(readDistHtml("index.html").documentElement.getAttribute("lang")).toBe("en-GB");
  });
});

describe("S15 R1.4 index.html's footer holds the Coffee_Link", () => {
  it("has one anchor to the Coffee_URL, opening a new tab with noopener noreferrer, before the JS loads", () => {
    const footer: Element | null = readDistHtml("index.html").querySelector("footer");
    expect(footer).not.toBeNull();
    const links: Element[] = Array.from(footer?.querySelectorAll('a[href="https://buymeacoffee.com/courtping"]') ?? []);
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
  });
});

describe("S15 R7.6 index.html names no provider", () => {
  it("holds no Provider_Name in its visible text", () => {
    const page: Document = readDistHtml("index.html");
    const copy: HTMLElement = page.body.cloneNode(true) as HTMLElement;
    for (const hidden of Array.from(copy.querySelectorAll("script, style, template"))) hidden.remove();
    expect(text(copy)).not.toMatch(/better|clubspark|gll/i);
  });
});

describe("S18 R1.1, R5.1 privacy.html holds the prerendered privacy notice", () => {
  const canonical: string = `${PROD_ORIGIN}/privacy`;

  it("exists in dist (otherwise: " + BUILD_HINT + ")", () => {
    expect(distFileExists("privacy.html")).toBe(true);
  });

  it("has the notice's one <h1>, its <h2> sections inside #root, and the footer, before the JS loads", () => {
    const page: Document = readDistHtml("privacy.html");
    const root: Element | null = page.getElementById("root");
    expect(root).not.toBeNull();
    const h1s: Element[] = Array.from(page.querySelectorAll("h1"));
    expect(h1s.map(text)).toEqual([PRIVACY.title]);
    expect(root?.contains(h1s[0] as Element)).toBe(true);
    expect(Array.from(root?.querySelectorAll("main h2") ?? []).map(text)).toEqual(
      PRIVACY.sections.map((section) => section.heading),
    );
    expect(root?.querySelector("footer")).not.toBeNull();
  });

  it("has a title, a description and a canonical link once each, and the Open Graph url", () => {
    const page: Document = readDistHtml("privacy.html");
    expect(Array.from(page.querySelectorAll("title"))).toHaveLength(1);
    expect(text(page.querySelector("title")).length).toBeGreaterThan(0);
    expect(metaContent(page, 'meta[name="description"]') ?? "").not.toBe("");
    expect(onlyAttribute(page, 'link[rel="canonical"]', "href")).toBe(canonical);
    expect(metaContent(page, 'meta[property="og:url"]')).toBe(canonical);
  });

  it("is indexable: no robots noindex", () => {
    const robots: string[] = Array.from(readDistHtml("privacy.html").querySelectorAll('meta[name="robots"]')).map(
      (meta: Element) => meta.getAttribute("content") ?? "",
    );
    expect(robots.filter((content: string) => /noindex/i.test(content))).toEqual([]);
  });

  it("loads the same entry script and stylesheet as index.html", () => {
    expect(entryAssets(readDistHtml("privacy.html"))).toEqual(entryAssets(readDistHtml("index.html")));
  });
});

describe("S18 R5.4 index.html is unchanged by the privacy page", () => {
  it("keeps the landing title and description, and holds no notice heading", () => {
    const page: Document = readDistHtml("index.html");
    expect(Array.from(page.querySelectorAll("title")).map(text)).toEqual([LANDING.title]);
    expect(metaContent(page, 'meta[name="description"]')).toBe(LANDING.description);
    expect(Array.from(page.querySelectorAll("h1")).map(text)).not.toContain(PRIVACY.title);
  });
});

describe("R30.1 app.html is the App_Shell", () => {
  it("has robots noindex once", () => {
    expect(metaContent(readDistHtml("app.html"), 'meta[name="robots"]')).toBe("noindex");
  });

  it("has an empty #root, so the entry uses createRoot (R30.2), and no landing content", () => {
    const shell: Document = readDistHtml("app.html");
    const root: Element | null = shell.getElementById("root");
    expect(root).not.toBeNull();
    expect(root?.children).toHaveLength(0);
    expect(text(root)).toBe("");
    expect(shell.querySelectorAll("h1")).toHaveLength(0);
    expect(jsonLdBlocks(shell)).toEqual([]);
    expect(readDist("app.html")).not.toContain(LANDING.promise);
  });

  it("claims no canonical URL and keeps a title and the document language", () => {
    const shell: Document = readDistHtml("app.html");
    expect(shell.querySelectorAll('link[rel="canonical"]')).toHaveLength(0);
    expect(shell.querySelectorAll("title")).toHaveLength(1);
    expect(shell.documentElement.getAttribute("lang")).toBe("en-GB");
  });

  it("loads the same entry script and stylesheet as index.html, from /assets/ (R30.2)", () => {
    const landing = entryAssets(readDistHtml("index.html"));
    const shell = entryAssets(readDistHtml("app.html"));
    expect(landing.scripts).toHaveLength(1);
    expect(landing.scripts[0]).toMatch(/^\/assets\/[^/]+\.js$/);
    expect(landing.styles.length).toBeGreaterThan(0);
    for (const style of landing.styles) expect(style).toMatch(/^\/assets\/[^/]+\.css$/);
    expect(shell).toEqual(landing);
  });
});

describe("R30.7 the Route_Manifest", () => {
  it("has exactly the keys publicPages and appRoutes", () => {
    const json: unknown = readRouteManifestJson();
    expect(typeof json === "object" && json !== null ? Object.keys(json).sort() : json).toEqual([
      "appRoutes",
      "publicPages",
    ]);
  });

  it("lists the public pages / (index.html) and /privacy (privacy.html), and no other", () => {
    expect(readRouteManifest().publicPages).toEqual([
      { path: "/", file: "index.html" },
      { path: "/privacy", file: "privacy.html" },
    ]);
  });

  it("lists exactly the app routes defined in the router, once each", () => {
    const manifest: RouteManifest = readRouteManifest();
    const publicPaths: Set<string> = new Set(manifest.publicPages.map((page) => page.path));
    const expected: string[] = routerPaths().filter((path: string) => !publicPaths.has(path));
    expect([...manifest.appRoutes].sort()).toEqual(expected);
    expect(new Set(manifest.appRoutes).size).toBe(manifest.appRoutes.length);
  });

  it("covers every router path as either a public page or an app route", () => {
    const manifest: RouteManifest = readRouteManifest();
    const listed: string[] = [...manifest.publicPages.map((page) => page.path), ...manifest.appRoutes].sort();
    expect(listed).toEqual(routerPaths());
  });

  it("holds only canonical paths, and each public page's file exists in dist", () => {
    const manifest: RouteManifest = readRouteManifest();
    for (const path of [...manifest.publicPages.map((page) => page.path), ...manifest.appRoutes]) {
      expect(path).toMatch(CANONICAL_PATH);
    }
    for (const page of manifest.publicPages) {
      expect(page.file).toMatch(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*\.html$/);
      expect(distFileExists(page.file)).toBe(true);
    }
  });
});
