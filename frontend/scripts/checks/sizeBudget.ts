// The size check of `npm run build -w frontend` (S10 R25.1, R25.2). It reads the chunk graph Vite hands to
// `writeBundle`, because dist/ holds no manifest (R25.4) and the HTML names only the entry and its modulepreloads.
import { gzipSync } from "node:zlib";
import { chunksOf, type BundleChunk, type BundleLike } from "./bundle";

/**
 * Gzip bytes; a kB is 1,000 bytes, as Vite's report prints. The JS budgets were raised once, from 200 and 90 kB, at
 * 16.4 (the design's one revision): React 19 with react-dom and scheduler plus react-router's data router are about
 * 99 kB gzip before any app code, and the Landing_Page is prerendered, so its deferred JS doesn't delay first paint.
 */
export const BUDGETS = { homeRouteJs: 210_000, landingJs: 130_000, css: 30_000 } as const;

export type BudgetName = keyof typeof BUDGETS;
export type Budgets = Readonly<Record<BudgetName, number>>;

export interface MeasuredSize {
  readonly bytes: number;
  /** Sorted file names, each counted once. */
  readonly files: readonly string[];
}

export type BundleSizes = Readonly<Record<BudgetName, MeasuredSize>>;

export interface BudgetViolation {
  readonly budget: BudgetName;
  readonly bytes: number;
  readonly limit: number;
  readonly message: string;
}

export interface MeasureOptions {
  /** Absolute IDs of the modules a cold load of the Home route fetches lazily, besides the entry. */
  readonly homeRouteModules: readonly string[];
}

const LABELS: Readonly<Record<BudgetName, { readonly label: string; readonly requirement: string }>> = {
  homeRouteJs: { label: "Home-route JS", requirement: "R25.1" },
  landingJs: { label: "Landing_Page JS before first paint", requirement: "R25.1" },
  css: { label: "CSS", requirement: "R25.2" },
};

const ORDER: readonly BudgetName[] = ["homeRouteJs", "landingJs", "css"];

/** Each file is measured on its own at zlib's default level, as the CDN compresses each response. */
export function gzipSize(content: string | Uint8Array): number {
  return gzipSync(typeof content === "string" ? Buffer.from(content, "utf8") : content).byteLength;
}

export function measureBundle(bundle: BundleLike, options: MeasureOptions): BundleSizes {
  const chunks: BundleChunk[] = chunksOf(bundle);
  const entries: BundleChunk[] = chunks.filter((c) => c.isEntry);
  if (entries.length !== 1) throw new Error(`size check: expected one entry chunk, found ${entries.length}`);
  if (options.homeRouteModules.length === 0) throw new Error("size check: no Home route module named");

  const landing: Set<string> = staticClosure(bundle, [entries[0]!.fileName]);
  const homeStarts: string[] = options.homeRouteModules.map((id) => {
    const holder: BundleChunk | undefined = chunks.find((c) => c.moduleIds.includes(id));
    if (holder === undefined) throw new Error(`size check: Home route module ${id} is in no chunk`);
    return holder.fileName;
  });
  const home: Set<string> = new Set([...landing, ...staticClosure(bundle, homeStarts)]);
  const css: Set<string> = new Set(Object.keys(bundle).filter((name) => name.endsWith(".css")));

  return { homeRouteJs: measure(bundle, home), landingJs: measure(bundle, landing), css: measure(bundle, css) };
}

export function checkBudgets(sizes: BundleSizes, budgets: Budgets = BUDGETS): BudgetViolation[] {
  return ORDER.filter((budget) => sizes[budget].bytes > budgets[budget]).map((budget) => {
    const bytes: number = sizes[budget].bytes;
    const limit: number = budgets[budget];
    const { label, requirement } = LABELS[budget];
    const message: string = `${label} is ${kB(bytes)} kB gzip, over the ${limit / 1000} kB budget (${requirement})`;
    return { budget, bytes, limit, message };
  });
}

export function assertWithinBudgets(sizes: BundleSizes, budgets: Budgets = BUDGETS): void {
  const violations: BudgetViolation[] = checkBudgets(sizes, budgets);
  if (violations.length > 0) throw new Error(violations.map((v) => v.message).join("\n"));
}

export function kB(bytes: number): string {
  return (bytes / 1000).toFixed(2);
}

/** The named chunks and every chunk they reach through static imports; dynamic imports load later. */
function staticClosure(bundle: BundleLike, starts: readonly string[]): Set<string> {
  const seen: Set<string> = new Set();
  const pending: string[] = [...starts];
  while (pending.length > 0) {
    const fileName: string = pending.pop()!;
    if (seen.has(fileName)) continue;
    const output = bundle[fileName];
    if (output?.type !== "chunk") throw new Error(`size check: ${fileName} is imported but not in the bundle`);
    seen.add(fileName);
    pending.push(...output.imports);
  }
  return seen;
}

function measure(bundle: BundleLike, files: ReadonlySet<string>): MeasuredSize {
  const sorted: string[] = [...files].sort();
  const bytes: number = sorted.reduce((sum, file) => {
    const output = bundle[file]!;
    return sum + gzipSize(output.type === "chunk" ? output.code : output.source);
  }, 0);
  return { bytes, files: sorted };
}
