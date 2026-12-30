import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SegmentedControl } from "../../src/ui/SegmentedControl";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
const MODES = [
  { id: "same", label: "Same times every day" },
  { id: "perDay", label: "Per day" },
] as const;
describe("S10 ui/SegmentedControl", () => {
  it("R21.6 renders a labelled radio group with one radio per option, the value checked", () => {
    render(<SegmentedControl label="When" options={MODES} value="same" onChange={() => undefined} />);
    const group = screen.getByRole("radiogroup", { name: "When" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(radios[0]).toHaveAccessibleName("Same times every day");
    expect(radios[1]).toHaveAccessibleName("Per day");
    expect(screen.getByRole("radio", { name: "Same times every day" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Per day" })).not.toBeChecked();
  });
  it("R21.6 pressing another option reports its id", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<SegmentedControl label="When" options={MODES} value="same" onChange={onChange} />);
    await user.click(screen.getByRole("radio", { name: "Per day" }));
    expect(onChange).toHaveBeenCalledWith("perDay");
  });
  it("R21.6 the keyboard reaches the group with Tab and picks an option with the arrow keys and Space", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<SegmentedControl label="When" options={MODES} value="same" onChange={onChange} />);
    await user.tab();
    expect(screen.getByRole("radio", { name: "Same times every day" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Per day" })).toHaveFocus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith("perDay");
  });
  it("R22.5 each option is at least 24 × 24 px", () => {
    render(<SegmentedControl label="When" options={MODES} value="perDay" onChange={() => undefined} />);
    for (const radio of screen.getAllByRole("radio")) {
      // A native radio is visually hidden inside its label, so the label is the target; a button radio is its own.
      expectMinTargetSize(radio.closest("label") ?? radio, 24);
    }
  });
  it("R23.2 R23.3 has no axe violations and keeps the focus ring", async () => {
    render(<SegmentedControl label="When" options={MODES} value="perDay" onChange={() => undefined} />);
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
