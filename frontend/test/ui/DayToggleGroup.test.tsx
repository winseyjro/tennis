import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DayToggleGroup } from "../../src/ui/DayToggleGroup";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
// Days are numbered as the API numbers them, 0 (Sunday) to 6 (Saturday) (R15.1), and shown Monday first.
const MONDAY_FIRST = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEKDAYS = [1, 2, 3, 4, 5];
function lastDays(onChange: jest.Mock): number[] {
  return [...(onChange.mock.lastCall?.[0] as number[])].sort((a, b) => a - b);
}
describe("S10 ui/DayToggleGroup", () => {
  it("R21.6 renders seven chips, Monday first, named with the full day name", () => {
    render(<DayToggleGroup label="Days" value={[]} onChange={() => undefined} />);
    const chips = within(screen.getByRole("group", { name: "Days" })).getAllByRole("checkbox");
    expect(chips).toHaveLength(7);
    chips.forEach((chip, index) => expect(chip).toHaveAccessibleName(MONDAY_FIRST[index]));
  });
  it("R21.6 shows the selected days, with Sunday as day 0", () => {
    render(<DayToggleGroup label="Days" value={[...WEEKDAYS, 0]} onChange={() => undefined} />);
    const checked = screen.getAllByRole("checkbox").filter((chip) => (chip as HTMLInputElement).checked);
    expect(checked).toHaveLength(6);
    expect(screen.getByRole("checkbox", { name: "Saturday" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Sunday" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Monday" })).toBeChecked();
  });
  it("R21.6 pressing a chip adds or removes its day", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<DayToggleGroup label="Days" value={WEEKDAYS} onChange={onChange} />);
    await user.click(screen.getByRole("checkbox", { name: "Saturday" }));
    expect(lastDays(onChange)).toEqual([1, 2, 3, 4, 5, 6]);
    await user.click(screen.getByRole("checkbox", { name: "Sunday" }));
    expect(lastDays(onChange)).toEqual([0, 1, 2, 3, 4, 5]);
    await user.click(screen.getByRole("checkbox", { name: "Monday" }));
    expect(lastDays(onChange)).toEqual([2, 3, 4, 5]);
  });
  it("R21.6 Tab reaches each chip and Space toggles it", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<DayToggleGroup label="Days" value={[]} onChange={onChange} />);
    await user.tab();
    expect(screen.getByRole("checkbox", { name: "Monday" })).toHaveFocus();
    await user.keyboard(" ");
    expect(lastDays(onChange)).toEqual([1]);
    await user.tab();
    expect(screen.getByRole("checkbox", { name: "Tuesday" })).toHaveFocus();
  });
  it("R21.6 a disabled group ignores presses", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<DayToggleGroup label="Days" value={[]} onChange={onChange} isDisabled />);
    await user.click(screen.getByRole("checkbox", { name: "Monday" }));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("R23.4 the group's error is linked through aria-describedby", () => {
    render(<DayToggleGroup label="Days" value={[]} onChange={() => undefined} errorMessage="Pick at least one day" />);
    expect(screen.getByRole("group", { name: "Days" })).toHaveAccessibleDescription(
      expect.stringContaining("Pick at least one day"),
    );
    expect(screen.getByText("Pick at least one day")).toBeVisible();
  });
  it("R22.5 each day chip (its label) is at least 44 × 44 px", () => {
    render(<DayToggleGroup label="Days" value={[]} onChange={() => undefined} />);
    for (const chip of screen.getAllByRole("checkbox")) {
      const target = chip.closest("label");
      expect(target).not.toBeNull();
      expectMinTargetSize(target as HTMLElement, 44);
    }
  });
  it("R23.2 R23.3 has no axe violations with days chosen and with an error, and keeps the focus ring", async () => {
    render(
      <>
        <DayToggleGroup label="Days" value={[6, 0]} onChange={() => undefined} />
        <DayToggleGroup label="Other days" value={[]} onChange={() => undefined} errorMessage="Pick at least one day" />
      </>,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
