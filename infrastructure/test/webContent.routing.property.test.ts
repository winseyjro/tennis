// Property 11 for the search routing function: S10 Requirements 31.1–31.3 (design D36, D37, D42). The named examples
// and the contract for task 18.3 are in webContent.test.ts's `S10` blocks; S09's Properties 1–3 stay in
// webContent.property.test.ts, which covers the function without a Route_Manifest.
//
// The routing function's source runs in an empty `node:vm` context, as CloudFront Functions run it: no require, no
// module scope, only the global `handler` it declares. Events are shaped like cloudfront-js-2.0 viewer-request
// events. Host names are in the reserved `.test` zone, never the project domain, so S06's R10.8 scan over lib/ stays
// meaningful.
//
// Each case records how its path and host were built, and the oracle reads only that record. Manifests are generated
// as the build writes them: `/` served by `index.html`, other public pages and app routes as distinct lower-case
// paths with no trailing slash. Paths are of five kinds: a public page, an app route, a variant of a manifest path
// (mixed case and zero to two trailing slashes, never the path itself), a path whose last segment holds a `.`, and
// any other path. The last kind is drawn from S09's URI generator and filtered by R31.1's definition of a variant
// (lower-cased, trailing slashes removed, `/` when empty), so it never holds a known path. The handler builds its
// responses inside the vm context, whose Object differs from this realm's, so results are copied with structuredClone
// (which keeps undefined-valued keys) before the strict comparison.
//
// fast-check 5 has no default export; infrastructure/jest.config.mjs transpiles it to CommonJS, so use the namespace
// import.
import vm from "node:vm";
import * as fc from "fast-check";
import { routingFunctionCode, type RoutingOptions } from "../lib/constructs/webContent";

const RUNS = 100;

// ---------------------------------------------------------------------------------------------------------------
// Shared: the vm-loaded handler and CloudFront-shaped events, as in webContent.property.test.ts.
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

interface ManifestPage {
  readonly path: string;
  readonly file: string;
}

/** The Route_Manifest the frontend build writes (frontend/test/build/distFiles.ts). */
interface RouteManifestShape {
  readonly publicPages: readonly ManifestPage[];
  readonly appRoutes: readonly string[];
}

/** S09's options plus the manifest; passed as a variable so this compiles before and after task 18.3. */
type SearchRoutingOptions = RoutingOptions & { readonly routeManifest: RouteManifestShape };

function loadHandler(options: RoutingOptions): Handler {
  const context = vm.createContext({});
  vm.runInContext(routingFunctionCode(options), context);
  const handler: unknown = (context as Record<string, unknown>)["handler"];
  if (typeof handler !== "function") throw new Error("routingFunctionCode defined no global handler");
  return handler as Handler;
}

type Entries = readonly (readonly [string, string])[];

function cfMap(entries: Entries): CfMap {
  return Object.fromEntries(
    entries.map(([name, value]: readonly [string, string]): [string, CfValue] => [name, { value }]),
  );
}

interface RequestParts {
  readonly method: string;
  readonly querystring: Entries;
  readonly headers: Entries;
  readonly cookies: Entries;
}

function requestFields(parts: RequestParts, uri: string, host: string | undefined): ViewerRequest {
  const headers: CfMap = cfMap(parts.headers);
  if (host !== undefined) headers["host"] = { value: host };
  return { method: parts.method, uri, querystring: cfMap(parts.querystring), headers, cookies: cfMap(parts.cookies) };
}

function viewerRequest(parts: RequestParts, uri: string, host: string | undefined): ViewerRequestEvent {
  return {
    version: "1.0",
    context: { eventType: "viewer-request" },
    viewer: { ip: "192.0.2.1" },
    request: requestFields(parts, uri, host),
  };
}

const entriesArb = (name: fc.Arbitrary<string>, value: fc.Arbitrary<string>): fc.Arbitrary<Entries> =>
  fc.uniqueArray(fc.tuple(name, value), { maxLength: 4, selector: (entry: [string, string]): string => entry[0] });

// Query values use only RFC 3986 unreserved characters, which read the same encoded or not, so the expected
// `location` doesn't depend on how 18.3 escapes them. Query names never start with a digit: a JS object lists
// integer-like keys (`0`) before the others, so the entries' order couldn't be read back from `querystring` (task
// 18.3, your decision).
const requestPartsArb: fc.Arbitrary<RequestParts> = fc
  .tuple(
    fc.constantFrom("GET", "HEAD", "OPTIONS"),
    entriesArb(fc.stringMatching(/^[A-Za-z_-][A-Za-z0-9_-]{0,9}$/), fc.stringMatching(/^[A-Za-z0-9._~-]{1,10}$/)),
    entriesArb(
      fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/).filter((name: string): boolean => name !== "host"),
      fc.string({ maxLength: 20 }),
    ),
    entriesArb(fc.stringMatching(/^[A-Za-z0-9_]{1,10}$/), fc.stringMatching(/^[A-Za-z0-9._~-]{0,10}$/)),
  )
  .map(([method, querystring, headers, cookies]: [string, Entries, Entries, Entries]): RequestParts => ({
    method,
    querystring,
    headers,
    cookies,
  }));

