import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckboxCard, CheckboxCardGroup } from "../../src/ui/CheckboxCard";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
const COURTS = [
  { id: "highbury-tennis", name: "Highbury Fields", area: "Highbury" },
  { id: "islington-tennis-centre", name: "Islington Tennis Centre", area: "Holloway" },
  { id: "tufnell-park-tennis", name: "Tufnell Park", area: "Kentish Town" },
];
function Courts(props: {
  value?: string[];
  onChange?: (value: string[]) => void;
  errorMessage?: string;
  description?: string;
  disabledId?: string;
}) {
  return (
    <CheckboxCardGroup
      label="Courts"
      value={props.value ?? []}
      onChange={props.onChange ?? (() => undefined)}
      description={props.description}
      errorMessage={props.errorMessage}
    >
      {COURTS.map((court) => (
        <CheckboxCard
          key={court.id}
          value={court.id}
          description={court.area}
          isDisabled={court.id === props.disabledId}
        >
          {court.name}
        </CheckboxCard>
      ))}
    </CheckboxCardGroup>
  );
}
// The value onChange last reported, sorted: the group may report a selection in any order.
function lastValue(onChange: jest.Mock): string[] {
  return [...(onChange.mock.lastCall?.[0] as string[])].sort();
}
describe("S10 ui/CheckboxCard", () => {
  it("R21.6 renders a labelled group with one checkbox per card, in order, showing the value", () => {
    render(<Courts value={["islington-tennis-centre"]} />);
    const group = screen.getByRole("group", { name: "Courts" });
    const boxes = within(group).getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    COURTS.forEach((court, index) => expect(boxes[index]).toHaveAccessibleName(expect.stringContaining(court.name)));
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, true, false]);
  });
  it("R21.6 the whole card is the target: pressing its description text selects it", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<Courts value={["highbury-tennis"]} onChange={onChange} />);
    await user.click(screen.getByText("Kentish Town"));
    expect(lastValue(onChange)).toEqual(["highbury-tennis", "tufnell-park-tennis"]);
    onChange.mockClear();
    await user.click(screen.getByText("Holloway"));
    expect(lastValue(onChange)).toEqual(["highbury-tennis", "islington-tennis-centre"]);
  });
  it("R21.6 pressing a selected card removes it", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<Courts value={["highbury-tennis", "tufnell-park-tennis"]} onChange={onChange} />);
    await user.click(screen.getByText("Highbury Fields"));
    expect(onChange).toHaveBeenLastCalledWith(["tufnell-park-tennis"]);
  });
  it("R21.6 Tab moves between cards and Space toggles the focused one", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<Courts onChange={onChange} />);
    await user.tab();
    await user.tab();
    expect(screen.getByRole("checkbox", { name: /Islington Tennis Centre/ })).toHaveFocus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(["islington-tennis-centre"]);
  });
  it("R21.6 a disabled card ignores presses", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<Courts onChange={onChange} disabledId="highbury-tennis" />);
    expect(screen.getByRole("checkbox", { name: /Highbury Fields/ })).toBeDisabled();
    await user.click(screen.getByText("Highbury Fields"));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("R23.4 the group's description and error are linked through aria-describedby", () => {
    render(<Courts description="Pick up to 10." errorMessage="Pick at least one court" />);
    const group = screen.getByRole("group", { name: "Courts" });
    expect(group).toHaveAccessibleDescription(expect.stringContaining("Pick up to 10."));
    expect(group).toHaveAccessibleDescription(expect.stringContaining("Pick at least one court"));
    expect(screen.getByText("Pick at least one court")).toBeVisible();
  });
  it("R22.5 each card (its label) is at least 44 × 44 px", () => {
    render(<Courts />);
    for (const box of screen.getAllByRole("checkbox")) {
      const card = box.closest("label");
      expect(card).not.toBeNull();
      expectMinTargetSize(card as HTMLElement, 44);
    }
  });
  it("R23.2 R23.3 has no axe violations with a selection and an error, and keeps the focus ring", async () => {
    render(
      <Courts value={["highbury-tennis"]} errorMessage="Pick at most 10 courts" disabledId="tufnell-park-tennis" />,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
