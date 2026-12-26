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
  },
  testPathIgnorePatterns: ignored,
  modulePathIgnorePatterns: ["/cdk\\.out/"],
  // From the `cdk init` template: removes the temporary cdk.out directories each test's App.synth() creates.
  setupFilesAfterEnv: ["aws-cdk-lib/testhelpers/jest-autoclean"],
};
