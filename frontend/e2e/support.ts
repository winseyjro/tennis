// What every smoke-suite screen is checked for (S10 R28.4): axe (R23.1), no horizontal scroll at 320 px and 1440 px
// (R22.1) and no Content Security Policy violation (R24.4, Property 8). Also the test user's credentials.
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * axe-core's browser build, evaluated in the page by page.evaluate. Not page.addScriptTag: an injected inline
 * <script> is exactly what the Csp blocks, so the check would break the policy it is there to watch.
 */
const AXE_SOURCE: string = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

/** WCAG 2.2 level AA and axe's best practices, as the component tests use (R23.1, R23.2). */
const AXE_TAGS: readonly string[] = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa", "best-practice"];

/** The narrowest and widest widths the layout must fit (R22.1). */
const WIDTHS: readonly number[] = [320, 1440];

/** The binding the page reports each `securitypolicyviolation` event through. */
const CSP_BINDING = "__reportCspViolation";

/** The Csp violations seen in one page's life, across every navigation and reload. */
export interface CspWatch {
  readonly violations: string[];
}

/**
 * Starts recording Csp violations (Property 8). Call it before the first navigation. The listener goes in through an
 * init script, which Playwright adds outside the page's policy, so it is in place before any of the app's code runs,
 * on every document the page loads. The console check is a backstop in case the listener misses one.
 */
export async function watchCsp(page: Page): Promise<CspWatch> {
  const violations: string[] = [];
  await page.exposeBinding(CSP_BINDING, (_source, violation: string) => {
    violations.push(violation);
  });
  await page.addInitScript((binding: string) => {
    document.addEventListener(
      "securitypolicyviolation",
      (event: SecurityPolicyViolationEvent) => {
        const report = (window as unknown as Record<string, (violation: string) => Promise<void>>)[binding];
        void report?.(
          `${event.effectiveDirective} blocked ${event.blockedURI || "inline content"} ` +
            `(${event.sourceFile || document.URL}:${event.lineNumber})`,
        );
      },
      true,
    );
  }, CSP_BINDING);
  page.on("console", (message) => {
    if (/Refused to .*Content Security Policy/i.test(message.text())) violations.push(`console: ${message.text()}`);
  });
  return { violations };
}

/** Runs axe over the whole document, colour contrast and landmarks included, and fails on any violation. */
export async function expectNoAxeViolations(page: Page): Promise<void> {
  // A client-side route change keeps the window, so axe is loaded once per document.
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(AXE_SOURCE);
  const found: string[] = await page.evaluate(async (tags: readonly string[]) => {
    const { axe } = window as unknown as { axe: typeof import("axe-core") };
    const results = await axe.run(document, {
      runOnly: { type: "tag", values: [...tags] },
      resultTypes: ["violations"],
    });
    return results.violations.map(
      (violation) =>
        `${violation.id}: ${violation.help} (${violation.nodes.map((node) => node.target.join(" ")).join(", ")})`,
    );
  }, AXE_TAGS);
  expect(found, "axe violations").toEqual([]);
}

/** Checks that the page doesn't scroll sideways at 320 px or 1440 px, then puts the project's viewport back. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const original = page.viewportSize();
  if (original === null) throw new Error("the project has no fixed viewport to restore");
  try {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: original.height });
      await expect
        .poll(
          () =>
            page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
          { message: `horizontal overflow at ${width} px (scrollWidth minus clientWidth)` },
        )
        .toBeLessThanOrEqual(0);
    }
  } finally {
    await page.setViewportSize(original);
  }
}

/** The screen's one <h1>. */
export function screenHeading(page: Page): Locator {
  return page.getByRole("heading", { level: 1 });
}

/**
 * The per-screen checks of R28.4. Waits until nothing in <main> is still loading, so axe sees the finished screen
 * rather than its skeleton.
 */
export async function checkScreen(page: Page, csp: CspWatch, screen: string): Promise<void> {
  await test.step(`${screen}: axe, 320 px and 1440 px, no CSP violation`, async () => {
    await expect(screenHeading(page)).toBeVisible();
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    await expectNoAxeViolations(page);
    await expectNoHorizontalScroll(page);
    expect(csp.violations, `CSP violations up to ${screen}`).toEqual([]);
  });
}

/**
 * React Aria's checkboxes and switches keep the real <input> visually hidden inside a <label>, so a pointer press
 * lands on the label, as a person's tap does.
 */
export async function press(control: Locator): Promise<void> {
  await control.locator("xpath=ancestor::label[1]").click();
}

export interface TestUser {
  readonly email: string;
  readonly password: string;
}

/**
 * The project's own test user. Each project runs the first-run setup, which only a user with no saved preferences
 * sees (R13.6), so the projects can't share one: `E2E_EMAIL` is a base address, and each project signs in as its
 * plus-addressed variant, for example `courtping-e2e+pixel-8@example.com`. `E2E_PASSWORD` is the one password all
 * three were given. Neither value appears in any message.
 */
export function testUser(projectName: string): TestUser {
  const base: string | undefined = process.env["E2E_EMAIL"];
  const password: string | undefined = process.env["E2E_PASSWORD"];
  const missing: string[] = [
    ...(base === undefined || base === "" ? ["E2E_EMAIL"] : []),
    ...(password === undefined || password === "" ? ["E2E_PASSWORD"] : []),
  ];
  if (base === undefined || password === undefined || missing.length > 0) {
    throw new Error(
      `Set ${missing.join(" and ")} to the test users' base address and password before running the smoke suite ` +
        "(S10 task 20.4).",
    );
  }
  const at: number = base.lastIndexOf("@");
  if (at < 1 || base.slice(0, at).includes("+")) {
    throw new Error("E2E_EMAIL must be a plain address with no + part; each project adds +<project> itself.");
  }
  return { email: `${base.slice(0, at)}+${projectSlug(projectName)}${base.slice(at)}`, password };
}

/** "iPhone 15" → "iphone-15", "Desktop Chrome" → "desktop-chrome". */
export function projectSlug(projectName: string): string {
  return projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
