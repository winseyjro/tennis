// Pure functions that build the site's content at synth time (S09 design "`webContent.ts` (pure functions)", D9,
// D12, D13). They hold no construct and no domain name: every name comes from StageConfig through the caller, so
// S06's R10.8 scan keeps the project domain in config.ts only, and the unit and property tests can run them alone.

export interface RoutingOptions {
  /** The name every redirect points at, the stage's siteDomain. */
  readonly canonicalHost: string;
  /** Hosts that get a 301 to canonicalHost: ["www.<siteDomain>"] or []. Lower case. */
  readonly redirectHosts: readonly string[];
}

/**
 * JavaScript source for a CloudFront Functions (cloudfront-js-2.0) viewer-request handler.
 *
 * Built as a string because `.gitignore` ignores `*.js`, and because the host names are config values injected at
 * synth (D9). The runtime has no modules, network or timers, so the source declares one global `handler` and uses
 * only ES5-style syntax that the runtime accepts. The `www` redirect keeps the path and drops the query string:
 * rebuilding a query string from CloudFront's parsed object is fiddly, and nothing links to `www` with one.
 */
export function routingFunctionCode({ canonicalHost, redirectHosts }: RoutingOptions): string {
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

export interface CspOptions {
  /** The API's origin, a deploy-time token in the stack (PreferencesApi.apiEndpoint). */
  readonly apiOrigin: string;
  /** The user pool's region, for https://cognito-idp.<region>.amazonaws.com. */
  readonly region: string;
}

const cognitoOrigin = (region: string): string => `https://cognito-idp.${region}.amazonaws.com`;

/**
 * The Content-Security-Policy value for the <meta> tag (D12).
 *
 * connect-src names the stage's exact API origin rather than an execute-api wildcard, so injected script can't reach
 * any other API in the region. A <meta> CSP can't carry frame-ancestors; the managed security-headers policy's
 * X-Frame-Options covers framing instead.
 */
export function contentSecurityPolicy({ apiOrigin, region }: CspOptions): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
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
