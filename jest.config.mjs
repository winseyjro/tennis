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
  },
  testPathIgnorePatterns: ignored,
  modulePathIgnorePatterns: ignored.filter((p) => p !== "/node_modules/"),
};

/** @type {import('jest').Config} */
export default {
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
    },
  ],
};
