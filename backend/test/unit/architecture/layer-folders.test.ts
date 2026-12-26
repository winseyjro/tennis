// The layer rules match these folders by path, so a renamed or missing layer folder would let imports through
// unchecked. This is also the backend's only TypeScript input in S01: backend/src holds just .gitkeep files, and
// `tsc -p backend` fails with TS18003 ("No inputs were found") when a project has no input files.
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const SRC: string = path.resolve(__dirname, "..", "..", "..", "src");

const LAYERS: readonly string[] = ["domain", "application", "adapters", "entrypoints", "composition", "config"];

describe("backend layer folders (SOFTWARE_ARCHITECTURE.md §8)", () => {
  it.each(LAYERS)("has src/%s", (layer: string) => {
    const dir = path.join(SRC, layer);
    expect(existsSync(dir) && statSync(dir).isDirectory()).toBe(true);
  });
});
