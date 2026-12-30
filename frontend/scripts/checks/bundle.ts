// The parts of Rolldown's `OutputBundle` the build checks read (S10 R6.3, R25.1, R25.2). Every field is readonly, so
// the bundle Vite hands to `generateBundle` and `writeBundle` passes straight through, and the tests can build
// fixtures without a real build.

export interface BundleChunk {
  readonly type: "chunk";
  readonly fileName: string;
  readonly code: string;
  readonly isEntry: boolean;
  readonly isDynamicEntry: boolean;
  readonly facadeModuleId: string | null;
  readonly moduleIds: readonly string[];
  /** File names of the chunks this one imports statically: the browser loads them with it (modulepreload). */
  readonly imports: readonly string[];
  /** File names of the chunks this one may load later through `import()`. */
  readonly dynamicImports: readonly string[];
}

export interface BundleAsset {
  readonly type: "asset";
  readonly fileName: string;
  readonly source: string | Uint8Array;
}

/** Keyed by file name, as Rolldown's bundle is. */
export type BundleLike = Readonly<Record<string, BundleChunk | BundleAsset>>;

export function chunksOf(bundle: BundleLike): BundleChunk[] {
  return Object.values(bundle).filter((output): output is BundleChunk => output.type === "chunk");
}
