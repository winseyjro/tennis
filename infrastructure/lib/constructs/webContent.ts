// Pure functions that build the site's content at synth time (S09 design "`webContent.ts` (pure functions)", D9,
// D12, D13). They hold no construct and no domain name: every name comes from StageConfig through the caller, so
// S06's R10.8 scan keeps the project domain in config.ts only, and the unit and property tests can run them alone.
import type { StageName } from "../config";

/** A prerendered page and the file that serves it, as `frontend/scripts/prerender.ts` writes it. */
export interface RoutePage {
  /** The canonical path: lower case, no `.`, no trailing slash. */
  readonly path: string;
  /** The HTML file in the Site_Dir, relative to its root. */
  readonly file: string;
}

/** `frontend/dist/route-manifest.json` (S10 R30.7): the public pages and the Spa's app routes. */
export interface RouteManifest {
  readonly publicPages: readonly RoutePage[];
  readonly appRoutes: readonly string[];
}

export interface RoutingOptions {
  /** The name every redirect points at, the stage's siteDomain. */
  readonly canonicalHost: string;
  /** Hosts that get a 301 to canonicalHost: ["www.<siteDomain>"] or []. Lower case. */
  readonly redirectHosts: readonly string[];
  /** S10's Route_Manifest (D37). Without it the function keeps S09's rewrite of every extensionless path. */
  readonly routeManifest?: RouteManifest;
}

// Canonical paths can be embedded in the function's source and compared after lower-casing only if they are already
// lower case; with no `.` they can't be mistaken for a file. Segments are what the Spa's route definitions use.
const ROUTE_PATH = /^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/;
const PAGE_FILE = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*\.html$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && [...keys].sort().every((key: string, i: number) => actual[i] === key);
}

function routePath(value: unknown, where: string): string {
  if (typeof value !== "string" || !ROUTE_PATH.test(value)) {
    throw new Error(`${where} must be a lower-case path starting with /, with no . and no trailing slash`);
  }
  return value;
}

/**
 * Checks a parsed Route_Manifest and returns a copy holding only its known fields.
 *
 * Every value ends up in the routing function's source, so anything outside the expected shape fails synthesis
 * rather than reaching the edge. A path listed twice is rejected, as its outcome would depend on list order.
 */
export function parseRouteManifest(value: unknown): RouteManifest {
  if (!isRecord(value) || !hasExactKeys(value, ["publicPages", "appRoutes"])) {
    throw new Error("the Route_Manifest must be an object with exactly publicPages and appRoutes");
  }
  const { publicPages, appRoutes } = value;
  if (!Array.isArray(publicPages) || !Array.isArray(appRoutes)) {
    throw new Error("the Route_Manifest's publicPages and appRoutes must be arrays");
  }
  const pages: RoutePage[] = publicPages.map((page: unknown, i: number): RoutePage => {
    if (!isRecord(page) || !hasExactKeys(page, ["path", "file"])) {
      throw new Error(`publicPages[${i}] must be an object with exactly path and file`);
    }
    const file = page["file"];
    if (typeof file !== "string" || !PAGE_FILE.test(file)) {
      throw new Error(`publicPages[${i}].file must be a lower-case .html file name`);
    }
    return { path: routePath(page["path"], `publicPages[${i}].path`), file };
  });
  const routes: string[] = appRoutes.map((route: unknown, i: number): string => routePath(route, `appRoutes[${i}]`));
  const seen = new Set<string>();
  for (const known of [...pages.map((page: RoutePage) => page.path), ...routes]) {
    if (seen.has(known)) throw new Error(`the Route_Manifest lists ${known} more than once`);
    seen.add(known);
  }
  return { publicPages: pages, appRoutes: routes };
}

/** CloudFront Functions' limit on a function's code (R31.6). */
const MAX_FUNCTION_BYTES = 10 * 1024;

// The 404 page is fixed text built into the function, so nothing from the request can reach it. No style or script:
// it carries no Content-Security-Policy <meta>, and it needs neither.
const NOT_FOUND_HTML = [
  "<!doctype html>",
  '<html lang="en-GB">',
  "<head>",
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  "<title>Page not found</title>",
  "</head>",
  "<body>",
  "<h1>Page not found</h1>",
  "<p>There's no page at this address.</p>",
  '<p><a href="/">Go to the home page</a></p>',
  "</body>",
  "</html>",
  "",
].join("\n");

