import { render, screen } from "@testing-library/react";
import { EmptyState } from "../../src/ui/EmptyState";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
describe("S10 ui/EmptyState", () => {
  it("R21.6 shows a level 2 heading by default, its description and its action", () => {
    render(
      <EmptyState title="No alerts yet" action={<a href="/alerts">Edit alerts</a>}>
        We'll email you the moment a court opens up.
      </EmptyState>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "No alerts yet" })).toBeInTheDocument();
    expect(screen.getByText("We'll email you the moment a court opens up.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit alerts" })).toHaveAttribute("href", "/alerts");
  });
  it("R21.6 takes the heading level the page needs", () => {
    render(<EmptyState title="Nothing sent yet" headingLevel={3} />);
    expect(screen.getByRole("heading", { level: 3, name: "Nothing sent yet" })).toBeInTheDocument();
  });
  it("R21.6 any illustration or icon is hidden from screen readers", () => {
    const { container } = render(<EmptyState title="No alerts yet" />);
    for (const svg of Array.from(container.querySelectorAll("svg"))) {
      expect(svg.closest("[aria-hidden='true']")).not.toBeNull();
    }
  });
  it("R23.2 has no axe violations", async () => {
    render(
      <EmptyState title="No alerts yet" action={<a href="/alerts">Edit alerts</a>}>
        We'll email you the moment a court opens up.
      </EmptyState>,
    );
    await expectNoAxeViolations();
  });
});
