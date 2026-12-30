import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button } from "../../src/ui/Button";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
describe("S10 ui/Button", () => {
  it("R21.6 renders a native button that doesn't submit a form by default", async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button>Add time</Button>
      </form>,
    );
    const button = screen.getByRole("button", { name: "Add time" });
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
    await user.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("R21.6 calls onPress on click, Enter and Space", async () => {
    const user = userEvent.setup();
    const onPress = jest.fn();
    render(<Button onPress={onPress}>Save changes</Button>);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onPress).toHaveBeenCalledTimes(3);
  });
  it("R21.6 submits its form when type is submit", async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit">Sign in</Button>
      </form>,
    );
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  it("R21.6 a disabled button is disabled and ignores presses", async () => {
    const user = userEvent.setup();
    const onPress = jest.fn();
    render(
      <Button onPress={onPress} isDisabled>
        Save changes
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save changes" });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });
  it("R21.6 isPending shows a spinner, sets aria-busy, keeps the name and focus, and ignores presses", async () => {
    const user = userEvent.setup();
    const onPress = jest.fn();
    const onSubmit = jest.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" onPress={onPress} isPending>
          Save changes
        </Button>
      </form>,
    );
    const button = screen.getByRole("button", { name: /Save changes/ });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    // Still focusable, so keyboard and screen-reader users don't lose their place while the save runs.
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.click(button);
    expect(onPress).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    const spinner = button.querySelector(".animate-spin");
    expect(spinner).not.toBeNull();
    // The spinner is decoration: aria-busy carries the state.
    expect(spinner?.closest("[aria-hidden='true']")).not.toBeNull();
  });
  it("R21.6 the primary variant (the default) is grass with on-grass text; the others aren't grass", () => {
    render(
      <>
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger">Danger</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Primary" })).toHaveClass("bg-grass", "text-on-grass");
    for (const name of ["Secondary", "Ghost", "Danger"]) {
      expect(screen.getByRole("button", { name })).not.toHaveClass("bg-grass");
    }
    expect(screen.getByRole("button", { name: "Danger" }).className).toMatch(/\b(?:bg|text|border)-danger\b/);
  });
  it("R22.5 every button is at least 44 × 44 px", () => {
    render(
      <>
        <Button>Save changes</Button>
        <Button variant="ghost" aria-label="Remove time">
          ×
        </Button>
      </>,
    );
    for (const button of screen.getAllByRole("button")) expectMinTargetSize(button, 44);
  });
  it("R23.2 R23.3 has no axe violations in any state and keeps the focus ring", async () => {
    render(
      <>
        <Button>Save changes</Button>
        <Button variant="secondary" isDisabled>
          Disabled
        </Button>
        <Button variant="danger" isPending>
          Sign out everywhere
        </Button>
      </>,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
