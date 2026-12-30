import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Switch } from "../../src/ui/Switch";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
describe("S10 ui/Switch", () => {
  it("R21.6 renders a switch named by its label that shows isSelected", () => {
    render(
      <>
        <Switch isSelected>Alerts on</Switch>
        <Switch isSelected={false}>Weekly summary</Switch>
      </>,
    );
    expect(screen.getByRole("switch", { name: "Alerts on" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Weekly summary" })).not.toBeChecked();
  });
  it("R21.6 pressing the label toggles it through onChange", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(
      <Switch isSelected onChange={onChange}>
        Alerts on
      </Switch>,
    );
    await user.click(screen.getByText("Alerts on"));
    expect(onChange).toHaveBeenCalledWith(false);
  });
  it("R21.6 Space toggles it from the keyboard", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(
      <Switch isSelected={false} onChange={onChange}>
        Alerts paused
      </Switch>,
    );
    await user.tab();
    expect(screen.getByRole("switch", { name: "Alerts paused" })).toHaveFocus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledWith(true);
  });
  it("R21.6 a disabled switch ignores presses", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(
      <Switch isSelected onChange={onChange} isDisabled>
        Alerts on
      </Switch>,
    );
    const control = screen.getByRole("switch", { name: "Alerts on" });
    expect(control).toBeDisabled();
    await user.click(screen.getByText("Alerts on"));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("R22.5 the pause switch's target (its label) is at least 44 × 44 px", () => {
    render(<Switch isSelected>Alerts on</Switch>);
    const target = screen.getByRole("switch", { name: "Alerts on" }).closest("label");
    expect(target).not.toBeNull();
    expectMinTargetSize(target as HTMLElement, 44);
  });
  it("R23.2 R23.3 has no axe violations on and off, and keeps the focus ring", async () => {
    render(
      <>
        <Switch isSelected>Alerts on</Switch>
        <Switch isSelected={false} isDisabled>
          Alerts paused
        </Switch>
      </>,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
