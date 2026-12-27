// Root Jest config (design D6). The infrastructure workspace has its own Jest config and is run by
// `npm test -w infrastructure`, so it is not a project here.

// legacy/ keeps its own toolchain and node_modules; keeping it out of the module map also avoids
// haste-name collisions with the legacy package.json files and their cdk.out asset copies.
const ignored = ["/node_modules/", "<rootDir>/legacy/", "/cdk\\.out/", "/dist/"];

/** @type {import('jest').Config} */
const shared = {
  rootDir: import.meta.dirname,
  testEnvironment: "node",
  moduleFileExtensions: ["ts", "js", "json"],
  transform: {
    // tsconfig.base.json (D4) is created with the workspaces in task 2.3.
    "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.base.json" }],
    // fast-check 5 ships only an ESM build, and Jest's CommonJS runtime can't require() ESM without
    // --experimental-vm-modules. Transpiling that one package to CommonJS avoids the flag; transpile-only
    // (isolatedModules) because type-checking a dependency's JavaScript adds seconds and finds nothing.
    // ts-jest 29.4 deprecates its own `isolatedModules` option; the tsconfig compiler option sets the same
    // transpile-only flag (ConfigSet.isolatedModules is read from the parsed tsconfig).
    "/node_modules/fast-check/.+\\.js$": [
      "ts-jest",
      { tsconfig: { allowJs: true, module: "commonjs", target: "es2022", isolatedModules: true } },
    ],
  },
  // Jest skips transforms for node_modules by default; fast-check is the one package that needs one.
  transformIgnorePatterns: ["/node_modules/(?!fast-check/)"],
  testPathIgnorePatterns: ignored,
  modulePathIgnorePatterns: ignored.filter((p) => p !== "/node_modules/"),
};

/** @type {import('jest').Config} */
export default {
  // S03 D23: coverage is collected from the two core layers and gated on the domain. Both options are global in
  // Jest (the coverage reporter reads globalConfig), so they live here rather than in a project. They only take
  // effect with --coverage, which the verify `unit` step passes; `npm run test:unit` and the integration project
  // run without it, so neither collects coverage nor checks the threshold.
  collectCoverageFrom: ["<rootDir>/backend/src/domain/**/*.ts", "<rootDir>/backend/src/application/**/*.ts"],
  coverageThreshold: {
    // The domain is pure and fully reachable from unit tests, so anything uncovered is a missing test. Branches
    // allow 5 % slack for defensive branches that a test can only reach by breaking a type.
    "./backend/src/domain/": { lines: 100, functions: 100, statements: 100, branches: 95 },
  },
  projects: [
    {
      ...shared,
      displayName: "unit",
      testMatch: [
        "<rootDir>/backend/test/unit/**/*.test.ts",
        "<rootDir>/backend/test/contract/**/*.test.ts",
        "<rootDir>/packages/*/test/**/*.test.ts",
        "<rootDir>/scripts/test/**/*.test.ts",
      ],
    },
    {
      ...shared,
      displayName: "integration",
      testMatch: ["<rootDir>/backend/test/integration/**/*.test.ts"],
      // S02 D17: DynamoDB Local in Docker for this project only. Project-level hooks run only when a test from the
      // project is selected, so `--selectProjects unit` never starts a container.
      globalSetup: "<rootDir>/backend/test/integration/globalSetup.ts",
      globalTeardown: "<rootDir>/backend/test/integration/globalTeardown.ts",
    },
  ],
};
