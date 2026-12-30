import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TimeSelect } from "../../src/ui/TimeSelect";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize, expectNoStyleElements } from "./uiAssertions";
const hh = (hour: number): string => `${String(hour).padStart(2, "0")}:00`;
// Starts are 00:00 to 23:00; ends are 01:00 to 24:00, with 24 shown as "Midnight" (R16.3).
const START_LABELS = Array.from({ length: 24 }, (_, hour) => hh(hour));
const END_LABELS = [...Array.from({ length: 23 }, (_, index) => hh(index + 1)), "Midnight"];
function optionNames(): string[] {
  return within(screen.getByRole("listbox")).getAllByRole("option").map((option) => option.textContent ?? "");
}
describe("S10 ui/TimeSelect", () => {
  it("R21.6 the trigger is named by its label and shows the chosen hour", () => {
    render(<TimeSelect label="From" kind="start" value={18} onChange={() => undefined} />);
    const trigger = screen.getByRole("button", { name: /From/ });
    expect(trigger).toHaveAccessibleName(expect.stringContaining("18:00"));
    expect(trigger).toHaveTextContent("18:00");
  });
  it("R16.3 a start offers 00:00 to 23:00", async () => {
    const user = userEvent.setup();
    render(<TimeSelect label="From" kind="start" value={18} onChange={() => undefined} />);
    await user.click(screen.getByRole("button", { name: /From/ }));
    expect(optionNames()).toEqual(START_LABELS);
  });
  it("R16.3 an end offers 01:00 to Midnight, and shows 24 as Midnight", async () => {
    const user = userEvent.setup();
    render(<TimeSelect label="To" kind="end" value={24} onChange={() => undefined} />);
    const trigger = screen.getByRole("button", { name: /To/ });
    expect(trigger).toHaveTextContent("Midnight");
    await user.click(trigger);
    expect(optionNames()).toEqual(END_LABELS);
  });
  it("R21.6 choosing an option by pointer reports its hour and closes the list", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<TimeSelect label="To" kind="end" value={22} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: /To/ }));
    await user.click(screen.getByRole("option", { name: "Midnight" }));
    expect(onChange).toHaveBeenCalledWith(24);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
  it("R21.6 the keyboard opens the list on the chosen hour, moves with the arrows and chooses with Enter", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<TimeSelect label="From" kind="start" value={18} onChange={onChange} />);
    await user.tab();
    expect(screen.getByRole("button", { name: /From/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "18:00" })).toHaveFocus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledWith(19);
  });
  it("R21.6 Escape closes the list without a change", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<TimeSelect label="From" kind="start" value={18} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: /From/ }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
  it("R16.3 an end with `after` disables every hour at or before it", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<TimeSelect label="To" kind="end" value={22} after={18} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: /To/ }));
    const disabled = within(screen.getByRole("listbox"))
      .getAllByRole("option")
      .filter((option) => option.getAttribute("aria-disabled") === "true")
      .map((option) => option.textContent);
    expect(disabled).toEqual(END_LABELS.slice(0, 18));
    await user.click(screen.getByRole("option", { name: "18:00" }));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("R21.6 a disabled select can't be opened", async () => {
    const user = userEvent.setup();
    render(<TimeSelect label="From" kind="start" value={18} onChange={() => undefined} isDisabled />);
    const trigger = screen.getByRole("button", { name: /From/ });
    expect(trigger).toBeDisabled();
    await user.click(trigger);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
  it("R22.5 the trigger is at least 24 × 24 px", () => {
    render(<TimeSelect label="From" kind="start" value={18} onChange={() => undefined} />);
    expectMinTargetSize(screen.getByRole("button", { name: /From/ }), 24);
  });
  it("R24.6 opening the list adds no <style> element", async () => {
    const user = userEvent.setup();
    render(<TimeSelect label="From" kind="start" value={18} onChange={() => undefined} />);
    await user.click(screen.getByRole("button", { name: /From/ }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expectNoStyleElements();
  });
  it("R23.2 R23.3 has no axe violations closed and open, and keeps the focus ring", async () => {
    const user = userEvent.setup();
    render(
      <>
        <TimeSelect label="From" kind="start" value={18} onChange={() => undefined} />
        <TimeSelect label="To" kind="end" value={22} after={18} onChange={() => undefined} />
      </>,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
    await user.click(screen.getByRole("button", { name: /To/ }));
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
