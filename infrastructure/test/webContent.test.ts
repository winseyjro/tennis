// Unit tests for the site content functions: S09 Requirements 7.1–7.5, 9.5–9.7 and 10.1–10.4 (design "`webContent.ts`
// (pure functions)", "Key Functions with Formal Specifications", "Content-Security-Policy (D12)", "`config.json`",
// the site template, D9, D12, D13). Properties 1–3 over generated inputs are in webContent.property.test.ts.
//
// The routing function's source runs in an empty `node:vm` context, as CloudFront Functions run it: no require, no
// module scope, only the global `handler` it declares. Events are shaped like cloudfront-js-2.0 viewer-request
// events. Host names are in the reserved `.test` zone, never the project domain, so S06's R10.8 scan over lib/ stays
// meaningful: a lib/ file that hard-coded these names would fail here, and one that hard-coded the real domain would
// fail the scan.
//
// Expected values are written from the requirements and the design, not read from the implementation.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { Token } from "aws-cdk-lib";
import {
  contentSecurityPolicy,
  renderIndexHtml,
  routingFunctionCode,
  siteConfig,
  type RoutingOptions,
  type SiteConfig,
} from "../lib/constructs/webContent";

const SITE_DIRECTORY: string = path.resolve(__dirname, "fixtures", "site");
const PLACEHOLDER = "{{CONTENT_SECURITY_POLICY}}";

const CANONICAL_HOST = "site.test";
const WWW_HOST = "www.site.test";
/** A prod-like stage: the apex with a listed www name. */
const WITH_REDIRECT: RoutingOptions = { canonicalHost: CANONICAL_HOST, redirectHosts: [WWW_HOST] };
/** A dev-like stage: no redirect hosts. */
const NO_REDIRECT: RoutingOptions = { canonicalHost: "dev.site.test", redirectHosts: [] };

interface CfValue {
  readonly value: string;
}

interface ViewerRequest {
  method: string;
  uri: string;
  querystring: Record<string, CfValue>;
  headers: Record<string, CfValue>;
  cookies: Record<string, CfValue>;
}

interface ViewerRequestEvent {
  readonly version: "1.0";
  readonly context: { readonly eventType: "viewer-request" };
  readonly viewer: { readonly ip: string };
  readonly request: ViewerRequest;
}

type Handler = (event: ViewerRequestEvent) => unknown;

/** Runs the generated source in an empty context and returns the global `handler` it declares. */
function loadHandler(options: RoutingOptions): Handler {
  const context = vm.createContext({});
  vm.runInContext(routingFunctionCode(options), context);
  const handler: unknown = (context as Record<string, unknown>)["handler"];
  if (typeof handler !== "function") throw new Error("routingFunctionCode defined no global handler");
  return handler as Handler;
}

/** A viewer-request event with a query string, a header besides host and a cookie, so "unchanged" means something. */
function viewerRequest(uri: string, host: string | undefined): ViewerRequestEvent {
  const headers: Record<string, CfValue> = { accept: { value: "text/html" } };
  if (host !== undefined) headers["host"] = { value: host };
  return {
    version: "1.0",
    context: { eventType: "viewer-request" },
    viewer: { ip: "192.0.2.1" },
    request: {
      method: "GET",
      uri,
      querystring: { x: { value: "1" } },
      headers,
      cookies: { session: { value: "abc" } },
    },
  };
}

describe("R7.1 routingFunctionCode builds a self-contained cloudfront-js-2.0 handler", () => {
  it.each([
    ["with redirect hosts", WITH_REDIRECT],
    ["without redirect hosts", NO_REDIRECT],
  ])("compiles in an empty vm context and defines a global handler (%s)", (_name: string, options: RoutingOptions) => {
    const context = vm.createContext({});
    vm.runInContext(routingFunctionCode(options), context);
    expect(typeof (context as Record<string, unknown>)["handler"]).toBe("function");
  });

  it.each(["import", "require", "fetch", "setTimeout", "setInterval"])("holds no %s", (word: string) => {
    for (const options of [WITH_REDIRECT, NO_REDIRECT]) {
      expect(routingFunctionCode(options)).not.toMatch(new RegExp(`\\b${word}\\b`));
    }
  });

  it("is under 10 KB", () => {
    for (const options of [WITH_REDIRECT, NO_REDIRECT]) {
      expect(Buffer.byteLength(routingFunctionCode(options), "utf8")).toBeLessThan(10 * 1024);
    }
  });
});

