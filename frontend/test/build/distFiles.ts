// Reads what `npm run build -w frontend` wrote to frontend/dist, for the build-output tests (S10 R30). These tests
// belong to the `frontend-build` Jest project, which the verify `frontend-build` step runs straight after the build
// (your decision in task 15.1), so in verify they always see a fresh build. Run by hand without a build, every read
// fails with the command to run.
//
// The Route_Manifest's format is set here (task 15.1's contract for 15.2): `dist/route-manifest.json` holding
// exactly `publicPages` (each a canonical `path` and the `file` under dist/ that serves it) and `appRoutes` (every
// app route path, each served app.html). The routing function generator reads it at synthesis (R31.1); it isn't
// deployed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const DIST_DIR: string = join(__dirname, "..", "..", "dist");
export const ROUTE_MANIFEST_FILE: string = "route-manifest.json";
export const BUILD_HINT: string = "run npm run build -w frontend";
/** Canonical links and og:url use the prod origin on every stage (D36, Prod_Origin). */
export const PROD_ORIGIN: string = "https://courtping.net";

export interface PublicPage {
  readonly path: string;
  readonly file: string;
}

export interface RouteManifest {
  readonly publicPages: readonly PublicPage[];
  readonly appRoutes: readonly string[];
}

/** The text of `relativePath` under frontend/dist, or an error naming the build command when it's missing. */
export function readDist(relativePath: string): string {
  const file: string = join(DIST_DIR, relativePath);
  if (!existsSync(file)) throw new Error(`frontend/dist/${relativePath} is missing: ${BUILD_HINT}`);
  return readFileSync(file, "utf8");
}

export function distFileExists(relativePath: string): boolean {
  return existsSync(join(DIST_DIR, relativePath));
}

/** The built HTML file as a document, parsed by jsdom's DOMParser the way a browser or crawler would read it. */
export function readDistHtml(relativePath: string): Document {
  return new DOMParser().parseFromString(readDist(relativePath), "text/html");
}

/** The parsed Route_Manifest, unchecked: the tests check its shape. */
export function readRouteManifestJson(): unknown {
  return JSON.parse(readDist(ROUTE_MANIFEST_FILE)) as unknown;
}

function isPublicPage(value: unknown): value is PublicPage {
  if (typeof value !== "object" || value === null) return false;
  const page = value as Record<string, unknown>;
  return Object.keys(page).sort().join(",") === "file,path" && typeof page.path === "string" && typeof page.file === "string";
}

/** The Route_Manifest, failing with what is wrong when it doesn't have the format above. */
export function readRouteManifest(): RouteManifest {
  const json: unknown = readRouteManifestJson();
  if (typeof json !== "object" || json === null) throw new Error(`${ROUTE_MANIFEST_FILE} is not an object`);
  const manifest = json as Record<string, unknown>;
  const keys: string = Object.keys(manifest).sort().join(",");
  if (keys !== "appRoutes,publicPages") throw new Error(`${ROUTE_MANIFEST_FILE} has the keys ${keys}`);
  const { publicPages, appRoutes } = manifest;
  if (!Array.isArray(publicPages) || !publicPages.every(isPublicPage)) {
    throw new Error(`${ROUTE_MANIFEST_FILE} publicPages is not a list of { path, file }`);
  }
  if (!Array.isArray(appRoutes) || !appRoutes.every((route: unknown) => typeof route === "string")) {
    throw new Error(`${ROUTE_MANIFEST_FILE} appRoutes is not a list of paths`);
  }
  return { publicPages, appRoutes: appRoutes as string[] };
}

/** The value of the one element matching `selector`'s `attribute`; fails when there are none or several. */
export function onlyAttribute(document: Document, selector: string, attribute: string): string | null {
  const matches: Element[] = Array.from(document.querySelectorAll(selector));
  expect(matches.map((element: Element) => element.outerHTML)).toHaveLength(1);
  return (matches[0] as Element).getAttribute(attribute);
}

/** Every `<script type="application/ld+json">` block's text. */
export function jsonLdBlocks(document: Document): string[] {
  return Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map(
    (script: Element) => script.textContent ?? "",
  );
}
