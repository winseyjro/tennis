// Root ESLint flat config (design D5, Requirement 3).
import js from "@eslint/js";
import awscdk from "eslint-plugin-awscdk";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

// Listed by folder, not "**/*.ts", so a stray TypeScript file elsewhere in the repo isn't linted by accident.
const TS_FILES = ["{backend,infrastructure,packages,scripts}/**/*.{ts,mts,cts}"];

// Root tool configs (jest.config.mjs, this file, .dependency-cruiser.cjs) run in Node. A short hand-written list
// covers what they use, instead of adding the `globals` package for a few names.
const NODE_GLOBALS = { console: "readonly", process: "readonly" };
const COMMONJS_GLOBALS = {
  __dirname: "readonly",
  __filename: "readonly",
  exports: "writable",
  module: "writable",
  require: "readonly",
};

export default defineConfig([
  {
    ignores: [
      "legacy/",
      "**/cdk.out/",
      "**/dist/",
      "**/node_modules/",
      "coverage/",
      "docs/",
      "har/",
      "scripts/investigate-*.ts",
      // Deliberate layer-rule violations and imports of uninstalled packages (task 4.1).
      "backend/test/fixtures/layers/",
    ],
  },
  {
    files: ["*.{js,mjs,cjs}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: NODE_GLOBALS },
  },
  {
    files: ["*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: COMMONJS_GLOBALS },
  },
  {
    files: TS_FILES,
    // Syntax-only typescript-eslint rules: the type-aware sets would make every lint run build a TS program (D5).
    extends: [js.configs.recommended, tseslint.configs.recommended],
  },
  {
    files: ["infrastructure/**/*.{ts,mts,cts}"],
    // Every eslint-plugin-awscdk rule reads the type checker (it recognises constructs by their type, not their
    // name), so its `projectService: true` parser setting stays on for infrastructure/ only. That workspace's
    // tsconfig.json must therefore include every linted file (bin, lib, test); the project service reports files it
    // can't find in a project.
    extends: [awscdk.configs.recommended],
    languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } },
  },
  {
    // S02 D10: config/ parses each function's env with Zod once at cold start, so every other module gets typed,
    // validated values instead of reading process.env itself (domain purity, repository rule 8).
    files: ["backend/src/**/*.{ts,mts,cts}"],
    ignores: ["backend/src/config/**"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message: "Read environment variables only in backend/src/config/ and pass the parsed values in (S02 D10).",
        },
      ],
    },
  },
]);