describe("R7.2 an extensionless path becomes /index.html", () => {
  it.each(["/", "/preferences", "/a/b/", "/.well-known/x"])(
    "rewrites %s and leaves method, query string, headers and cookies unchanged",
    (uri: string) => {
      const event = viewerRequest(uri, CANONICAL_HOST);
      const before: ViewerRequest = structuredClone(event.request);
      expect(loadHandler(WITH_REDIRECT)(event)).toEqual({ ...before, uri: "/index.html" });
    },
  );
});

describe("R7.3 a path with a file extension passes through", () => {
  it.each(["/assets/x.css", "/config.json", "/.well-known/security.txt"])(
    "returns the request for %s unchanged",
    (uri: string) => {
      const event = viewerRequest(uri, CANONICAL_HOST);
      const before: ViewerRequest = structuredClone(event.request);
      expect(loadHandler(WITH_REDIRECT)(event)).toEqual(before);
    },
  );
});

describe("R7.4 a listed host gets a 301 to the canonical host", () => {
  it.each([WWW_HOST, "WWW.site.test"])(
    "redirects host %s with the path kept, the query string dropped and no body",
    (host: string) => {
      const result = loadHandler(WITH_REDIRECT)(viewerRequest("/preferences/some/link", host));
      expect(result).toEqual({
        statusCode: 301,
        statusDescription: "Moved Permanently",
        headers: { location: { value: "https://site.test/preferences/some/link" } },
      });
      expect(result).not.toHaveProperty("body");
    },
  );

  it("doesn't redirect the www host when it isn't listed", () => {
    const event = viewerRequest("/preferences", "www.dev.site.test");
    const before: ViewerRequest = structuredClone(event.request);
    expect(loadHandler(NO_REDIRECT)(event)).toEqual({ ...before, uri: "/index.html" });
  });
});