/**
 * JavaScript source for a CloudFront Functions (cloudfront-js-2.0) viewer-request handler.
 *
 * Built as a string because `.gitignore` ignores `*.js`, and because the host names are config values injected at
 * synth (D9). The runtime has no modules, network or timers, so the source declares one global `handler` and uses
 * only ES5-style syntax that the runtime accepts. The `www` redirect keeps the path and drops the query string:
 * rebuilding a query string from CloudFront's parsed object is fiddly, and nothing links to `www` with one.
 *
 * With a Route_Manifest the function routes as S10's D37 instead (see searchRoutingFunctionCode).
 */
export function routingFunctionCode({ canonicalHost, redirectHosts, routeManifest }: RoutingOptions): string {
  if (routeManifest !== undefined) return searchRoutingFunctionCode(canonicalHost, redirectHosts, routeManifest);
  return [
    `var CANONICAL_HOST = ${JSON.stringify(canonicalHost)};`,
    `var REDIRECT_HOSTS = ${JSON.stringify(redirectHosts)};`,
    "function handler(event) {",
    "  var request = event.request;",
    // A request with no host header is treated as a non-redirect host rather than throwing (R7.5).
    "  var host = request.headers.host ? request.headers.host.value.toLowerCase() : '';",
    "  if (REDIRECT_HOSTS.indexOf(host) !== -1) {",
    "    return { statusCode: 301, statusDescription: 'Moved Permanently',",
    "      headers: { location: { value: 'https://' + CANONICAL_HOST + request.uri } } };",
    "  }",
    // Only the last segment decides: /.well-known/x is a deep link, /assets/x.css a file whose 404 must stay a 404.
    "  var last = request.uri.substring(request.uri.lastIndexOf('/') + 1);",
    "  if (last.indexOf('.') === -1) request.uri = '/index.html';",
    "  return request;",
    "}",
  ].join("\n");
}

/**
 * S10's routing function (D36, D37, R31.1, R31.2), in this order: S09's `www` redirect; a last segment holding a `.`
 * passes through; a manifest path is rewritten to its file (`/app.html` for an app route); a trailing-slash or
 * upper-case variant of a manifest path gets a 301 to it; anything else gets a real 404.
 *
 * The manifest is checked again here because its paths are embedded in the source. They go in as JSON, which is
 * valid JavaScript, and are looked up with hasOwnProperty so a path can never match an inherited property.
 */
function searchRoutingFunctionCode(
  canonicalHost: string,
  redirectHosts: readonly string[],
  routeManifest: RouteManifest,
): string {
  const manifest = parseRouteManifest(routeManifest);
  const routes: Record<string, string> = {};
  for (const page of manifest.publicPages) routes[page.path] = `/${page.file}`;
  for (const route of manifest.appRoutes) routes[route] = "/app.html";

  const code = [
    `var CANONICAL_HOST = ${JSON.stringify(canonicalHost)};`,
    `var REDIRECT_HOSTS = ${JSON.stringify(redirectHosts)};`,
    `var ROUTES = ${JSON.stringify(routes)};`,
    `var NOT_FOUND = ${JSON.stringify(NOT_FOUND_HTML)};`,
    "function known(path) { return Object.prototype.hasOwnProperty.call(ROUTES, path); }",
    "function redirect(target) {",
    "  return { statusCode: 301, statusDescription: 'Moved Permanently',",
    "    headers: { location: { value: 'https://' + CANONICAL_HOST + target } } };",
    "}",
    // Values are joined as CloudFront passes them, as AWS's own query-string examples do. A repeated parameter
    // arrives once with a multiValue list holding every value.
    "function query(querystring) {",
    "  var parts = [];",
    "  var names = Object.keys(querystring || {});",
    "  for (var i = 0; i < names.length; i++) {",
    "    var entry = querystring[names[i]];",
    "    var values = entry.multiValue ? entry.multiValue : [entry];",
    "    for (var j = 0; j < values.length; j++) parts.push(names[i] + '=' + values[j].value);",
    "  }",
    "  return parts.length ? '?' + parts.join('&') : '';",
    "}",
    "function handler(event) {",
    "  var request = event.request;",
    "  var uri = request.uri;",
    // A request with no host header is treated as a non-redirect host rather than throwing (S09 R7.5).
    "  var host = request.headers.host ? request.headers.host.value.toLowerCase() : '';",
    // S09's redirect, unchanged (R31.2): path as received, query string dropped.
    "  if (REDIRECT_HOSTS.indexOf(host) !== -1) return redirect(uri);",
    // Only the last segment decides: /assets/x.css is a file whose 404 stays S3's; /.well-known/x is not a file.
    "  if (uri.substring(uri.lastIndexOf('/') + 1).indexOf('.') !== -1) return request;",
    "  if (known(uri)) {",
    "    request.uri = ROUTES[uri];",
    "    return request;",
    "  }",
    // One address per page (D36): /Home and /home/ point at /home, keeping the query string a link may carry.
    "  var path = uri.toLowerCase().replace(/\\/+$/, '') || '/';",
    "  if (known(path)) return redirect(path + query(request.querystring));",
    "  return { statusCode: 404, statusDescription: 'Not Found',",
    "    headers: { 'content-type': { value: 'text/html; charset=utf-8' }, 'cache-control': { value: 'no-cache' } },",
    "    body: { encoding: 'text', data: NOT_FOUND } };",
    "}",
  ].join("\n");
  // Fails synthesis rather than the deploy, which would reject the function (R31.6).
  if (Buffer.byteLength(code, "utf8") >= MAX_FUNCTION_BYTES) {
    throw new Error(`the routing function is ${Buffer.byteLength(code, "utf8")} bytes; CloudFront allows 10 KB`);
  }
  return code;
}

