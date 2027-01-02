// Property 10 over the built public pages (S10 R30.6), read from frontend/dist through the Route_Manifest. Part of
// the `frontend-build` Jest project, which the verify `frontend-build` step runs after the build (see distFiles.ts).
//
// The generator draws from the manifest's own public pages, so a page added to the manifest (a privacy page or a
// court page, design hand-offs) is checked with no change here.
import * as fc from "fast-check";
import {
  jsonLdBlocks,
  onlyAttribute,
  PROD_ORIGIN,
  readDistHtml,
  readRouteManifest,
  type PublicPage,
  type RouteManifest,
} from "./distFiles";

/**
 * The properties each JSON-LD type must hold to parse as what it claims to be (R20.10, design "Search and
 * discovery"), as dotted paths. A type not listed here fails: a new type needs its own required properties first.
 */
const REQUIRED_PROPERTIES: Readonly<Record<string, readonly string[]>> = {
  WebSite: ["name", "url"],
  SoftwareApplication: ["name", "applicationCategory", "operatingSystem", "offers.@type", "offers.price", "offers.priceCurrency"],
};

function valueAt(data: unknown, dotted: string): unknown {
  return dotted
    .split(".")
    .reduce<unknown>(
      (value: unknown, key: string) =>
        typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined,
      data,
    );
}

function isPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return typeof value !== "string" || value.trim() !== "";
}

/** The page's problems with its JSON-LD: blocks that don't parse, lack schema.org or a type, or miss a property. */
function jsonLdProblems(page: Document): string[] {
  const blocks: string[] = jsonLdBlocks(page);
  if (blocks.length === 0) return ["no JSON-LD block"];
  return blocks.flatMap((block: string, i: number): string[] => {
    let data: unknown;
    try {
      data = JSON.parse(block);
    } catch {
      return [`block ${i} doesn't parse`];
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) return [`block ${i} isn't an object`];
    const record = data as Record<string, unknown>;
    const type: unknown = record["@type"];
    const problems: string[] = [];
    if (record["@context"] !== "https://schema.org") problems.push(`block ${i} @context isn't https://schema.org`);
    const required: readonly string[] | undefined = typeof type === "string" ? REQUIRED_PROPERTIES[type] : undefined;
    if (required === undefined) return [...problems, `block ${i} has an unknown @type ${String(type)}`];
    for (const property of required) {
      if (!isPresent(valueAt(record, property))) problems.push(`block ${i} (${String(type)}) lacks ${property}`);
    }
    const url: unknown = record.url;
    if (url !== undefined && (typeof url !== "string" || !url.startsWith(`${PROD_ORIGIN}/`))) {
      problems.push(`block ${i} url ${String(url)} isn't on ${PROD_ORIGIN}`);
    }
    return problems;
  });
}

/** Internal links (on the Prod_Origin, or relative) whose path is neither a public page nor an app route. */
function unresolvedInternalLinks(page: Document, path: string, manifest: RouteManifest): string[] {
  const known: Set<string> = new Set([...manifest.publicPages.map((p: PublicPage) => p.path), ...manifest.appRoutes]);
  const base: string = `${PROD_ORIGIN}${path}`;
  return Array.from(page.querySelectorAll("a[href]"))
    .map((link: Element) => link.getAttribute("href") ?? "")
    .filter((href: string) => {
      const url: URL = new URL(href, base);
      return url.origin === PROD_ORIGIN && !known.has(url.pathname);
    });
}

describe("Property 10: every public page is complete", () => {
  // Feature: 10-frontend-app, Property 10: Every public page is complete
  // **Validates: Requirements 30.6**
  it("R30.6 for every public page in the Route_Manifest, its one HTML file has the head, heading, JSON-LD and links", async () => {
    const manifest: RouteManifest = readRouteManifest();
    expect(manifest.publicPages.length).toBeGreaterThan(0);
    await fc.assert(
      fc.property(fc.constantFrom(...manifest.publicPages), (entry: PublicPage) => {
        // Exactly one HTML file per public page, and no page shares another's file.
        expect(manifest.publicPages.filter((other: PublicPage) => other.file === entry.file)).toHaveLength(1);
        expect(manifest.publicPages.filter((other: PublicPage) => other.path === entry.path)).toHaveLength(1);
        const page: Document = readDistHtml(entry.file);
        expect(page.querySelectorAll("h1")).toHaveLength(1);
        const titles: string[] = Array.from(page.querySelectorAll("title")).map((t: Element) => t.textContent ?? "");
        expect(titles).toHaveLength(1);
        const title: string = (titles[0] as string).trim();
        expect(title).not.toBe("");
        expect([...title].length).toBeLessThanOrEqual(60);
        const description: string = onlyAttribute(page, 'meta[name="description"]', "content") ?? "";
        expect([...description.trim()].length).toBeGreaterThanOrEqual(70);
        expect([...description.trim()].length).toBeLessThanOrEqual(155);
        expect(onlyAttribute(page, 'link[rel="canonical"]', "href")).toBe(`${PROD_ORIGIN}${entry.path}`);
        // The structured data describes the product (WebSite, SoftwareApplication), so it belongs to the landing page;
        // the privacy notice (S18) carries none.
        if (entry.path === "/") expect(jsonLdProblems(page)).toEqual([]);
        expect(unresolvedInternalLinks(page, entry.path, manifest)).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});
