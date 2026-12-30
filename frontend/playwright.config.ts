// The Playwright smoke and search suites (S10 R28.4, R28.5, R28.10; design D6). The user runs them against a deployed
// stage in task 20.4; `verify` never does, because they need a live site and Cognito test users. The suites make no
// AWS call of their own and need no AWS credentials: only creating and deleting the test users does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/** package.json's `config.devSite`, which `config:dev` reads too, so the dev site's URL is written in one place. */
function devSite(): string {
  const manifest = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")) as {
    readonly config?: { readonly devSite?: unknown };
  };
  const site: unknown = manifest.config?.devSite;
  if (typeof site !== "string") throw new Error("frontend/package.json has no config.devSite");
  return site;
}

const SMOKE = "smoke.spec.ts";
const SEARCH = "search.spec.ts";

export default defineConfig({
  testDir: "./e2e",
  // One test at a time: every project hits the same stage, whose API allows 2 requests a second with a burst of 10.
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  // A smoke test signs in and walks every screen against a real stage, so it gets more than the 30 s default.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  // The list reporter, with traces and video off: an HTML report or a trace records every typed value, and the test
  // user's password must not be written anywhere. A failure screenshot shows the password field masked.
  reporter: "list",
  use: {
    baseURL: process.env["BASE_URL"] ?? devSite(),
    trace: "off",
    video: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "iPhone 15", use: { ...devices["iPhone 15"] }, testMatch: SMOKE },
    { name: "Pixel 8", use: { ...devices["Pixel 8"] }, testMatch: SMOKE },
    // The search checks are HTTP answers that don't depend on the device, so one project runs them.
    { name: "Desktop Chrome", use: { ...devices["Desktop Chrome"] }, testMatch: [SMOKE, SEARCH] },
  ],
});