describe("R7.5 a request with no host header", () => {
  it("is handled as a non-redirect host without throwing", () => {
    const handler = loadHandler(WITH_REDIRECT);
    const event = viewerRequest("/preferences", undefined);
    const before: ViewerRequest = structuredClone(event.request);
    let result: unknown;
    expect(() => {
      result = handler(event);
    }).not.toThrow();
    expect(result).toEqual({ ...before, uri: "/index.html" });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// S10 R31.1, R31.2 and R31.6: the search routing function (S10 design D36, D37, D42). Property 11 over generated
// manifests and paths is in webContent.routing.property.test.ts.
//
// The Route_Manifest is the format the frontend build writes (frontend/test/build/distFiles.ts); ROUTE_MANIFEST
// copies today's frontend/dist/route-manifest.json. RoutingOptions gains an optional `routeManifest` (task 18.3):
// given, the function routes as D37; absent, it keeps S09's R7.2 rewrite, so the S09 cases above stay as they are.
// The manifest shape is declared here and the options are passed as a variable, so this file compiles before and
// after 18.3 exports its own type.
//
// The contract these cases pin for 18.3:
// - A listed host gets S09's 301 first, for every path: `https://<canonicalHost><uri as received>`, query string
//   dropped, no body (R31.2). So `www.` + `/Home` takes two hops, and the first drops the query string.
// - A last segment holding a `.` returns the request unchanged.
// - A public page's path becomes `/<file>`; an app route becomes `/app.html`; every other request field is kept.
// - A known-path variant: the URI lower-cased, with every trailing `/` removed (an empty result is `/`), equals a
//   manifest path but the URI isn't that path. Answer: 301 "Moved Permanently", `location` =
//   `https://<canonicalHost><canonical path>`, plus `?` and the query string rebuilt from `querystring` (each entry
//   as `name=value`, in order, a `multiValue` entry once per value) when there is one, and no body.
// - Anything else: 404 "Not Found", `content-type: text/html; charset=utf-8`, `cache-control: no-cache`, and a body
//   `{ encoding: "text", data }`: a small HTML page titled "Page not found" with a link to `/` and no script. The
//   body is the same for every path, so nothing from the request is reflected into it.
// ---------------------------------------------------------------------------------------------------------------

interface ManifestPage {
  readonly path: string;
  readonly file: string;
}

interface RouteManifestShape {
  readonly publicPages: readonly ManifestPage[];
  readonly appRoutes: readonly string[];
}

type SearchRoutingOptions = RoutingOptions & { readonly routeManifest: RouteManifestShape };

const APP_ROUTES: readonly string[] = [
  "/account",
  "/alerts",
  "/confirm",
  "/forgot-password",
  "/history",
  "/home",
  "/reset-password",
  "/setup",
  "/sign-in",
  "/sign-up",
];

const ROUTE_MANIFEST: RouteManifestShape = {
  publicPages: [{ path: "/", file: "index.html" }],
  appRoutes: APP_ROUTES,
};

const SEARCH_WITH_REDIRECT: SearchRoutingOptions = { ...WITH_REDIRECT, routeManifest: ROUTE_MANIFEST };
const SEARCH_NO_REDIRECT: SearchRoutingOptions = { ...NO_REDIRECT, routeManifest: ROUTE_MANIFEST };

/** A viewer request with the given query string entries in place of viewerRequest's `x=1`. */
function withQuery(uri: string, querystring: ViewerRequest["querystring"]): ViewerRequestEvent {
  const event = viewerRequest(uri, CANONICAL_HOST);
  return { ...event, request: { ...event.request, querystring } };
}

const NOT_FOUND_HEADERS = {
  "content-type": { value: "text/html; charset=utf-8" },
  "cache-control": { value: "no-cache" },
};

/** The handler's result copied into this realm, so toStrictEqual compares plain objects. */
function run(options: RoutingOptions, event: ViewerRequestEvent): unknown {
  return structuredClone(loadHandler(options)(event));
}

/** The 404 page's HTML, after checking the response around it. */
function notFoundBody(result: unknown): string {
  expect(result).toStrictEqual({
    statusCode: 404,
    statusDescription: "Not Found",
    headers: NOT_FOUND_HEADERS,
    body: { encoding: "text", data: expect.any(String) as unknown },
  });
  return (result as { body: { data: string } }).body.data;
}

describe("S10 R31.6 routingFunctionCode with a Route_Manifest", () => {
  it.each([
    ["with redirect hosts", SEARCH_WITH_REDIRECT],
    ["without redirect hosts", SEARCH_NO_REDIRECT],
  ])("compiles in an empty vm context, holds no module or timer word and is under 10 KB (%s)", (_name, options) => {
    const code = routingFunctionCode(options);
    const context = vm.createContext({});
    vm.runInContext(code, context);
    expect(typeof (context as Record<string, unknown>)["handler"]).toBe("function");
    for (const word of ["import", "require", "fetch", "setTimeout", "setInterval"]) {
      expect(code).not.toMatch(new RegExp(`\\b${word}\\b`));
    }
    expect(Buffer.byteLength(code, "utf8")).toBeLessThan(10 * 1024);
  });

  it("embeds the manifest, so a different manifest gives different code", () => {
    const other: SearchRoutingOptions = {
      ...WITH_REDIRECT,
      routeManifest: { ...ROUTE_MANIFEST, appRoutes: [...APP_ROUTES, "/extra"] },
    };
    expect(routingFunctionCode(other)).not.toBe(routingFunctionCode(SEARCH_WITH_REDIRECT));
  });
});

describe("S10 R31.1 public pages and app routes", () => {
  it("rewrites / to /index.html and leaves method, query string, headers and cookies unchanged", () => {
    const event = viewerRequest("/", CANONICAL_HOST);
    const before: ViewerRequest = structuredClone(event.request);
    expect(loadHandler(SEARCH_WITH_REDIRECT)(event)).toEqual({ ...before, uri: "/index.html" });
  });

  it("rewrites a public page to its own file", () => {
    const options: SearchRoutingOptions = {
      ...WITH_REDIRECT,
      routeManifest: { ...ROUTE_MANIFEST, publicPages: [...ROUTE_MANIFEST.publicPages, { path: "/about", file: "about.html" }] },
    };
    const event = viewerRequest("/about", CANONICAL_HOST);
    const before: ViewerRequest = structuredClone(event.request);
    expect(loadHandler(options)(event)).toEqual({ ...before, uri: "/about.html" });
  });

  it.each(APP_ROUTES)("rewrites the app route %s to /app.html and changes nothing else", (route: string) => {
    const event = viewerRequest(route, CANONICAL_HOST);
    const before: ViewerRequest = structuredClone(event.request);
    expect(loadHandler(SEARCH_WITH_REDIRECT)(event)).toEqual({ ...before, uri: "/app.html" });
  });

  it("routes a request with no host header the same way, without throwing", () => {
    const event = viewerRequest("/home", undefined);
    const before: ViewerRequest = structuredClone(event.request);
    expect(loadHandler(SEARCH_WITH_REDIRECT)(event)).toEqual({ ...before, uri: "/app.html" });
  });
});

describe("S10 R31.1 a path whose last segment holds a dot passes through", () => {
  it.each([
    "/assets/x.css",
    "/config.json",
    "/robots.txt",
    "/index.html",
    "/app.html",
    "/Home.html",
    "/.well-known/security.txt",
  ])("returns the request for %s unchanged", (uri: string) => {
    const event = viewerRequest(uri, CANONICAL_HOST);
    const before: ViewerRequest = structuredClone(event.request);
    expect(loadHandler(SEARCH_WITH_REDIRECT)(event)).toEqual(before);
  });
});

describe("S10 R31.1 a trailing-slash or upper-case variant of a known path", () => {
  it.each([
    ["/home/", "/home"],
    ["/Home", "/home"],
    ["/HOME/", "/home"],
    ["/home//", "/home"],
    ["/Sign-In", "/sign-in"],
    ["/alerts/", "/alerts"],
  ])("answers %s with a 301 to %s on the canonical host, keeping the query string, with no body", (uri, path) => {
    expect(run(SEARCH_WITH_REDIRECT, viewerRequest(uri, CANONICAL_HOST))).toStrictEqual({
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: { location: { value: `https://site.test${path}?x=1` } },
    });
  });

  it("uses the stage's canonical host and adds no ? when there is no query string", () => {
    const event = viewerRequest("/home/", "dev.site.test");
    event.request.querystring = {};
    expect(run(SEARCH_NO_REDIRECT, event)).toStrictEqual({
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: { location: { value: "https://dev.site.test/home" } },
    });
  });

  it("keeps several query parameters in order, and every value of a repeated one", () => {
    const event = withQuery("/Home", {
      pause: { value: "1" },
      t: { value: "a", multiValue: [{ value: "a" }, { value: "b" }] } as CfValue,
      utm_source: { value: "email" },
    });
    expect(run(SEARCH_WITH_REDIRECT, event)).toStrictEqual({
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: { location: { value: "https://site.test/home?pause=1&t=a&t=b&utm_source=email" } },
    });
  });
});

describe("S10 R31.1 every other path is a real 404", () => {
  it.each(["/no-such-page", "/preferences", "/home/x", "/a/b/", "/.well-known/x", "/sign"])(
    "answers %s with a 404 holding a small Page not found page that links to / and has no script",
    (uri: string) => {
      const html = notFoundBody(run(SEARCH_WITH_REDIRECT, viewerRequest(uri, CANONICAL_HOST)));
      expect(html).toMatch(/^<!doctype html>/i);
      expect(html).toContain("<title>Page not found</title>");
      expect(html).toMatch(/<a [^>]*href="\/"/);
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/\son[a-z]+\s*=/i);
      expect(html).not.toMatch(/javascript:/i);
      expect(Buffer.byteLength(html, "utf8")).toBeLessThan(2048);
    },
  );

  it("sends the same body whatever the path, so nothing from the request is reflected", () => {
    const first = notFoundBody(run(SEARCH_WITH_REDIRECT, viewerRequest("/no-such-page", CANONICAL_HOST)));
    const second = notFoundBody(run(SEARCH_NO_REDIRECT, viewerRequest("/%3Cb%3Ehi", "dev.site.test")));
    expect(second).toBe(first);
  });
});

describe("S10 R31.2 the www redirect is unchanged with a Route_Manifest", () => {
  it.each([
    [WWW_HOST, "/preferences/some/link"],
    ["WWW.site.test", "/home"],
    [WWW_HOST, "/Home/"],
    [WWW_HOST, "/no-such-page"],
    [WWW_HOST, "/assets/x.css"],
  ])("redirects host %s and path %s as S09 does: path as received, query string dropped, no body", (host, uri) => {
    expect(run(SEARCH_WITH_REDIRECT, viewerRequest(uri, host))).toStrictEqual({
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: { location: { value: `https://site.test${uri}` } },
    });
  });

  it("doesn't redirect the www host when it isn't listed: it routes the path instead", () => {
    const event = viewerRequest("/home", "www.dev.site.test");
    const before: ViewerRequest = structuredClone(event.request);
    expect(loadHandler(SEARCH_NO_REDIRECT)(event)).toEqual({ ...before, uri: "/app.html" });
  });
});

describe("R10.1 and R10.2 contentSecurityPolicy", () => {
  it("returns the ten directives in order, with connect-src naming the site, the API and Cognito in the region", () => {
    expect(
      contentSecurityPolicy({ apiOrigin: "https://abc123.execute-api.eu-central-1.amazonaws.com", region: "eu-central-1" }),
    ).toBe(
      // S10 D43: style-src also allows React Aria's two injected <style> blocks by hash (cspStyleHashes.test.ts).
      "default-src 'self'; script-src 'self'; style-src 'self' " +
      "'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=' 'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='; " +
      "img-src 'self' data:; font-src 'self'; " +
      "connect-src 'self' https://abc123.execute-api.eu-central-1.amazonaws.com " +
      "https://cognito-idp.eu-central-1.amazonaws.com; " +
      "base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests",
    );
  });
});

describe("R10.4 a CDK token as the API origin", () => {
  it("passes through contentSecurityPolicy and renderIndexHtml unchanged, so CDK resolves it at deploy time", () => {
    const apiOrigin: string = Token.asString({ "Fn::GetAtt": ["Api", "ApiEndpoint"] });
    const policy = contentSecurityPolicy({ apiOrigin, region: "eu-west-2" });
    expect(policy.split("; ")).toContain(
      `connect-src 'self' ${apiOrigin} https://cognito-idp.eu-west-2.amazonaws.com`,
    );
    const html = renderIndexHtml(`<meta content="${PLACEHOLDER}" />`, policy);
    expect(html).toBe(`<meta content="${policy}" />`);
    expect(html).toContain(apiOrigin);
    expect(Token.isUnresolved(html)).toBe(true);
  });
});

describe("R9.6 the site template", () => {
  it("holds the placeholder once, as the content of a CSP <meta> directly after <meta charset>", () => {
    const template = readFileSync(path.join(SITE_DIRECTORY, "index.html"), "utf8");
    expect(template.split(PLACEHOLDER)).toHaveLength(2);
    expect(template).toMatch(
      /<meta charset="utf-8" \/>\s*<meta http-equiv="Content-Security-Policy" content="\{\{CONTENT_SECURITY_POLICY\}\}" \/>/,
    );
  });

  it("renders with the policy in place of the placeholder and nothing else changed", () => {
    const template = readFileSync(path.join(SITE_DIRECTORY, "index.html"), "utf8");
    const policy = contentSecurityPolicy({
      apiOrigin: "https://abc123.execute-api.eu-west-2.amazonaws.com",
      region: "eu-west-2",
    });
    const [before, after] = template.split(PLACEHOLDER);
    expect(renderIndexHtml(template, policy)).toBe(`${before ?? ""}${policy}${after ?? ""}`);
  });

  it("sits next to assets/placeholder.css", () => {
    expect(existsSync(path.join(SITE_DIRECTORY, "assets", "placeholder.css"))).toBe(true);
  });
});

describe("R9.7 a template without exactly one placeholder", () => {
  it.each([
    ["zero", "<html><head></head></html>"],
    ["two", `<meta content="${PLACEHOLDER}" /><meta content="${PLACEHOLDER}" />`],
  ])("throws naming the placeholder (%s placeholders)", (_count: string, template: string) => {
    expect(() => renderIndexHtml(template, "default-src 'self'")).toThrow(PLACEHOLDER);
  });
});

describe("R10.3 renderIndexHtml escapes the policy for a double-quoted attribute", () => {
  it('writes & as &amp; and " as &quot;, and changes nothing else', () => {
    expect(renderIndexHtml(`<p>a & b</p><meta content="${PLACEHOLDER}" />`, `x&y"z'w`)).toBe(
      `<p>a & b</p><meta content="x&amp;y&quot;z'w" />`,
    );
  });
});

describe("R9.5 siteConfig", () => {
  const values: SiteConfig = {
    apiUrl: "https://abc123.execute-api.eu-west-2.amazonaws.com",
    userPoolId: "eu-west-2_Example1",
    userPoolClientId: "exampleclientid",
    region: "eu-west-2",
  };

  it("returns exactly apiUrl, userPoolId, userPoolClientId and region, in that order, whatever the input order", () => {
    const reordered: SiteConfig = {
      region: values.region,
      userPoolClientId: values.userPoolClientId,
      userPoolId: values.userPoolId,
      apiUrl: values.apiUrl,
    };
    const result = siteConfig(reordered);
    expect(Object.keys(result)).toEqual(["apiUrl", "userPoolId", "userPoolClientId", "region"]);
    expect(result).toEqual(values);
  });

  it("drops any extra field, so config.json can't grow one by accident", () => {
    const withExtra = { ...values, secret: "not public" } as SiteConfig;
    expect(Object.keys(siteConfig(withExtra))).toEqual(["apiUrl", "userPoolId", "userPoolClientId", "region"]);
  });
});
