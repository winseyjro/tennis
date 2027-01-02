// The prerender step of `npm run build -w frontend`, run by tsx after `vite build` (S10 R30.1, R30.7, design D35).
// From the dist/index.html Vite wrote, it makes:
// - app.html, the App_Shell: the same entry script and stylesheets, an empty #root and robots noindex;
// - one HTML file per public page: the page rendered with `prerender` from react-dom/static into #root, and its head
//   data (title, description, canonical link, Open Graph tags) from its route's handle. Its JSON-LD is part of the
//   page itself;
// - route-manifest.json, read by the routing function generator at synthesis (R31.1) and never deployed: the public
//   pages with their files, and every other concrete router path as an app route.
//
// Run with NODE_ENV=production, so React renders as the shipped bundle does. Any surprise in Vite's output (no title,
// no empty #root) fails the build rather than writing a page without its content.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prerender } from "react-dom/static";
import type { RouteObject } from "react-router";
import { PUBLIC_PAGES, publicPageElement, publicPageHead, type PublicPage } from "../src/app/publicPage";
import { LANDING } from "../src/content/landing";
import type { RouteHandle } from "../src/app/routeHandle";
import { loadLazyMatches } from "../src/app/loadLazyMatches";
import { routes } from "../src/app/routes";

const DIST_DIR: string = join(__dirname, "..", "dist");
const TEMPLATE_FILE: string = "index.html";
const APP_SHELL_FILE: string = "app.html";
const ROUTE_MANIFEST_FILE: string = "route-manifest.json";
const TITLE: RegExp = /<title>[^<]*<\/title>/g;
const EMPTY_ROOT: string = '<div id="root"></div>';
/** Added by vite.config.ts's build-only plugin; every page copies it from the template (R24.1). */
const CSP_PLACEHOLDER: string = "{{CONTENT_SECURITY_POLICY}}";
const CSP_META: string = `<meta http-equiv="Content-Security-Policy" content="${CSP_PLACEHOLDER}" />`;
/** The link-preview image (R20.3), a 1200 × 630 PNG from public/assets/; absolute on the prod origin (D32). */
const OG_IMAGE_PATH: string = "/assets/og-image.v1.png";
const OG_IMAGE_SIZE: { readonly width: number; readonly height: number } = { width: 1200, height: 630 };
/** D36: lower case, no trailing slash, no dot (D25). */
const CANONICAL_PATH: RegExp = /^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/;

