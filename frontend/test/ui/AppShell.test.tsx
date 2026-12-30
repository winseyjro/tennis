import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppShell } from "../../src/ui/AppShell";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept } from "./uiAssertions";
function renderShell() {
  return render(
    <AppShell
      header={<span>CourtPing</span>}
      navigation={
        <nav aria-label="Main">
          <a href="/home">Home</a>
          <a href="/alerts">Alerts</a>
        </nav>
      }
    >
      <h1>Alerts</h1>
      <button type="button">Save changes</button>
    </AppShell>,
  );
}
describe("S10 ui/AppShell", () => {
  it("R21.6 lays out a banner, the navigation and the main content", () => {
    renderShell();
    expect(screen.getByRole("banner")).toHaveTextContent("CourtPing");
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "main");
    expect(main).toContainElement(screen.getByRole("heading", { level: 1, name: "Alerts" }));
  });
  it("R23.3 the skip link is the first focusable element and moves focus to the main content", async () => {
    const user = userEvent.setup();
    renderShell();
    await user.tab();
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("main")).toHaveFocus();
    // Focus moved into main, so the next Tab lands on main's first control rather than the navigation.
    await user.tab();
    expect(screen.getByRole("button", { name: "Save changes" })).toHaveFocus();
  });
  it("R22.3 fills the dynamic viewport height and never uses vh-based screen heights", () => {
    const { container } = renderShell();
    const classes = [container, ...Array.from(container.querySelectorAll("*"))].flatMap((element) =>
      Array.from(element.classList),
    );
    expect(classes.some((name) => /^(?:min-)?h-dvh$/.test(name))).toBe(true);
    expect(classes.filter((name) => /(?:^|:)(?:min-)?h-screen$/.test(name))).toEqual([]);
  });
  it("R21.6 renders without a header or navigation", () => {
    render(
      <AppShell>
        <h1>Not found</h1>
      </AppShell>,
    );
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(screen.getByRole("main")).toContainElement(screen.getByRole("heading", { level: 1 }));
  });
  it("R23.2 R23.3 has no axe violations, with all content inside landmarks, and keeps the focus ring", async () => {
    renderShell();
    expectFocusRingKept();
    await expectNoAxeViolations(document.body, { checkLandmarks: true });
  });
});
