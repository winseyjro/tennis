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
  // Every project shares rootDir, so each would instrument the frontend's files too. The frontend project owns them
  // (S10 R4.6); instrumenting them here as well, with a different transform, would merge two coverage maps per file.
  coveragePathIgnorePatterns: ["/node_modules/", "<rootDir>/frontend/"],
};

// Packages the frontend's tests load that ship only ESM, which Jest's CommonJS runtime can't require() (S10 R4.5).
// react-router 8 is ESM only and imports two ESM-only packages of its own, so those are listed with it.
// amazon-cognito-identity-js has a CommonJS build that Jest resolves today; it is listed because it is
// `"type": "module"` and its `.js` files would need the transform if an import path ever resolved to them.
const FRONTEND_ESM_PACKAGES = [
  "fast-check",
  "react-router",
  "@remix-run/route-pattern",
  "cookie-es",
  "amazon-cognito-identity-js",
];
const esmPackagePattern = FRONTEND_ESM_PACKAGES.map((name) => name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|");

/** @type {import('jest').Config} */
const frontend = {
  rootDir: import.meta.dirname,
  displayName: "frontend",
  testEnvironment: "jsdom",
  testMatch: ["<rootDir>/frontend/test/**/*.test.{ts,tsx}"],
  moduleFileExtensions: ["ts", "tsx", "js", "mjs", "cjs", "json"],
  transform: {
    // frontend/tsconfig.json sets module ESNext for Vite; ts-jest emits CommonJS for Jest regardless. The base
    // config's isolatedModules makes this transpile-only, as for the backend; `tsc --noEmit -p frontend` type-checks.
    "^.+\\.tsx?$": ["ts-jest", { tsconfig: "<rootDir>/frontend/tsconfig.json" }],
    // ts-jest, transpile-only as for fast-check in the shared config, with `import.meta` rewritten (see the file).
    [`/node_modules/(${esmPackagePattern})/.+\\.m?js$`]: [
      "<rootDir>/frontend/test/jest/esmPackageTransformer.mjs",
      { tsconfig: { allowJs: true, module: "commonjs", target: "es2022", isolatedModules: true } },
    ],
  },
  transformIgnorePatterns: [`/node_modules/(?!(${esmPackagePattern})/)`],
  // Vite resolves CSS and asset imports; under Jest they only need to load (stubs from task 4.2).
  moduleNameMapper: {
    "\\.css$": "<rootDir>/frontend/test/stubs/style.ts",
    "\\.(svg|png|jpe?g|gif|webp|avif|ico|woff2?)$": "<rootDir>/frontend/test/stubs/file.ts",
  },
  setupFiles: ["<rootDir>/frontend/test/jest/setupEnvironment.cjs"],
  // Registers the jest-dom matchers (toBeInTheDocument, toHaveAccessibleName, ...) on Jest's expect.
  setupFilesAfterEnv: ["@testing-library/jest-dom"],
  // frontend/test/build/ reads frontend/dist, so it belongs to the frontend-build project below.
  testPathIgnorePatterns: [...ignored, "<rootDir>/frontend/test/build/"],
  modulePathIgnorePatterns: ignored.filter((p) => p !== "/node_modules/"),
  // The frontend's tests import a few backend modules for agreement checks (S10 Property 3, the landing drift
  // test); backend coverage comes from the backend's own tests only.
  coveragePathIgnorePatterns: ["/node_modules/", "<rootDir>/backend/"],
};

// The tests of what `npm run build -w frontend` writes to frontend/dist (S10 R30, your decision in task 15.1). The
// verify `unit` step runs before `frontend-build` (R5.1), so these would read a missing or stale dist there; the
// `frontend-build` step runs this project straight after the build instead. Same transforms and jsdom (for
// DOMParser) as the frontend project, and no coverage: the files under test are build output.
/** @type {import('jest').Config} */
const frontendBuild = {
  ...frontend,
  displayName: "frontend-build",
  testMatch: ["<rootDir>/frontend/test/build/**/*.test.{ts,tsx}"],
  testPathIgnorePatterns: ignored,
};

/** @type {import('jest').Config} */
export default {
  // S03 D23: coverage is collected from the two core layers and gated on the domain. Both options are global in
  // Jest (the coverage reporter reads globalConfig), so they live here rather than in a project. They only take
  // effect with --coverage, which the verify `unit` step passes; `npm run test:unit` and the integration project
  // run without it, so neither collects coverage nor checks the threshold.
  // S10 R4.6 adds the frontend's pure model and lib folders.
  collectCoverageFrom: [
    "<rootDir>/backend/src/domain/**/*.ts",
    "<rootDir>/backend/src/application/**/*.ts",
    "<rootDir>/frontend/src/features/*/model/**/*.{ts,tsx}",
    "<rootDir>/frontend/src/lib/**/*.{ts,tsx}",
  ],
  coverageThreshold: {
    // The domain is pure and fully reachable from unit tests, so anything uncovered is a missing test. Branches
    // allow 5 % slack for defensive branches that a test can only reach by breaking a type.
    // S10 R4.6 holds the frontend's lib/ and every feature's model/ to the same bar. A key with a wildcard is a glob,
    // which Jest matches against files and checks file by file (a folder glob matches no file and fails the run), so
    // each model file must meet the bar on its own and a new feature's model/ is covered with no new key.
    "./backend/src/domain/": { lines: 100, functions: 100, statements: 100, branches: 95 },
    "./frontend/src/lib/": { lines: 100, functions: 100, statements: 100, branches: 95 },
    "./frontend/src/features/*/model/**/*.{ts,tsx}": { lines: 100, functions: 100, statements: 100, branches: 95 },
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
    frontend,
    frontendBuild,
  ],
};
