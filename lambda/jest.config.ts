import type { Config } from "jest";

const config: Config = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.test.ts"],
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  // Map the types path so Jest resolves it the same way tsc does
  moduleNameMapper: {
    "^../types/(.*)$": "<rootDir>/types/$1",
  },
};

export default config;