export interface CspOptions {
  /** The API's origin, a deploy-time token in the stack (PreferencesApi.apiEndpoint). */
  readonly apiOrigin: string;
  /** The user pool's region, for https://cognito-idp.<region>.amazonaws.com. */
  readonly region: string;
}

const cognitoOrigin = (region: string): string => `https://cognito-idp.${region}.amazonaws.com`;

/**
 * SHA-256 hashes of the two fixed <style> blocks React Aria injects at run time (S10 D43): usePress's
 * `touch-action` rule on `[data-react-aria-pressable]`, and usePreventScroll's `overscroll-behavior` rule on iOS.
 * A static site has one fixed policy, so a nonce can't work; hashes allow exactly these texts and nothing else.
 * cspStyleHashes.test.ts recomputes them from the installed react-aria, so an upgrade that changes either text
 * fails a test before it reaches the site.
 */
const REACT_ARIA_STYLE_HASHES: readonly string[] = [
  "'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o='",
  "'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='",
];

/**
 * The Content-Security-Policy value for the <meta> tag (D12).
 *
 * connect-src names the stage's exact API origin rather than an execute-api wildcard, so injected script can't reach
 * any other API in the region. A <meta> CSP can't carry frame-ancestors; the managed security-headers policy's
 * X-Frame-Options covers framing instead. style-src has no separate style-src-elem, so its hashes cover <style>
 * elements, and without 'unsafe-hashes' they never allow a style attribute.
 */
export function contentSecurityPolicy({ apiOrigin, region }: CspOptions): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    ["style-src 'self'", ...REACT_ARIA_STYLE_HASHES].join(" "),
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin} ${cognitoOrigin(region)}`,
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

const CSP_PLACEHOLDER = "{{CONTENT_SECURITY_POLICY}}";

/**
 * Replaces the single {{CONTENT_SECURITY_POLICY}} placeholder in the template with the policy, attribute-escaped.
 *
 * Throws on zero or several placeholders so a broken template fails synthesis instead of shipping a page without a
 * policy (R9.7). Only `&` and `"` are escaped because the placeholder sits in a double-quoted attribute; a CDK token
 * contains neither, so it passes through and CloudFormation resolves it at deploy time (R10.4).
 */
export function renderIndexHtml(template: string, policy: string): string {
  const parts = template.split(CSP_PLACEHOLDER);
  if (parts.length !== 2) throw new Error(`index.html must hold ${CSP_PLACEHOLDER} exactly once`);
  return parts.join(policy.replaceAll("&", "&amp;").replaceAll('"', "&quot;"));
}

/**
 * The stage's robots.txt body (S10 R31.5, D38).
 *
 * Prod allows everything, app routes included, so crawlers can fetch app.html and see its noindex; a Disallow would
 * hide that tag and leave the URLs indexable from links. Dev keeps every crawler out. No sitemap while the site has
 * one public page.
 */
export function robotsTxt(stage: StageName): string {
  return stage === "prod" ? "User-agent: *\nAllow: /\n" : "User-agent: *\nDisallow: /\n";
}

export interface SiteConfig {
  readonly apiUrl: string;
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  readonly region: string;
}

/**
 * The config.json body: exactly these four public values (D13).
 *
 * Copies field by field rather than spreading, so an extra property on the argument can never reach the public file.
 */
export function siteConfig(values: SiteConfig): SiteConfig {
  return {
    apiUrl: values.apiUrl,
    userPoolId: values.userPoolId,
    userPoolClientId: values.userPoolClientId,
    region: values.region,
  };
}
