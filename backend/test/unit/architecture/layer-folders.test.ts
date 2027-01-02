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

// S16 R6.5: the layer rules match folders by path, so the new entry and adapter folders must exist where they expect.
const SUBFOLDERS: readonly string[] = ["entrypoints/mail", "adapters/s3", "adapters/ses"];
describe("S16 R6.5 backend layer sub-folders", () => {
  it.each(SUBFOLDERS)("has src/%s", (folder: string) => {
    const dir = path.join(SRC, folder);
    expect(existsSync(dir) && statSync(dir).isDirectory()).toBe(true);
  });
});
