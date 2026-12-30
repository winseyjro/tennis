import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider } from "react-aria-components";
import { LinkButton } from "../../src/ui/LinkButton";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
describe("S10 ui/LinkButton", () => {
  it("R21.6 renders a link that looks like a primary button by default", () => {
    render(<LinkButton href="/alerts">Edit alerts</LinkButton>);
    const link = screen.getByRole("link", { name: "Edit alerts" });
    expect(link).toHaveAttribute("href", "/alerts");
    expect(link).toHaveClass("bg-grass", "text-on-grass");
  });
  it("R21.6 navigates through React Aria's router on click and on Enter", async () => {
    const user = userEvent.setup();
    const navigate = jest.fn();
    render(
      <RouterProvider navigate={navigate}>
        <LinkButton href="/alerts" variant="secondary">
          Edit alerts
        </LinkButton>
      </RouterProvider>,
    );
    const link = screen.getByRole("link", { name: "Edit alerts" });
    expect(link).not.toHaveClass("bg-grass");
    await user.click(link);
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenNthCalledWith(1, "/alerts", undefined);
    expect(navigate).toHaveBeenNthCalledWith(2, "/alerts", undefined);
  });
  it("R21.6 a link that opens a new tab carries rel noopener noreferrer", () => {
    render(
      <LinkButton href="https://bookings.better.org.uk/location/highbury" target="_blank" variant="ghost">
        Book on Better
      </LinkButton>,
    );
    const rel = (screen.getByRole("link", { name: /Book on Better/ }).getAttribute("rel") ?? "").split(/\s+/);
    expect(rel).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
  });
  it("R22.5 is at least 44 × 44 px", () => {
    render(<LinkButton href="/sign-up">Create free account</LinkButton>);
    expectMinTargetSize(screen.getByRole("link", { name: "Create free account" }), 44);
  });
  it("R23.2 R23.3 has no axe violations and keeps the focus ring", async () => {
    render(
      <>
        <LinkButton href="/sign-up">Create free account</LinkButton>
        <LinkButton href="/sign-in" variant="secondary">
          Sign in
        </LinkButton>
      </>,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
