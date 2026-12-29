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

const SITE_DIRECTORY: string = path.resolve(__dirname, "..", "site");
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

describe("R10.1 and R10.2 contentSecurityPolicy", () => {
  it("returns the ten directives in order, with connect-src naming the site, the API and Cognito in the region", () => {
    expect(
      contentSecurityPolicy({ apiOrigin: "https://abc123.execute-api.eu-central-1.amazonaws.com", region: "eu-central-1" }),
    ).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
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
