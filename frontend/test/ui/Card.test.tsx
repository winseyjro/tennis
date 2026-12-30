import { render, screen } from "@testing-library/react";
import { Card } from "../../src/ui/Card";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
describe("S10 ui/Card", () => {
  it("R21.6 renders its children on a surface with a 1 px court line and the card radius", () => {
    render(
      <Card>
        <p>Sat 2 Jan, 21:58 · 3 slots</p>
      </Card>,
    );
    const card = screen.getByText("Sat 2 Jan, 21:58 · 3 slots").parentElement;
    expect(card).toHaveClass("bg-surface", "border", "border-line", "rounded-card");
  });
  it("R21.6 adds the caller's classes", () => {
    render(
      <Card className="bg-grass text-on-grass">
        <p>Alerts on</p>
      </Card>,
    );
    expect(screen.getByText("Alerts on").parentElement).toHaveClass("bg-grass", "text-on-grass", "rounded-card");
  });
  it("R21.6 renders as the given element, so a labelled section is a region landmark", () => {
    render(
      <Card as="section" aria-labelledby="latest">
        <h2 id="latest">Latest alert</h2>
      </Card>,
    );
    expect(screen.getByRole("region", { name: "Latest alert" }).tagName).toBe("SECTION");
  });
  it("R23.2 has no axe violations", async () => {
    render(
      <>
        <Card>
          <p>A card</p>
        </Card>
        <Card as="section" aria-labelledby="status">
          <h2 id="status">Alerts on</h2>
        </Card>
      </>,
    );
    await expectNoAxeViolations();
  });
});
