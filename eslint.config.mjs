// Root ESLint flat config (design D5, Requirement 3).
import js from "@eslint/js";
import awscdk from "eslint-plugin-awscdk";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

// Listed by folder, not "**/*.ts", so a stray TypeScript file elsewhere in the repo isn't linted by accident.
// S10 R4.7 adds the frontend, whose components are .tsx.
const FRONTEND_FILES = ["frontend/**/*.{ts,tsx,mts,cts}"];
const TS_FILES = ["{backend,infrastructure,packages,scripts}/**/*.{ts,mts,cts}", ...FRONTEND_FILES];

// S10 R4.7: React escapes everything it renders except this prop, so banning it leaves no raw-HTML path into the
// DOM. JSX attributes are JSXIdentifiers; createElement props and member access are Identifiers; quoted keys are
// Literals.
const NO_DANGEROUS_HTML_MESSAGE = "dangerouslySetInnerHTML is banned in the frontend (S10 R4.7); render text instead.";
const NO_DANGEROUS_HTML = [
  "JSXIdentifier[name='dangerouslySetInnerHTML']",
  "Identifier[name='dangerouslySetInnerHTML']",
  "Literal[value='dangerouslySetInnerHTML']",
].map((selector) => ({ selector, message: NO_DANGEROUS_HTML_MESSAGE }));

const FETCH_MESSAGE = "Call fetch only in frontend/src/lib/api/ or frontend/src/config/ (S10 R5.10).";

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
      // The frontend's deliberate layer-rule violations (S10 task 4.4).
      "frontend/test/fixtures/layers/",
    ],
  },
  {
    // frontend/test/jest/ holds the frontend Jest project's Node-side helpers (S10 R4.5).
    files: ["*.{js,mjs,cjs}", "frontend/test/jest/*.{mjs,cjs}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: NODE_GLOBALS },
  },
  {
    files: ["*.cjs", "frontend/test/jest/*.cjs"],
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
  {
    // S10 R4.7. No eslint-plugin-jsx-a11y: its peer range stops at ESLint 9 (RI4); axe runs in every component test.
    files: FRONTEND_FILES,
    extends: [reactHooks.configs.flat.recommended],
    rules: { "no-restricted-syntax": ["error", ...NO_DANGEROUS_HTML] },
  },
  {
    // S10 R5.10: only the API client and the config loader call fetch, so every request goes through one place
    // that adds the token and checks the response. This is a globals rule rather than no-restricted-syntax, because
    // a second no-restricted-syntax entry for these files would replace the dangerouslySetInnerHTML ban above.
    files: ["frontend/src/**/*.{ts,tsx,mts,cts}"],
    ignores: ["frontend/src/lib/api/**", "frontend/src/config/**"],
    rules: {
      "no-restricted-globals": ["error", { name: "fetch", message: FETCH_MESSAGE }],
      "no-restricted-properties": [
        "error",
        ...["window", "globalThis", "self"].map((object) => ({ object, property: "fetch", message: FETCH_MESSAGE })),
      ],
    },
  },
]);
