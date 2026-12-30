// The auth shipped-code check of the Vite build (S10 R6.3, design D29 check 2). It runs in `generateBundle`, where
// Rolldown's module graph is still available, and fails the build if code reachable from lib/auth ships a package
// AWS doesn't maintain. The dependency allowlist test (R6.2) checks what is installed; this checks what ships.
import { chunksOf, type BundleLike } from "./bundle";

/** R6.3's list, in its order. A `scope/*` entry matches that scope only; any other entry matches exactly. */
export const SHIPPED_AUTH_PACKAGES: readonly string[] = [
  "amazon-cognito-identity-js",
  "@aws-crypto/*",
  "@aws-sdk/*",
  "@smithy/*",
  "tslib",
];

/** R6.1 lets lib/auth import React; R6.3's list leaves it out, so only that direct import is exempt. */
const REACT: string = "react";

const NODE_MODULES: string = "/node_modules/";

/** The part of Rolldown's `ModuleInfo` the walk reads. */
export interface ModuleGraphInfo {
  readonly importedIds: readonly string[];
  readonly dynamicallyImportedIds: readonly string[];
}

export interface AuthPackagesInput {
  readonly bundle: BundleLike;
  /** Rolldown's `this.getModuleInfo`; null for a module it never saw. */
  readonly getModuleInfo: (id: string) => ModuleGraphInfo | null;
  /** Absolute path of `frontend/src/lib/auth`, without a trailing slash. */
  readonly authDir: string;
}

export interface AuthPackagesResult {
  readonly packages: readonly string[];
  readonly disallowed: readonly string[];
}

/** The package a module ID belongs to (the one after the last `node_modules`), or null for app and virtual modules. */
export function packageOf(id: string): string | null {
  const path: string = id.replace(/^\0/, "").replace(/\?.*$/, "");
  const at: number = path.lastIndexOf(NODE_MODULES);
  if (at === -1) return null;
  const segments: string[] = path.slice(at + NODE_MODULES.length).split("/");
  const [first, second] = segments;
  if (first === undefined || first === "") return null;
  if (first.startsWith("@")) return second === undefined || second === "" ? null : `${first}/${second}`;
  return first;
}

export function findAuthPackages({ bundle, getModuleInfo, authDir }: AuthPackagesInput): AuthPackagesResult {
  const bundled: Set<string> = bundledModules(bundle);
  const inAuthDir = (id: string): boolean => id.startsWith(`${authDir}/`);
  const visited: Set<string> = new Set();
  const pending: string[] = [...bundled].filter(inAuthDir);
  const packages: Set<string> = new Set();

  while (pending.length > 0) {
    const id: string = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const name: string | null = packageOf(id);
    if (name !== null && bundled.has(id)) packages.add(name);
    const info: ModuleGraphInfo | null = getModuleInfo(id);
    if (info === null) continue;
    for (const next of [...info.importedIds, ...info.dynamicallyImportedIds]) {
      // Skipped rather than visited, so React reached another way is still found.
      if (inAuthDir(id) && packageOf(next) === REACT) continue;
      pending.push(next);
    }
  }

  const sorted: string[] = [...packages].sort();
  return { packages: sorted, disallowed: sorted.filter((name) => !isAllowed(name)) };
}

export function assertAuthPackages(input: AuthPackagesInput): void {
  const hasAuthModule: boolean = [...bundledModules(input.bundle)].some((id) => id.startsWith(`${input.authDir}/`));
  if (!hasAuthModule) throw new Error(`auth check: no bundled module is under ${input.authDir}`);
  const { disallowed } = findAuthPackages(input);
  if (disallowed.length > 0) {
    throw new Error(
      `auth check (R6.3): code reachable from lib/auth bundles packages outside ${SHIPPED_AUTH_PACKAGES.join(", ")}: ` +
        disallowed.join(", "),
    );
  }
}

function isAllowed(name: string): boolean {
  return SHIPPED_AUTH_PACKAGES.some((entry) =>
    entry.endsWith("/*") ? name.startsWith(entry.slice(0, -1)) : name === entry,
  );
}

function bundledModules(bundle: BundleLike): Set<string> {
  return new Set(chunksOf(bundle).flatMap((c) => c.moduleIds));
}
