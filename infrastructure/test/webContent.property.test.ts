// Property tests for the site content functions: S09 design "Correctness Properties" (Properties 1–3), D9, D12.
// webContent.test.ts pins named examples; this file covers generated inputs.
//
// The routing function's source runs in an empty `node:vm` context, as CloudFront Functions run it: no require, no
// module scope, only the global `handler` it declares. Events are shaped like cloudfront-js-2.0 viewer-request
// events. Host names are in the reserved `.test` zone, never the project domain, so S06's R10.8 scan over lib/ stays
// meaningful.
//
// Oracles are plain string checks over the generated data: each URI arbitrary records, as it builds the URI, whether
// the last segment holds a `.`, so the expected result never comes from re-running the implementation's logic.
// fast-check 5's fc.record builds null-prototype objects, so events and expected values are built separately as plain
// literals from the generated tuples.
//
// fast-check 5 has no default export; infrastructure/jest.config.mjs transpiles it to CommonJS, so use the namespace
// import.
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as fc from "fast-check";
import {
  contentSecurityPolicy,
  renderIndexHtml,
  routingFunctionCode,
  type RoutingOptions,
} from "../lib/constructs/webContent";

const RUNS = 100;

// ---------------------------------------------------------------------------------------------------------------
// Shared: the vm-loaded handler, CloudFront-shaped events and the generators Properties 1 and 2 draw from.
// ---------------------------------------------------------------------------------------------------------------

interface CfValue {
  readonly value: string;
}

type CfMap = Record<string, CfValue>;

interface ViewerRequest {
  method: string;
  uri: string;
  querystring: CfMap;
  headers: CfMap;
  cookies: CfMap;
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

type Entries = readonly (readonly [string, string])[];

/** A fresh plain object of CloudFront `{ value }` entries; called once for the event and once for the expectation. */
function cfMap(entries: Entries): CfMap {
  return Object.fromEntries(
    entries.map(([name, value]: readonly [string, string]): [string, CfValue] => [name, { value }]),
  );
}

/** The parts of a viewer request besides the URI and host, as generated tuples. */
interface RequestParts {
  readonly method: string;
  readonly querystring: Entries;
  readonly headers: Entries;
  readonly cookies: Entries;
}

/** The request fields as a plain literal, with the `host` header added when there is one. */
function requestFields(parts: RequestParts, uri: string, host: string | undefined): ViewerRequest {
  const headers: CfMap = cfMap(parts.headers);
  if (host !== undefined) headers["host"] = { value: host };
  return {
    method: parts.method,
    uri,
    querystring: cfMap(parts.querystring),
    headers,
    cookies: cfMap(parts.cookies),
  };
}

function viewerRequest(parts: RequestParts, uri: string, host: string | undefined): ViewerRequestEvent {
  return {
    version: "1.0",
    context: { eventType: "viewer-request" },
    viewer: { ip: "192.0.2.1" },
    request: requestFields(parts, uri, host),
  };
}

// RFC 3986 path characters (unreserved and sub-delims, `:`, `@`, `%`) without `.` and `/`; `.` is added on purpose
// below so every segment's dot status is known.
const PATH_CHARS: readonly string[] = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_~!$&'()*+,;=:@%",
];

const noDotText: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(...PATH_CHARS), maxLength: 8 });
const anyText: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(...PATH_CHARS, "."), maxLength: 8 });

interface Segment {
  readonly text: string;
  readonly hasDot: boolean;
}

/** A path segment with no `.` (possibly empty, giving `//`), or one with at least one `.` anywhere in it. */
const segmentArb: fc.Arbitrary<Segment> = fc.oneof(
  noDotText.map((text: string): Segment => ({ text, hasDot: false })),
  fc
    .tuple(anyText, anyText)
    .map(([before, after]: [string, string]): Segment => ({ text: `${before}.${after}`, hasDot: true })),
);

interface GeneratedUri {
  readonly uri: string;
  /** Whether the text after the last `/` has no `.`, known from how the URI was built. */
  readonly extensionless: boolean;
}

/** URIs starting with `/`: zero to five segments, each with or without a `.`, and an optional trailing slash. */
const uriArb: fc.Arbitrary<GeneratedUri> = fc
  .tuple(fc.array(segmentArb, { maxLength: 5 }), fc.boolean())
  .map(([segments, trailingSlash]: [Segment[], boolean]): GeneratedUri => {
    const path = `/${segments.map((segment: Segment): string => segment.text).join("/")}`;
    const last: Segment | undefined = segments.at(-1);
    if (last === undefined) return { uri: "/", extensionless: true };
    if (trailingSlash) return { uri: `${path}/`, extensionless: true };
    return { uri: path, extensionless: !last.hasDot };
  });

