// Fixture bundle metadata for the build-check tests (S10 R6.3, R25.1, R25.2). The shapes follow the Rollup/Rolldown
// `OutputBundle` that Vite hands to `generateBundle` and `writeBundle`, cut down to the fields the checks read, so
// the tests need no real build.
import type { BundleAsset, BundleChunk, BundleLike } from "../../../scripts/checks/bundle";
import type { ModuleGraphInfo } from "../../../scripts/checks/authPackages";

/** Where the fixture repository lives; module IDs are absolute paths, as Vite's are. */
export const ROOT: string = "/repo";
export const SRC: string = `${ROOT}/frontend/src`;
export const AUTH_DIR: string = `${SRC}/lib/auth`;
export const NODE_MODULES: string = `${ROOT}/node_modules`;

/** The absolute ID of a file in a package, e.g. `pkg("@aws-crypto/sha256-js", "build/index.js")`. */
export function pkg(name: string, file: string = "index.js"): string {
  return `${NODE_MODULES}/${name}/${file}`;
}

export interface ChunkFixture {
  readonly code?: string;
  readonly isEntry?: boolean;
  readonly isDynamicEntry?: boolean;
  readonly facadeModuleId?: string | null;
  readonly moduleIds?: readonly string[];
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

export function chunk(fileName: string, fixture: ChunkFixture = {}): BundleChunk {
  return {
    type: "chunk",
    fileName,
    code: fixture.code ?? `/* ${fileName} */ export const x = 1;`,
    isEntry: fixture.isEntry ?? false,
    isDynamicEntry: fixture.isDynamicEntry ?? false,
    facadeModuleId: fixture.facadeModuleId ?? null,
    moduleIds: fixture.moduleIds ?? [],
    imports: fixture.imports ?? [],
    dynamicImports: fixture.dynamicImports ?? [],
  };
}

export function asset(fileName: string, source: string | Uint8Array): BundleAsset {
  return { type: "asset", fileName, source };
}

/** A bundle keyed by file name, as Rollup's is. */
export function bundleOf(...outputs: readonly (BundleChunk | BundleAsset)[]): BundleLike {
  return Object.fromEntries(outputs.map((output) => [output.fileName, output]));
}

/**
 * A `getModuleInfo` over a fixture module graph. Keys are module IDs; a module with no entry has no imports. IDs that
 * appear nowhere in the graph give null, as Rollup's does for a module it never saw.
 */
export interface ModuleEdges {
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

export function moduleGraph(edges: Readonly<Record<string, ModuleEdges>>): (id: string) => ModuleGraphInfo | null {
  const known: Set<string> = new Set(Object.keys(edges));
  for (const edge of Object.values(edges)) {
    for (const id of [...(edge.imports ?? []), ...(edge.dynamicImports ?? [])]) known.add(id);
  }
  return (id: string): ModuleGraphInfo | null => {
    if (!known.has(id)) return null;
    const edge = edges[id];
    return { importedIds: edge?.imports ?? [], dynamicallyImportedIds: edge?.dynamicImports ?? [] };
  };
}

/**
 * `length` characters from a seeded generator over the 94 printable ASCII characters, about 6.5 bits each, so gzip
 * can't shrink the text much below 0.8 bytes per character. Seeded so every run measures the same bytes.
 */
export function incompressibleText(length: number, seed: number = 1): string {
  let state: number = seed >>> 0;
  const chars: string[] = [];
  for (let i = 0; i < length; i += 1) {
    // xorshift32
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    chars.push(String.fromCharCode(0x21 + (state % 94)));
  }
  return chars.join("");
}