interface RouteManifest {
  readonly publicPages: readonly PublicPage[];
  readonly appRoutes: readonly string[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** `html` with its one match of `pattern` replaced; fails when Vite's output has none or several. */
function replaceOnce(html: string, pattern: string | RegExp, replacement: string, what: string): string {
  const count: number =
    typeof pattern === "string" ? html.split(pattern).length - 1 : (html.match(pattern) ?? []).length;
  if (count !== 1) throw new Error(`dist/${TEMPLATE_FILE} has ${count} ${what}, expected 1`);
  return html.replace(pattern, () => replacement);
}

/** The template with one title, followed by `tags`. */
function withHead(template: string, title: string, tags: readonly string[]): string {
  const head: string = [`<title>${escapeHtml(title)}</title>`, ...tags].join("\n  ");
  return replaceOnce(template, TITLE, head, "<title> elements");
}

function publicPageTags(path: string, head: RouteHandle): string[] {
  const { title, description, canonical } = head;
  if (description === undefined || canonical === undefined) {
    throw new Error(`the public page ${path} needs a description and a canonical URL in its route's handle`);
  }
  const meta = (attribute: "name" | "property", key: string, content: string): string =>
    `<meta ${attribute}="${key}" content="${escapeHtml(content)}" />`;
  return [
    meta("name", "description", description),
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    meta("property", "og:type", "website"),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    meta("property", "og:url", canonical),
    // The canonical URL is on the prod origin, so the image URL is too.
    meta("property", "og:image", new URL(OG_IMAGE_PATH, canonical).href),
    meta("property", "og:image:type", "image/png"),
    meta("property", "og:image:width", String(OG_IMAGE_SIZE.width)),
    meta("property", "og:image:height", String(OG_IMAGE_SIZE.height)),
    meta("property", "og:image:alt", `The CourtPing tennis ball and "${LANDING.promise}"`),
    // Twitter and X read the og:* tags for the rest.
    meta("name", "twitter:card", "summary_large_image"),
  ];
}

async function renderPublicPage(template: string, page: PublicPage): Promise<string> {
  await loadLazyMatches(routes, page.path);
  const { prelude } = await prerender(publicPageElement(page.path));
  const markup: string = await new Response(prelude).text();
  const head: RouteHandle = publicPageHead(page.path);
  return replaceOnce(withHead(template, head.title, publicPageTags(page.path, head)), EMPTY_ROOT, `<div id="root">${markup}</div>`, "empty #root elements");
}

/** Every route's full path, joining nested paths; an index route has its parent's path. */
function routePaths(list: readonly RouteObject[], parent: string = "/"): string[] {
  return list.flatMap((route: RouteObject) => {
    let path: string | undefined;
    if (route.index === true) path = parent;
    else if (route.path !== undefined) {
      path = route.path.startsWith("/") ? route.path : `${parent === "/" ? "" : parent}/${route.path}`;
    }
    return [...(path === undefined ? [] : [path]), ...routePaths(route.children ?? [], path ?? parent)];
  });
}

function routeManifest(): RouteManifest {
  // The Not Found catch-all isn't a path anyone links to; the routing function answers unknown paths with a 404.
  const paths: string[] = [...new Set(routePaths(routes).filter((path: string) => !path.includes("*")))].sort();
  const wrong: string[] = paths.filter((path: string) => !CANONICAL_PATH.test(path));
  if (wrong.length > 0) throw new Error(`router paths that aren't canonical (D36): ${wrong.join(", ")}`);
  const publicPaths: Set<string> = new Set(PUBLIC_PAGES.map((page: PublicPage) => page.path));
  const unrouted: string[] = [...publicPaths].filter((path: string) => !paths.includes(path));
  if (unrouted.length > 0) throw new Error(`public pages with no route: ${unrouted.join(", ")}`);
  return { publicPages: PUBLIC_PAGES, appRoutes: paths.filter((path: string) => !publicPaths.has(path)) };
}

async function main(): Promise<void> {
  const template: string = readFileSync(join(DIST_DIR, TEMPLATE_FILE), "utf8");
  replaceOnce(template, EMPTY_ROOT, EMPTY_ROOT, "empty #root elements");
  replaceOnce(template, CSP_PLACEHOLDER, CSP_PLACEHOLDER, "CSP placeholders");
  replaceOnce(template, CSP_META, CSP_META, "CSP <meta> elements");
  if (!existsSync(join(DIST_DIR, OG_IMAGE_PATH))) throw new Error(`dist${OG_IMAGE_PATH} is missing`);
  // From the template before any page overwrites it, so app.html loads exactly the entry index.html does (R30.2).
  writeFileSync(
    join(DIST_DIR, APP_SHELL_FILE),
    withHead(template, "CourtPing", ['<meta name="robots" content="noindex" />']),
  );
  for (const page of PUBLIC_PAGES) {
    writeFileSync(join(DIST_DIR, page.file), await renderPublicPage(template, page));
  }
  const manifest: RouteManifest = routeManifest();
  writeFileSync(join(DIST_DIR, ROUTE_MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(
    `prerender: ${[...PUBLIC_PAGES.map((page: PublicPage) => page.file), APP_SHELL_FILE, ROUTE_MANIFEST_FILE].join(", ")} ` +
    `(${manifest.appRoutes.length} app routes)\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`prerender failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
