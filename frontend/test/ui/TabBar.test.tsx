import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider } from "react-aria-components";
import { TabBar } from "../../src/ui/TabBar";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
// The signed-in destinations of R13.7; the icon is any element, here a decorative SVG.
const icon = <svg aria-hidden="true" data-icon="" />;
const ITEMS = [
  { href: "/home", label: "Home", icon },
  { href: "/alerts", label: "Alerts", icon },
  { href: "/history", label: "History", icon },
  { href: "/account", label: "Account", icon },
];
function renderTabBar(currentHref: string, navigate: (path: string) => void = () => undefined) {
  return render(
    <RouterProvider navigate={navigate}>
      <TabBar items={ITEMS} currentHref={currentHref} />
    </RouterProvider>,
  );
}
describe("S10 ui/TabBar", () => {
  it("R13.7 is a 'Main' navigation landmark with one link per item, in order, named by its visible label", () => {
    renderTabBar("/home");
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/home", "/alerts", "/history", "/account"]);
    links.forEach((link, index) => {
      expect(link).toHaveAccessibleName(ITEMS[index]?.label);
      expect(link).toHaveTextContent(ITEMS[index]?.label ?? "");
    });
  });
  it("R13.7 marks only the current item with aria-current=page", () => {
    renderTabBar("/history");
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute("aria-current", "page");
    for (const name of ["Home", "Alerts", "Account"]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute("aria-current", "page");
    }
  });
  it("R13.7 navigates through React Aria's router on press and on Enter", async () => {
    const user = userEvent.setup();
    const navigate = jest.fn();
    renderTabBar("/home", navigate);
    await user.click(screen.getByRole("link", { name: "Alerts" }));
    expect(navigate).toHaveBeenLastCalledWith("/alerts", undefined);
    await user.tab();
    expect(screen.getByRole("link", { name: "History" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenLastCalledWith("/history", undefined);
  });
  it("R22.5 each tab is at least 44 × 44 px", () => {
    renderTabBar("/home");
    for (const link of screen.getAllByRole("link")) expectMinTargetSize(link, 44);
  });
  it("R22.3 pads by the bottom safe-area inset", () => {
    renderTabBar("/home");
    const nav = screen.getByRole("navigation", { name: "Main" });
    const padded = [nav, ...Array.from(nav.querySelectorAll("*"))].some((element) =>
      Array.from(element.classList).some((name) => /^pb-safe(?:-\d+)?$/.test(name)),
    );
    expect(padded).toBe(true);
  });
  it("R23.2 R23.3 has no axe violations and keeps the focus ring", async () => {
    renderTabBar("/alerts");
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
