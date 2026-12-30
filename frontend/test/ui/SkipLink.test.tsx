import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SkipLink } from "../../src/ui/SkipLink";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept } from "./uiAssertions";
function Page({ targetId }: { targetId?: string }) {
  return (
    <>
      <SkipLink targetId={targetId} />
      <nav aria-label="Main">
        <a href="/home">Home</a>
      </nav>
      <main id={targetId ?? "main"} tabIndex={-1}>
        <h1>Alerts</h1>
      </main>
    </>
  );
}
describe("S10 ui/SkipLink", () => {
  it("R23.3 is a 'Skip to content' link to #main", () => {
    render(<Page />);
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
  });
  it("R23.3 is visually hidden until it has focus", () => {
    render(<Page />);
    const link = screen.getByRole("link", { name: "Skip to content" });
    expect(link).toHaveClass("sr-only");
    expect(link.className).toMatch(/(?:^|\s)focus(?:-visible)?:not-sr-only(?:\s|$)/);
  });
  it("R23.3 Enter moves focus to the main content", async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.tab();
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("main")).toHaveFocus();
  });
  it("R23.3 a click moves focus to a custom target", async () => {
    const user = userEvent.setup();
    render(<Page targetId="content" />);
    const link = screen.getByRole("link", { name: "Skip to content" });
    expect(link).toHaveAttribute("href", "#content");
    await user.click(link);
    expect(screen.getByRole("main")).toHaveFocus();
  });
  it("R23.2 R23.3 has no axe violations and keeps the focus ring", async () => {
    render(<Page />);
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
