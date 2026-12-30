import { render } from "@testing-library/react";
import { Skeleton } from "../../src/ui/Skeleton";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
describe("S10 ui/Skeleton", () => {
  it("R7.5 renders a placeholder block hidden from screen readers, sized by the caller", () => {
    const { container } = render(<Skeleton className="h-6 w-40" />);
    const block = container.firstElementChild;
    expect(block).toHaveAttribute("aria-hidden", "true");
    expect(block).toHaveClass("h-6", "w-40");
    expect(block).toBeEmptyDOMElement();
  });
  it("R21.7 pulses through an animate- utility, which base.css switches off under reduced motion", () => {
    const { container } = render(<Skeleton className="h-6 w-40" />);
    expect(container.firstElementChild?.className).toMatch(/(?:^|\s)(?:motion-safe:)?animate-pulse(?:\s|$)/);
  });
  it("R21.6 takes no focus", () => {
    const { container } = render(<Skeleton className="h-6 w-40" />);
    expect(container.querySelectorAll("[tabindex], a, button, input")).toHaveLength(0);
  });
  it("R23.2 has no axe violations", async () => {
    render(
      <div aria-busy="true">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>,
    );
    await expectNoAxeViolations();
  });
});
