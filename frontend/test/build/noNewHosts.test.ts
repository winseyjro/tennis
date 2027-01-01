// S17 R11.3, R11.4: the finder adds no third-party script, font, image or API call, so the built dist/ names no host
// beyond the ones S10 shipped with. The CSP itself is checked, unedited, by indexHtml.test.ts (R24.1, R24.3); this file
// only watches the hosts. Part of the `frontend-build` Jest project (see distFiles.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILD_HINT, DIST_DIR } from "./distFiles";

/**
 * Every host found in dist/ before S17, with why it is there. A new entry needs a reason a reviewer accepts; adding
 * one to make this test pass defeats it. Entries ending in "." are prefixes (Cognito's regional endpoint is built
 * from the region at run time).
 */
const KNOWN_HOSTS: ReadonlySet<string> = new Set([
  "www.w3.org", // XML namespaces (SVG, MathML), never fetched
  "json-schema.org", // a $schema string inside a bundled library
  "schema.org", // JSON-LD @context
  "courtping.net", // the app's own origin
  "bookings.better.org.uk", // booking-link template
  "www.better.org.uk", // text of the Better provider's page links
  "www.lta.org.uk", // a link in the app's copy
  "buymeacoffee.com", // S15's link
  "github.com", // a link in the app's copy
  "react.dev", // React's error messages
  "reactrouter.com", // React Router's error messages
  "tailwindcss.com", // the licence banner
  "localhost", // dev-only fallbacks
  "proxy.example.com", // a bundled library's doc string
  "cognito-idp.", // Amazon Cognito's endpoint, S08
  "cognito-idp.us-east-1.amazonaws.com", // the same, a library's default
]);
/** Hosts S17 must never reference: the postcode data is built offline (R4.6) and the app calls no geocoder (R11.2). */
const FORBIDDEN: readonly string[] = ["postcodes.io", "api.postcodes.io", "nominatim", "maps.googleapis.com", "ons.gov.uk"];

function distFiles(): string[] {
  let entries;
  try {
    entries = readdirSync(DIST_DIR, { recursive: true, withFileTypes: true });
  } catch {
    throw new Error(`frontend/dist is missing: ${BUILD_HINT}`);
  }
  return entries
    .filter((entry) => entry.isFile() && /\.(?:js|css|html|webmanifest|json|svg)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

/** host -> the files that name it. */
function hostsInDist(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of distFiles()) {
    const text: string = readFileSync(file, "utf8");
    for (const match of text.matchAll(/(?:https?|wss?):\/\/([a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}|localhost)\b/g)) {
      const host: string = (match[1] as string).toLowerCase();
      found.set(host, [...(found.get(host) ?? []), file.slice(DIST_DIR.length + 1)]);
    }
  }
  return found;
}
const isKnown = (host: string): boolean =>
  KNOWN_HOSTS.has(host) || [...KNOWN_HOSTS].some((known: string) => known.endsWith(".") && host.startsWith(known));

describe("S17 R11.3 and R11.4 the built dist/ has no new third-party host", () => {
  it("names only hosts that were there before S17", () => {
    const unknown: string[] = [...hostsInDist()]
      .filter(([host]) => !isKnown(host))
      .map(([host, files]) => `${host} (${[...new Set(files)].join(", ")})`);
    expect(unknown).toEqual([]);
  });

  it("never names a geocoder, a map service or the postcode source (R4.6, R11.2)", () => {
    const hosts: string[] = [...hostsInDist().keys()];
    expect(hosts.filter((host: string) => FORBIDDEN.some((bad: string) => host.includes(bad)))).toEqual([]);
  });
});