/** A lower-case DNS name of one to three labels in the reserved `.test` zone. */
const dnsNameArb: fc.Arbitrary<string> = fc
  .array(fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?$/), { minLength: 1, maxLength: 3 })
  .map((labels: string[]): string => `${labels.join(".")}.test`);

/** A stage's routing options: a canonical host with its `www` name listed (prod-like), or none listed (dev-like). */
const routingOptionsArb: fc.Arbitrary<RoutingOptions> = fc
  .tuple(dnsNameArb, fc.boolean())
  .map(([canonicalHost, withWww]: [string, boolean]): RoutingOptions => ({
    canonicalHost,
    redirectHosts: withWww ? [`www.${canonicalHost}`] : [],
  }));

const entriesArb = (name: fc.Arbitrary<string>, value: fc.Arbitrary<string>): fc.Arbitrary<Entries> =>
  fc.uniqueArray(fc.tuple(name, value), {
    maxLength: 4,
    selector: (entry: [string, string]): string => entry[0],
  });

const pathText: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(...PATH_CHARS), maxLength: 12 });

/** Method, query string, headers (never `host`, which each property sets itself) and cookies. */
const requestPartsArb: fc.Arbitrary<RequestParts> = fc
  .tuple(
    fc.constantFrom("GET", "HEAD", "OPTIONS"),
    entriesArb(fc.stringMatching(/^[A-Za-z0-9_-]{1,10}$/), pathText),
    entriesArb(
      fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/).filter((name: string): boolean => name !== "host"),
      fc.string({ maxLength: 20 }),
    ),
    entriesArb(fc.stringMatching(/^[A-Za-z0-9_]{1,10}$/), pathText),
  )
  .map(
    ([method, querystring, headers, cookies]: [string, Entries, Entries, Entries]): RequestParts => ({
      method,
      querystring,
      headers,
      cookies,
    }),
  );

// ---------------------------------------------------------------------------------------------------------------
// Feature: 09-web-hosting, Property 1: Paths with no file extension serve `index.html`; every other path passes through
// **Validates: Requirements 7.2, 7.3, 7.9**
//
// The host is never a redirect host for the drawn options: the canonical host, the `www` name when it isn't listed,
// or another `.test` name, each in mixed case so a handler that compared case-sensitively, or rewrote the header,
// would show up. The trailing-slash and empty-segment cases make the last segment empty, which has no `.`.
// ---------------------------------------------------------------------------------------------------------------

interface Property1Case {
  readonly options: RoutingOptions;
  readonly host: string;
  readonly uri: GeneratedUri;
  readonly parts: RequestParts;
}

const nonRedirectHostArb = (options: RoutingOptions): fc.Arbitrary<string> => {
  const candidates: fc.Arbitrary<string>[] = [fc.constant(options.canonicalHost), dnsNameArb];
  const www = `www.${options.canonicalHost}`;
  if (!options.redirectHosts.includes(www)) candidates.push(fc.constant(www));
  return fc
    .mixedCase(fc.oneof(...candidates))
    .filter((host: string): boolean => !options.redirectHosts.includes(host.toLowerCase()));
};

const property1CaseArb: fc.Arbitrary<Property1Case> = routingOptionsArb.chain(
  (options: RoutingOptions): fc.Arbitrary<Property1Case> =>
    fc
      .tuple(nonRedirectHostArb(options), uriArb, requestPartsArb)
      .map(
        ([host, uri, parts]: [string, GeneratedUri, RequestParts]): Property1Case => ({ options, host, uri, parts }),
      ),
);

