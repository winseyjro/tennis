// Jest transformer for the ESM-only packages the frontend's tests load (S10 R4.5). It is ts-jest, transpile-only,
// as the shared config uses for fast-check, plus one rewrite: react-router 8 reads `import.meta.hot` in a dev-only
// HMR branch, and TypeScript's CommonJS output keeps `import.meta`, which Node can't parse in a CommonJS module.
// `({})` makes `import.meta.hot` undefined, which is what the branch sees outside Vite's dev server.
// Written as .mjs because the root .gitignore ignores *.js and Jest can't load a .ts transformer.
import { TsJestTransformer } from "ts-jest";

const IMPORT_META = /\bimport\.meta\b/g;
const withoutImportMeta = (source) => source.replace(IMPORT_META, "({})");

export default {
  createTransformer(options) {
    const inner = new TsJestTransformer(options);
    return {
      canInstrument: false,
      process: (source, filePath, transformOptions) =>
        inner.process(withoutImportMeta(source), filePath, transformOptions),
      getCacheKey: (source, filePath, transformOptions) =>
        inner.getCacheKey(withoutImportMeta(source), filePath, transformOptions),
    };
  },
};
