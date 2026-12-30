// The ui/ tests' class-based checks (task 6.3), checked on fixed markup so a broken helper can't pass a component.
import { render, screen } from "@testing-library/react";
import { expectFocusRingKept, expectMinTargetSize, guaranteedSize, livePoliteness } from "./uiAssertions";
function element(className: string): HTMLElement {
  const div = document.createElement("div");
  div.className = className;
  return div;
}
describe("R22.5 guaranteedSize and expectMinTargetSize", () => {
  it.each([
    ["h-11 w-11", { height: 44, width: 44 }],
    ["size-6", { height: 24, width: 24 }],
    ["min-h-11 min-w-11 px-3", { height: 44, width: 44 }],
    ["min-h-[44px] w-full", { height: 44, width: Number.POSITIVE_INFINITY }],
    ["h-12 flex-1", { height: 48, width: Number.POSITIVE_INFINITY }],
    // Responsive variants don't count: the smallest screen gets the unprefixed classes.
    ["md:h-11 md:w-11", { height: 0, width: 0 }],
    ["p-4", { height: 0, width: 0 }],
  ])("%s guarantees %o", (className, size) => {
    expect(guaranteedSize(element(className))).toEqual(size);
  });
  it("passes at the size and fails below it", () => {
    expectMinTargetSize(element("size-11"), 44);
    expect(() => expectMinTargetSize(element("h-11 w-10"), 44)).toThrow();
    expect(() => expectMinTargetSize(element("size-5"), 24)).toThrow();
  });
});
describe("R23.3 expectFocusRingKept", () => {
  it("fails on any utility that removes the outline, under any variant", () => {
    for (const className of ["outline-none", "focus:outline-none", "focus-visible:outline-hidden", "!outline-0"]) {
      const { unmount } = render(<button type="button" className={className} />);
      expect(() => expectFocusRingKept()).toThrow();
      unmount();
    }
  });
  it("passes when the ring is left alone", () => {
    render(<button type="button" className="rounded-control outline-offset-2" />);
    expectFocusRingKept();
  });
});
describe("R23.6 livePoliteness", () => {
  it("reads the nearest live region, with explicit aria-live winning over the role", () => {
    render(
      <>
        <div role="status">
          <span>Saved</span>
        </div>
        <div role="alert">
          <span>Failed</span>
        </div>
        <div role="alert" aria-live="polite">
          <span>Overridden</span>
        </div>
        <p>Static</p>
      </>,
    );
    expect(livePoliteness(screen.getByText("Saved"))).toBe("polite");
    expect(livePoliteness(screen.getByText("Failed"))).toBe("assertive");
    expect(livePoliteness(screen.getByText("Overridden"))).toBe("polite");
    expect(livePoliteness(screen.getByText("Static"))).toBe("off");
  });
});
