// dependency-cruiser layer rules for the backend (design D7, SOFTWARE_ARCHITECTURE.md §8, Requirement 5).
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

module.exports = {
  forbidden: layerRules("^backend/src/"),
  options: {
    doNotFollow: { path: "(^|/)node_modules/" },
    // Type-only imports count: a domain type that names an adapter type is still a layer violation.
    tsPreCompilationDeps: true,
    // Resolves NodeNext-style ".js" specifiers to the ".ts" sources.
    tsConfig: { fileName: "backend/tsconfig.json" },
  },
};
// Non-enumerable: the depcruise CLI structured-clones its config and fails on a function property ("could not be
// cloned"). Cloning skips non-enumerable properties; require() callers still see layerRules.
Object.defineProperty(module.exports, "layerRules", { value: layerRules, enumerable: false });
