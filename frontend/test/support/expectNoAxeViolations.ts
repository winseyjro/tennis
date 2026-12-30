// The axe-core check every component test ends with (S10 R23.2). Written in task 6.3 for the ui/ tests; every
// later component test calls it too.
import axe from "axe-core";
// The rule sets for WCAG 2.2 level AA (R23.1) and axe's best practices.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa", "best-practice"];
export interface AxeCheckOptions {
  /**
   * Also run axe's `region` rule (all content inside landmarks). Off by default because most tests render a
   * component or screen without the app shell's landmarks; the shell's own tests turn it on.
   */
  readonly checkLandmarks?: boolean;
}
/**
 * Runs axe over `context` (default `document.body`, so portalled dialogs, popovers and toasts are included) and
 * fails with each violation's rule, summary and element selectors.
 *
 * Two rules are off because jsdom can't evaluate them, and the smoke suite runs both in real browsers:
 * - `color-contrast`: jsdom loads no stylesheet and does no layout. Property 7 checks every token pair instead.
 * - `label-content-name-mismatch`: its icon-ligature check draws text on a canvas, which jsdom lacks, so the check
 *   throws and axe files the node under "incomplete"; it would never report a violation here, only noise.
 * Page-level rules (`html-has-lang`, `document-title`, `landmark-one-main`) select `<html>`, which a
 * `document.body` context doesn't include.
 */
export async function expectNoAxeViolations(
  context: Element = document.body,
  options: AxeCheckOptions = {},
): Promise<void> {
  const stylesBefore = new Set(document.head.querySelectorAll("style"));
  const results = await axe.run(context, {
    runOnly: { type: "tag", values: TAGS },
    rules: {
      "color-contrast": { enabled: false },
      "label-content-name-mismatch": { enabled: false },
      region: { enabled: options.checkLandmarks ?? false },
    },
    resultTypes: ["violations"],
  });
  // axe's elementsFromPoint polyfill for jsdom appends `<style>* { pointer-events: all }</style>` to <head> and
  // leaves it there. Removing what the run added keeps the R24.6 "no <style> element" checks about the app's code.
  for (const style of Array.from(document.head.querySelectorAll("style"))) {
    if (!stylesBefore.has(style)) style.remove();
  }
  const found = results.violations.map(
    (violation) =>
      `${violation.id}: ${violation.help} (${violation.nodes.map((node) => node.target.join(" ")).join(", ")})`,
  );
  expect(found).toEqual([]);
}
