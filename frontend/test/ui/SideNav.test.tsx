import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider } from "react-aria-components";
import { SideNav } from "../../src/ui/SideNav";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
const icon = <svg aria-hidden="true" data-icon="" />;
const ITEMS = [
  { href: "/home", label: "Home", icon },
  { href: "/alerts", label: "Alerts", icon },
  { href: "/history", label: "History", icon },
  { href: "/account", label: "Account", icon },
];
// The left sidebar from 1024 px is vertical; the 768 to 1023 px top bar reuses it horizontally (R13.7).
describe.each(["vertical", "horizontal"] as const)("S10 ui/SideNav (%s)", (orientation) => {
  function renderNav(currentHref: string, navigate: (path: string) => void = () => undefined) {
    return render(
      <RouterProvider navigate={navigate}>
        <SideNav items={ITEMS} currentHref={currentHref} orientation={orientation} />
      </RouterProvider>,
    );
  }
  it("R13.7 is a 'Main' navigation landmark with one link per item, in order", () => {
    renderNav("/home");
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/home", "/alerts", "/history", "/account"]);
    links.forEach((link, index) => expect(link).toHaveAccessibleName(ITEMS[index]?.label));
  });
  it("R13.7 marks only the current item with aria-current=page", () => {
    renderNav("/account");
    expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current", "page");
  });
  it("R13.7 navigates through React Aria's router on press and on Enter", async () => {
    const user = userEvent.setup();
    const navigate = jest.fn();
    renderNav("/home", navigate);
    await user.click(screen.getByRole("link", { name: "History" }));
    expect(navigate).toHaveBeenLastCalledWith("/history", undefined);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenLastCalledWith("/account", undefined);
  });
  it("R22.5 each link is at least 24 × 24 px", () => {
    renderNav("/home");
    for (const link of screen.getAllByRole("link")) expectMinTargetSize(link, 24);
  });
  it("R23.2 R23.3 has no axe violations and keeps the focus ring", async () => {
    renderNav("/alerts");
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