describe("Property 1 / R7.2 / R7.3 / R7.9 the deep-link rewrite", () => {
  it("sets the URI to /index.html exactly when the last segment has no `.`, and changes no other field", async () => {
    await fc.assert(
      fc.property(property1CaseArb, ({ options, host, uri, parts }: Property1Case): void => {
        const result: unknown = loadHandler(options)(viewerRequest(parts, uri.uri, host));
        const expectedUri: string = uri.extensionless ? "/index.html" : uri.uri;
        expect(result).toStrictEqual(requestFields(parts, expectedUri, host));
      }),
      { numRuns: RUNS },
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Feature: 09-web-hosting, Property 2: Only the listed hosts are redirected, to the canonical host with the same path
// **Validates: Requirements 7.4, 7.5, 7.10**
//
// Each case records how its host was built (a listed host, another host, or none), so the oracle never re-runs the
// handler's lookup. Listed hosts are drawn from the list and put in mixed case; other hosts are `.test` names or the
// `www` name, in mixed case and filtered out of the list; a missing host has no `host` header at all (R7.5). Lists of
// zero hosts make every case a non-redirect one (R7.10's empty list). A non-redirect result must be exactly the
// request Property 1 describes, which also shows a missing header doesn't throw. The handler builds its 301 inside
// the vm context, whose Object differs from this realm's, so the result is copied with structuredClone (which keeps
// undefined-valued keys) before the strict comparison: an extra `body` key, even undefined, fails the case.
// ---------------------------------------------------------------------------------------------------------------

type HostKind = "listed" | "other" | "missing";

interface Property2Case {
  readonly options: RoutingOptions;
  readonly kind: HostKind;
  readonly host: string | undefined;
  readonly uri: GeneratedUri;
  readonly parts: RequestParts;
}

/** A canonical host and zero to two distinct lower-case redirect hosts: its `www` name or other `.test` names. */
const redirectOptionsArb: fc.Arbitrary<RoutingOptions> = dnsNameArb.chain(
  (canonicalHost: string): fc.Arbitrary<RoutingOptions> =>
    fc
      .uniqueArray(fc.oneof(fc.constant(`www.${canonicalHost}`), dnsNameArb), { maxLength: 2 })
      .map((redirectHosts: string[]): RoutingOptions => ({ canonicalHost, redirectHosts })),
);

const hostCaseArb = (options: RoutingOptions): fc.Arbitrary<readonly [HostKind, string | undefined]> => {
  const other = fc
    .mixedCase(fc.oneof(fc.constant(options.canonicalHost), fc.constant(`www.${options.canonicalHost}`), dnsNameArb))
    .filter((host: string): boolean => !options.redirectHosts.includes(host.toLowerCase()))
    .map((host: string): readonly [HostKind, string] => ["other", host]);
  const missing = fc.constant<readonly [HostKind, undefined]>(["missing", undefined]);
  if (options.redirectHosts.length === 0) return fc.oneof(other, missing);
  const listed = fc
    .mixedCase(fc.constantFrom(...options.redirectHosts))
    .map((host: string): readonly [HostKind, string] => ["listed", host]);
  return fc.oneof(listed, other, missing);
};

const property2CaseArb: fc.Arbitrary<Property2Case> = redirectOptionsArb.chain(
  (options: RoutingOptions): fc.Arbitrary<Property2Case> =>
    fc
      .tuple(hostCaseArb(options), uriArb, requestPartsArb)
      .map(
        ([[kind, host], uri, parts]: [readonly [HostKind, string | undefined], GeneratedUri, RequestParts]) => ({
          options,
          kind,
          host,
          uri,
          parts,
        }),
      ),
);

describe("Property 2 / R7.4 / R7.5 / R7.10 the www redirect", () => {
  it("returns a 301 to https://<canonical host><uri> exactly when the lower-cased host is listed", async () => {
    await fc.assert(
      fc.property(property2CaseArb, ({ options, kind, host, uri, parts }: Property2Case): void => {
        const result: unknown = structuredClone(loadHandler(options)(viewerRequest(parts, uri.uri, host)));
        if (kind === "listed") {
          expect(result).toStrictEqual({
            statusCode: 301,
            statusDescription: "Moved Permanently",
            headers: { location: { value: `https://${options.canonicalHost}${uri.uri}` } },
          });
        } else {
          const expectedUri: string = uri.extensionless ? "/index.html" : uri.uri;
          expect(result).toStrictEqual(requestFields(parts, expectedUri, host));
        }
      }),
      { numRuns: RUNS },
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Feature: 09-web-hosting, Property 3: The rendered page carries exactly the expected CSP
// **Validates: Requirements 10.2, 10.3, 10.4, 10.5**
//
// The template is S09's test/fixtures/site/index.html, so a change to it that broke the placeholder or added a
// second CSP shows up here. API origins are of three kinds, recorded with each case: execute-api origins as the stack
// produces them, CDK-token-shaped strings (`${Token[...]}`, what PreferencesApi.apiEndpoint is at synth), and `.test`
// origins holding `&` or `"` among entity-like text (`amp;`, `quot;`), so a wrong escape or unescape order shows up.
// The expected CSP is written out here as a literal, never taken from contentSecurityPolicy. The oracle unescapes the
// `content` attribute (`&quot;` first, then `&amp;`, the inverse of escaping `&` first) and compares; it also checks
// every raw `&` starts an entity, since an implementation that left `&` unescaped would still unescape to the same
// string. Plain and token origins hold neither character, so their `content` must equal the CSP as it is (R10.4).
// ---------------------------------------------------------------------------------------------------------------

const SITE_TEMPLATE: string = readFileSync(path.resolve(__dirname, "fixtures", "site", "index.html"), "utf8");
const PLACEHOLDER = "{{CONTENT_SECURITY_POLICY}}";

type OriginKind = "api" | "token" | "escaped";

interface Property3Case {
  readonly kind: OriginKind;
  readonly apiOrigin: string;
  readonly region: string;
}

const regionArb: fc.Arbitrary<string> = fc.stringMatching(/^[a-z]{2}-[a-z]+-[1-9]$/);

const dnsLabelArb: fc.Arbitrary<string> = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?$/);

const apiOriginArb: fc.Arbitrary<readonly [OriginKind, string]> = fc
  .tuple(dnsLabelArb, regionArb)
  .map(([label, region]: [string, string]): readonly [OriginKind, string] => [
    "api",
    `https://${label}.execute-api.${region}.amazonaws.com`,
  ]);

const tokenOriginArb: fc.Arbitrary<readonly [OriginKind, string]> = fc
  .tuple(fc.stringMatching(/^[A-Za-z][A-Za-z0-9.]{0,20}$/), fc.nat())
  .map(([name, id]: [string, number]): readonly [OriginKind, string] => ["token", `\${Token[${name}.${String(id)}]}`]);

const entityText: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(..."&\"ampquot;x-"), maxLength: 10 });

const escapedOriginArb: fc.Arbitrary<readonly [OriginKind, string]> = fc
  .tuple(entityText, fc.constantFrom("&", '"'), entityText)
  .map(([before, special, after]: [string, string, string]): readonly [OriginKind, string] => [
    "escaped",
    `https://${before}${special}${after}.test`,
  ]);

const property3CaseArb: fc.Arbitrary<Property3Case> = fc
  .tuple(fc.oneof(apiOriginArb, tokenOriginArb, escapedOriginArb), regionArb)
  .map(([[kind, apiOrigin], region]: [readonly [OriginKind, string], string]): Property3Case => ({
    kind,
    apiOrigin,
    region,
  }));

/** D12's ten directives for this origin and region, written out; style-src gains S10 D43's two React Aria hashes. */
const expectedCsp = (apiOrigin: string, region: string): string =>
  "default-src 'self'; script-src 'self'; style-src 'self' " +
  "'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=' 'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='; " +
  "img-src 'self' data:; font-src 'self'; " +
  `connect-src 'self' ${apiOrigin} https://cognito-idp.${region}.amazonaws.com; ` +
  "base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests";

const CSP_META_START = /<meta\b[^>]*\bhttp-equiv\s*=\s*"?Content-Security-Policy\b/gi;
const CSP_META = /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/;
const EMPTY_CSP_META = '<meta http-equiv="Content-Security-Policy" content="" />';

describe("Property 3 / R10.2 / R10.3 / R10.4 / R10.5 the rendered CSP", () => {
  it("renders one CSP <meta> whose unescaped content is the expected CSP, and the rest of the page is the template", async () => {
    await fc.assert(
      fc.property(property3CaseArb, ({ kind, apiOrigin, region }: Property3Case): void => {
        const rendered: string = renderIndexHtml(SITE_TEMPLATE, contentSecurityPolicy({ apiOrigin, region }));
        const expected: string = expectedCsp(apiOrigin, region);

        expect(rendered.match(CSP_META_START)).toHaveLength(1);
        const content: string | undefined = CSP_META.exec(rendered)?.[1];
        if (content === undefined) throw new Error("no CSP <meta> with a double-quoted content attribute");

        expect(content).not.toMatch(/&(?!amp;|quot;)/);
        expect(content.replaceAll("&quot;", '"').replaceAll("&amp;", "&")).toBe(expected);
        if (kind !== "escaped") expect(content).toBe(expected);

        expect(rendered.replace(CSP_META, EMPTY_CSP_META)).toBe(SITE_TEMPLATE.split(PLACEHOLDER).join(""));
      }),
      { numRuns: RUNS },
    );
  });
});
