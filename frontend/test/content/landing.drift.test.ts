// The landing content module against what it describes (S10 R20.6, R20.7). The court list must name exactly the
// courts the backend polls, so the page never promises alerts for a court nobody watches, or misses one. The
// catalogue is imported from backend/src/domain in this test only (R5.9 applies to frontend/src).
//
// Every fact in frontend/src/content/landing.ts records where it came from and when it was last checked: each court
// and each FAQ entry carries `source` (an https URL, or a path in this repository) and `checked` (a YYYY-MM-DD date
// no later than today); any other object in the module with either key must have both. The export's shape is
// described in frontend/test/features/landing/LandingPage.test.tsx.
import { existsSync } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";
import { COURTS } from "../../../backend/src/domain/courts/courts";
import { LANDING } from "../../src/content/landing";

const REPO_ROOT: string = join(__dirname, "..", "..", "..");

/** Anything that reads as a price (R20.6), as in LandingPage.test.tsx. */
const PRICE: RegExp = /£|\bGBP\b|\bpence\b|\b\d+(\.\d+)?p\b/i;

interface Found {
  readonly path: string;
  readonly value: Readonly<Record<string, unknown>>;
}

/** Every plain object inside `value`, with its path from LANDING, for messages that say which entry is wrong. */
function objectsIn(value: unknown, path: string = "LANDING"): Found[] {
  if (Array.isArray(value)) return value.flatMap((item: unknown, i: number) => objectsIn(item, `${path}[${i}]`));
  if (typeof value !== "object" || value === null) return [];
  const record: Readonly<Record<string, unknown>> = value as Readonly<Record<string, unknown>>;
  return [
    { path, value: record },
    ...Object.entries(record).flatMap(([key, child]: [string, unknown]) => objectsIn(child, `${path}.${key}`)),
  ];
}

/** Every string inside `value`, with its path. */
function stringsIn(value: unknown, path: string = "LANDING"): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path, text: value }];
  if (Array.isArray(value)) return value.flatMap((item: unknown, i: number) => stringsIn(item, `${path}[${i}]`));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => stringsIn(child, `${path}.${key}`));
}

/** Why `source` isn't acceptable, or null when it is. */
function sourceProblem(source: unknown): string | null {
  if (typeof source !== "string" || source.trim() === "") return "no source";
  if (/^[a-z][a-z0-9+.-]*:/i.test(source)) {
    let url: URL;
    try {
      url = new URL(source);
    } catch {
      return `source ${source} isn't a URL`;
    }
    return url.protocol === "https:" ? null : `source ${source} isn't https`;
  }
  // A repository path, such as docs/reference/COURT_CONFIGURATION.md, optionally with a #fragment.
  const file: string = source.split("#")[0] as string;
  const normalised: string = normalize(file);
  if (isAbsolute(file) || normalised.startsWith(`..${sep}`) || normalised === "..") {
    return `source ${source} isn't a path inside the repository`;
  }
  return existsSync(join(REPO_ROOT, normalised)) ? null : `source ${source} doesn't exist in the repository`;
}

/** Why `checked` isn't acceptable, or null when it is. */
function checkedProblem(checked: unknown, today: string): string | null {
  if (typeof checked !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(checked)) return "no checked date (YYYY-MM-DD)";
  const date: Date = new Date(`${checked}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== checked) {
    return `checked ${checked} isn't a real date`;
  }
  return checked > today ? `checked ${checked} is in the future` : null;
}

function provenanceProblems(found: Found, today: string): string[] {
  return [sourceProblem(found.value["source"]), checkedProblem(found.value["checked"], today)]
    .filter((problem: string | null): problem is string => problem !== null)
    .map((problem: string) => `${found.path}: ${problem}`);
}

describe("R20.7 the court list matches the backend catalogue", () => {
  it("lists exactly the catalogue's courts, in catalogue order, by ID and display name", () => {
    // The ClubSpark courts are withheld from COURTS (Cloudflare challenges AWS IPs), but landing.ts still lists them.
    const withheld: readonly string[] = ["brockwell-park-tennis", "clapham-common-tennis", "finsbury-park-tennis", "victoria-park-tennis", "wimbledon-park-tennis"];
    expect(LANDING.courts.filter((court) => !withheld.includes(court.id)).map((court) => ({ id: court.id, name: court.name }))).toEqual(
      COURTS.map((court) => ({ id: court.id.value, name: court.displayName })),
    );
  });

  it("gives every court an area", () => {
    for (const court of LANDING.courts) expect(court.area.trim()).not.toBe("");
  });
});

describe("R20.6 every fact has a source and a checked date", () => {
  const today: string = new Date().toISOString().slice(0, 10);

  it("records a source and a checked date for each court", () => {
    expect(LANDING.courts.length).toBeGreaterThan(0);
    const problems: string[] = LANDING.courts.flatMap((court, i: number) =>
      provenanceProblems({ path: `LANDING.courts[${i}]`, value: court as unknown as Record<string, unknown> }, today),
    );
    expect(problems).toEqual([]);
  });

  it("records a source and a checked date for each FAQ answer", () => {
    expect(LANDING.faq.length).toBeGreaterThan(0);
    const problems: string[] = LANDING.faq.flatMap((entry, i: number) =>
      provenanceProblems({ path: `LANDING.faq[${i}]`, value: entry as unknown as Record<string, unknown> }, today),
    );
    expect(problems).toEqual([]);
  });

  it("has both a source and a checked date wherever the module records either", () => {
    const problems: string[] = objectsIn(LANDING)
      .filter((found: Found) => "source" in found.value || "checked" in found.value)
      .flatMap((found: Found) => provenanceProblems(found, today));
    expect(problems).toEqual([]);
  });
});

describe("R20.6 no prices in the content", () => {
  it("holds no price in any of its text", () => {
    const priced: string[] = stringsIn(LANDING)
      .filter(({ text }) => PRICE.test(text))
      .map(({ path, text }) => `${path}: ${text}`);
    expect(priced).toEqual([]);
  });
});
