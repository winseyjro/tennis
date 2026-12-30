// dependency-cruiser layer rules for the backend (design D7, SOFTWARE_ARCHITECTURE.md §8, Requirement 5) and the
// frontend (S10, frontendRules below).
//
// layerRules(srcRoot) builds the rules for any source root, so the fixture tests in
// backend/test/unit/architecture/layer-rules.test.ts check the same rules against a tree of deliberate violations.
// srcRoot is a regular-expression prefix such as "^backend/src/".

// Package rules match the bare specifier as well as the resolved node_modules path, so an import of a package that
// isn't installed (and so can't be resolved) still breaks the rule.
const packagePaths = (scope) => [`^${scope}/`, `(^|/)node_modules/${scope}/`];

const layerRules = (srcRoot) => {
  const layer = (name) => `${srcRoot}${name}/`;

  return [
    {
      name: "domain-is-pure",
      comment: "The domain holds pure business logic: no other layer, no AWS SDK, no Powertools.",
      severity: "error",
      from: { path: layer("domain") },
      to: {
        path: [
          layer("application"),
          layer("adapters"),
          layer("entrypoints"),
          layer("composition"),
          layer("config"),
          ...packagePaths("@aws-sdk"),
          ...packagePaths("@aws-lambda-powertools"),
        ],
      },
    },
    {
      name: "application-no-infra",
      comment: "Use cases depend on ports, not on adapters, entrypoints, composition or the AWS SDK.",
      severity: "error",
      from: { path: layer("application") },
      to: {
        path: [layer("adapters"), layer("entrypoints"), layer("composition"), ...packagePaths("@aws-sdk")],
      },
    },
    {
      name: "adapters-no-inbound",
      comment: "Adapters are outbound; they never reach back into entrypoints or composition.",
      severity: "error",
      from: { path: layer("adapters") },
      to: { path: [layer("entrypoints"), layer("composition")] },
    },
    {
      // dependency-cruiser sees imports, not constructor calls, so "only composition constructs adapters" is
      // enforced as "entrypoints don't import adapters". The stream decoders are the one exception: entrypoints
      // call them directly (SOFTWARE_ARCHITECTURE.md §6.3, design Q5).
      name: "adapters-only-via-composition",
      comment: "Entrypoints get adapters through composition; only adapters/dynamodb/streams may be imported directly.",
      severity: "error",
      from: { path: layer("entrypoints") },
      to: { path: layer("adapters"), pathNot: layer("adapters/dynamodb/streams") },
    },
    {
      name: "no-circular",
      comment: "Circular imports hide layering mistakes and break module initialisation order.",
      severity: "error",
      from: { path: srcRoot },
      to: { circular: true },
    },
  ];
};

// S10 frontend rules (S10 design "Layer rules", R5.6 to R5.9 and R6.1), built the same way so
// backend/test/unit/architecture/frontend-layer-rules.test.ts can check them against frontend/test/fixtures/layers/.
// R5.10 (`fetch` only in lib/api/ and config/) is an ESLint rule instead, because `fetch` is a global, not an import.
//
// Two resolution facts shape the patterns: `@tennis/api-contracts` resolves through its workspace symlink to
// packages/api-contracts/src/, and a `node:` import is reported as the core module without its prefix (`node:fs` is
// `fs`), so core modules are matched by dependency type rather than by path.
const unscopedPackagePaths = (name) => [`^${name}(/|$)`, `(^|/)node_modules/${name}/`];

const AUTH_LIBRARY = "amazon-cognito-identity-js";

const frontendRules = (srcRoot) => {
  const dir = (name) => `${srcRoot}${name}/`;
  const serverCode = "Frontend code runs in the browser: it never imports backend/, infrastructure/ or Node modules.";

  return [
    {
      name: "frontend-ui-is-standalone",
      comment: "ui/ is the design system: it imports packages and its own files, nothing else from src/.",
      severity: "error",
      from: { path: dir("ui") },
      to: { path: srcRoot, pathNot: dir("ui") },
    },
    {
      // Everything outside the feature's own model/ and the contracts is forbidden, which covers React, lib/ and
      // any other package in one rule.
      name: "frontend-model-is-pure",
      comment: "features/*/model/ is pure: no React, no lib/, no package except @tennis/api-contracts.",
      severity: "error",
      from: { path: `${srcRoot}features/([^/]+)/model/` },
      to: {
        pathNot: [
          `${srcRoot}features/$1/model/`,
          "^packages/api-contracts/",
          ...unscopedPackagePaths("@tennis/api-contracts"),
        ],
      },
    },
    {
      name: "frontend-no-cross-feature",
      comment: "A feature doesn't import another feature's folder; app/ composes them.",
      severity: "error",
      from: { path: `${srcRoot}features/([^/]+)/` },
      to: { path: dir("features"), pathNot: `${srcRoot}features/$1/` },
    },
    // Two entries share one name because a rule's `to` conditions all have to hold: one matches by path, the
    // other by dependency type.
    {
      name: "frontend-no-server-code",
      comment: serverCode,
      severity: "error",
      from: { path: srcRoot },
      to: { path: ["^backend/", "^infrastructure/"] },
    },
    {
      name: "frontend-no-server-code",
      comment: serverCode,
      severity: "error",
      from: { path: srcRoot },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "frontend-auth-library-only-in-lib-auth",
      comment: "Only lib/auth/ imports the auth library (D29).",
      severity: "error",
      from: { path: srcRoot, pathNot: dir("lib/auth") },
      to: { path: unscopedPackagePaths(AUTH_LIBRARY) },
    },
    {
      // Packages only: lib/auth/ may still use other files under src/. `^packages/` catches the workspace packages,
      // which resolve outside node_modules.
      name: "frontend-lib-auth-packages",
      comment: "lib/auth/ imports no package except React and the auth library (D29).",
      severity: "error",
      from: { path: dir("lib/auth") },
      to: {
        path: ["(^|/)node_modules/", "^packages/"],
        pathNot: [...unscopedPackagePaths("react"), ...unscopedPackagePaths(AUTH_LIBRARY)],
      },
    },
  ];
};

module.exports = {
  forbidden: [...layerRules("^backend/src/"), ...frontendRules("^frontend/src/")],
  options: {
    doNotFollow: { path: "(^|/)node_modules/" },
    // Type-only imports count: a domain type that names an adapter type is still a layer violation.
    tsPreCompilationDeps: true,
    // Resolves NodeNext-style ".js" specifiers to the ".ts" sources.
    tsConfig: { fileName: "backend/tsconfig.json" },
  },
};
// Non-enumerable: the depcruise CLI structured-clones its config and fails on a function property ("could not be
// cloned"). Cloning skips non-enumerable properties; require() callers still see layerRules and frontendRules.
Object.defineProperty(module.exports, "layerRules", { value: layerRules, enumerable: false });
Object.defineProperty(module.exports, "frontendRules", { value: frontendRules, enumerable: false });
