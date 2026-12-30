// Class-based checks shared by the ui/ component tests (S10 task 6.3). jsdom loads no stylesheet and does no
// layout, so sizes and the focus ring are checked through the Tailwind classes that produce them.
// Tailwind 4's spacing step is 0.25rem (4 px), so `h-11` is 44 px and `size-6` is 24 px.
const PX_PER_STEP = 4;
// Unprefixed classes only: mobile-first, so a responsive variant (`md:h-8`) never counts towards the smallest screen.
const SIZE_CLASS = /^(?:min-)?(h|w|size)-(?:(\d+(?:\.\d+)?)|\[(\d+(?:\.\d+)?)px\])$/;
// A control that fills its row (a full-width card, an equal-width tab) is wide enough on any screen from 320 px.
const FILLS_ROW = new Set(["w-full", "min-w-full", "flex-1", "grow", "basis-full"]);
/** The minimum height and width, in CSS px, that an element's own unprefixed Tailwind classes guarantee. */
export function guaranteedSize(element: Element): { height: number; width: number } {
  let height = 0;
  let width = 0;
  for (const name of Array.from(element.classList)) {
    if (FILLS_ROW.has(name)) {
      width = Number.POSITIVE_INFINITY;
      continue;
    }
    const match = SIZE_CLASS.exec(name);
    if (!match) continue;
    const px = match[2] !== undefined ? Number(match[2]) * PX_PER_STEP : Number(match[3]);
    if (match[1] !== "w") height = Math.max(height, px);
    if (match[1] !== "h") width = Math.max(width, px);
  }
  return { height, width };
}
/**
 * R22.5: the element's classes guarantee a target of at least `px` × `px` CSS px (44 for the primary touch
 * controls, 24 for every other control). Padding alone doesn't count, because it depends on the content.
 */
export function expectMinTargetSize(element: Element, px: 24 | 44): void {
  const { height, width } = guaranteedSize(element);
  // The class list is in both objects so a failure shows which element and classes fell short.
  expect({ className: element.className, atLeast: height >= px && width >= px }).toEqual({
    className: element.className,
    atLeast: true,
  });
}
// Utilities that remove the outline base.css draws on :focus-visible and [data-focus-visible].
const RING_REMOVERS = new Set(["outline-none", "outline-hidden", "outline-0"]);
/**
 * R23.3: no rendered element removes the grass focus ring base.css gives every focusable element, under any
 * variant (`focus:outline-none`, `focus-visible:outline-hidden`, `!outline-none`).
 */
export function expectFocusRingKept(root: Element = document.body): void {
  const removers: string[] = [];
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const name of Array.from(element.classList)) {
      const utility = (name.split(":").pop() ?? "").replace(/^!/, "");
      if (RING_REMOVERS.has(utility)) removers.push(name);
    }
  }
  expect(removers).toEqual([]);
}
/**
 * How a screen reader announces changes inside `element`: the politeness of its nearest live-region ancestor
 * (itself included). `role="status"` and `role="log"` are polite and `role="alert"` assertive by default; an explicit
 * `aria-live` wins.
 */
export function livePoliteness(element: Element | null): "polite" | "assertive" | "off" {
  for (let node = element; node; node = node.parentElement) {
    const live = node.getAttribute("aria-live");
    if (live === "polite" || live === "assertive" || live === "off") return live;
    const role = node.getAttribute("role");
    if (role === "status" || role === "log") return "polite";
    if (role === "alert") return "assertive";
  }
  return "off";
}
/**
 * R24.6: nothing rendered so far has added a `<style>` element. React Aria's two fixed blocks, which the CSP allows by
 * hash (D43), never appear in jsdom: usePress skips its block under NODE_ENV=test and usePreventScroll adds its block
 * only on iOS. So any `<style>` seen here comes from something else.
 */
export function expectNoStyleElements(): void {
  expect(document.querySelectorAll("style")).toHaveLength(0);
}