// ---------------------------------------------------------------------------------------------------------------
// Generators: hosts and options (as S09's Property 2), manifests and the five kinds of path.
// ---------------------------------------------------------------------------------------------------------------

const dnsNameArb: fc.Arbitrary<string> = fc
  .array(fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?$/), { minLength: 1, maxLength: 3 })
  .map((labels: string[]): string => `${labels.join(".")}.test`);

/** A lower-case canonical route segment, as the Spa's route definitions use. */
const routeSegmentArb: fc.Arbitrary<string> = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,8}[a-z0-9])?$/);

const routePathArb: fc.Arbitrary<string> = fc
  .array(routeSegmentArb, { minLength: 1, maxLength: 3 })
  .map((segments: string[]): string => `/${segments.join("/")}`);

/** `/` → index.html, plus distinct paths each made a public page (served by `<path>.html`) or an app route. */
const manifestArb: fc.Arbitrary<RouteManifestShape> = fc
  .uniqueArray(fc.tuple(routePathArb, fc.boolean()), {
    maxLength: 8,
    selector: (entry: [string, boolean]): string => entry[0],
  })
  .map((entries: [string, boolean][]): RouteManifestShape => ({
    publicPages: [
      { path: "/", file: "index.html" },
      ...entries
        .filter(([, isPublic]: [string, boolean]): boolean => isPublic)
        .map(([path]: [string, boolean]): ManifestPage => ({ path, file: `${path.slice(1)}.html` })),
    ],
    appRoutes: entries.filter(([, isPublic]: [string, boolean]): boolean => !isPublic).map(([path]) => path),
  }));

const optionsArb: fc.Arbitrary<SearchRoutingOptions> = fc
  .tuple(dnsNameArb, fc.boolean(), manifestArb)
  .map(([canonicalHost, withWww, routeManifest]: [string, boolean, RouteManifestShape]): SearchRoutingOptions => ({
    canonicalHost,
    redirectHosts: withWww ? [`www.${canonicalHost}`] : [],
    routeManifest,
  }));

type HostKind = "listed" | "other" | "missing";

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

/** What R31.1 says the path gets, recorded as the path is built. */
type PathOutcome =
  | { readonly kind: "rewrite"; readonly uri: string }
  | { readonly kind: "unchanged" }
  | { readonly kind: "canonical"; readonly path: string }
  | { readonly kind: "notFound" };

interface PathCase {
  readonly uri: string;
  readonly outcome: PathOutcome;
}

// RFC 3986 path characters without `.` and `/`, in both cases, as in S09's Property 1.
const PATH_CHARS: readonly string[] = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_~!$&'()*+,;=:@%",
];
const noDotText: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(...PATH_CHARS), maxLength: 8 });
const anyText: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(...PATH_CHARS, "."), maxLength: 8 });
const dottedText: fc.Arbitrary<string> = fc
  .tuple(anyText, anyText)
  .map(([before, after]: [string, string]): string => `${before}.${after}`);

/** Zero to three leading segments of any text, then a last segment with a `.` in it. */
const dottedUriArb: fc.Arbitrary<string> = fc
  .tuple(fc.array(fc.oneof(noDotText, dottedText), { maxLength: 3 }), dottedText)
  .map(([segments, last]: [string[], string]): string => `/${[...segments, last].join("/")}`);

/** A path whose last segment has no `.`: zero to five segments, an optional trailing slash. */
const extensionlessUriArb: fc.Arbitrary<string> = fc
  .tuple(fc.array(fc.oneof(noDotText, dottedText), { maxLength: 4 }), noDotText, fc.boolean())
  .map(([segments, last, trailingSlash]: [string[], string, boolean]): string => {
    const path = `/${[...segments, last].join("/")}`;
    return trailingSlash ? `${path}/` : path;
  });

/** R31.1's variant key: lower case, trailing slashes removed, `/` when nothing is left. */
const variantKey = (uri: string): string => uri.toLowerCase().replace(/\/+$/, "") || "/";

