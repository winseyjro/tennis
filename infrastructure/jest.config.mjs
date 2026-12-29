// Jest config for the infrastructure workspace (design D6), run by `npm test -w infrastructure`. It is kept out of
// the root Jest projects because CDK tests synthesise and bundle, which is slower than the unit project.
const ignored = ["/node_modules/", "/cdk\\.out/"];
/** @type {import('jest').Config} */
export default {
  rootDir: import.meta.dirname,
  testEnvironment: "node",
  testMatch: ["<rootDir>/test/**/*.test.ts"],
  moduleFileExtensions: ["ts", "js", "json"],
  transform: {
    "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.json" }],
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
  modulePathIgnorePatterns: ["/cdk\\.out/"],
  // From the `cdk init` template: removes the temporary cdk.out directories each test's App.synth() creates.
  setupFilesAfterEnv: ["aws-cdk-lib/testhelpers/jest-autoclean"],
};