const pathCaseArb = (manifest: RouteManifestShape): fc.Arbitrary<PathCase> => {
  const known: string[] = [...manifest.publicPages.map((page: ManifestPage): string => page.path), ...manifest.appRoutes];
  const kinds: fc.Arbitrary<PathCase>[] = [
    fc.constantFrom(...manifest.publicPages).map(
      (page: ManifestPage): PathCase => ({ uri: page.path, outcome: { kind: "rewrite", uri: `/${page.file}` } }),
    ),
    fc
      .tuple(fc.constantFrom(...known), fc.integer({ min: 0, max: 2 }))
      .chain(([path, slashes]: [string, number]): fc.Arbitrary<PathCase> =>
        fc.mixedCase(fc.constant(`${path}${"/".repeat(slashes)}`)).map(
          (uri: string): PathCase => ({ uri, outcome: { kind: "canonical", path } }),
        ),
      )
      .filter((pathCase: PathCase): boolean => !known.includes(pathCase.uri)),
    dottedUriArb.map((uri: string): PathCase => ({ uri, outcome: { kind: "unchanged" } })),
    extensionlessUriArb
      .filter((uri: string): boolean => !known.includes(variantKey(uri)))
      .map((uri: string): PathCase => ({ uri, outcome: { kind: "notFound" } })),
  ];
  if (manifest.appRoutes.length > 0) {
    kinds.push(
      fc.constantFrom(...manifest.appRoutes).map(
        (route: string): PathCase => ({ uri: route, outcome: { kind: "rewrite", uri: "/app.html" } }),
      ),
    );
  }
  return fc.oneof(...kinds);
};

interface Property11Case {
  readonly options: SearchRoutingOptions;
  readonly hostKind: HostKind;
  readonly host: string | undefined;
  readonly path: PathCase;
  readonly parts: RequestParts;
}

const property11CaseArb: fc.Arbitrary<Property11Case> = optionsArb.chain(
  (options: SearchRoutingOptions): fc.Arbitrary<Property11Case> =>
    fc
      .tuple(hostCaseArb(options), pathCaseArb(options.routeManifest), requestPartsArb)
      .map(([[hostKind, host], path, parts]: [readonly [HostKind, string | undefined], PathCase, RequestParts]) => ({
        options,
        hostKind,
        host,
        path,
        parts,
      })),
);

/** `?a=1&b=2` from the generated entries, or nothing when there are none. */
const queryText = (entries: Entries): string =>
  entries.length === 0 ? "" : `?${entries.map(([name, value]: readonly [string, string]) => `${name}=${value}`).join("&")}`;

const redirect = (location: string): unknown => ({
  statusCode: 301,
  statusDescription: "Moved Permanently",
  headers: { location: { value: location } },
});

// A path no generated manifest can hold (`_` is outside the route alphabet), giving the 404 every other must equal.
const REFERENCE_404_PATH = "/no_such_page";
const NO_PARTS: RequestParts = { method: "GET", querystring: [], headers: [], cookies: [] };

// ---------------------------------------------------------------------------------------------------------------
// Feature: 10-frontend-app, Property 11: The routing function sends every path to the right place
// **Validates: Requirements 31.1, 31.2, 31.3**
// ---------------------------------------------------------------------------------------------------------------

describe("Property 11 / R31.1 / R31.2 / R31.3 the search routing function", () => {
  it("returns R31.1's outcome for every path, after S09's www redirect for a listed host", async () => {
    await fc.assert(
      fc.property(property11CaseArb, ({ options, hostKind, host, path, parts }: Property11Case): void => {
        const handler: Handler = loadHandler(options);
        const result: unknown = structuredClone(handler(viewerRequest(parts, path.uri, host)));

        if (hostKind === "listed") {
          expect(result).toStrictEqual(redirect(`https://${options.canonicalHost}${path.uri}`));
          return;
        }
        const { outcome } = path;
        switch (outcome.kind) {
          case "rewrite":
            expect(result).toStrictEqual(requestFields(parts, outcome.uri, host));
            return;
          case "unchanged":
            expect(result).toStrictEqual(requestFields(parts, path.uri, host));
            return;
          case "canonical":
            expect(result).toStrictEqual(
              redirect(`https://${options.canonicalHost}${outcome.path}${queryText(parts.querystring)}`),
            );
            return;
          case "notFound": {
            const reference: unknown = structuredClone(handler(viewerRequest(NO_PARTS, REFERENCE_404_PATH, undefined)));
            expect(reference).toStrictEqual({
              statusCode: 404,
              statusDescription: "Not Found",
              headers: {
                "content-type": { value: "text/html; charset=utf-8" },
                "cache-control": { value: "no-cache" },
              },
              body: { encoding: "text", data: expect.stringContaining("Page not found") as unknown },
            });
            const html: string = (reference as { body: { data: string } }).body.data;
            expect(html).toMatch(/<a [^>]*href="\/"/);
            expect(html).not.toMatch(/<script/i);
            expect(result).toStrictEqual(reference);
            return;
          }
        }
      }),
      { numRuns: RUNS },
    );
  });
});
