import { render, screen } from "@testing-library/react";
import { Meter } from "../../src/ui/Meter";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
// The court-hours meter (R16.5): normal below 45, warning from 45 to the cap of 50, error above it.
const COURT_HOURS = { label: "Court-hours", max: 50, warningFrom: 45 } as const;
describe("S10 ui/Meter", () => {
  it("R21.6 R23.7 renders a labelled meter with its value as visible text", () => {
    render(<Meter {...COURT_HOURS} value={40} />);
    const meter = screen.getByRole("meter", { name: "Court-hours" });
    expect(meter).toHaveAttribute("aria-valuenow", "40");
    expect(meter).toHaveAttribute("aria-valuemax", "50");
    expect(meter).toHaveAttribute("aria-valuetext", "40 of 50");
    expect(meter).toHaveTextContent("40 / 50");
  });
  it("R21.6 R23.7 a value above the maximum is still shown and announced as it is", () => {
    render(<Meter {...COURT_HOURS} value={60} />);
    const meter = screen.getByRole("meter", { name: "Court-hours" });
    expect(meter).toHaveTextContent("60 / 50");
    expect(meter).toHaveAttribute("aria-valuetext", "60 of 50");
  });
  it.each([
    [0, "normal"],
    [44, "normal"],
    [45, "warning"],
    [50, "warning"],
    [51, "error"],
  ])("R21.6 at %i the tone is %s", (value, tone) => {
    render(<Meter {...COURT_HOURS} value={value} />);
    expect(screen.getByRole("meter", { name: "Court-hours" })).toHaveAttribute("data-tone", tone);
  });
  it("R23.2 has no axe violations in each tone", async () => {
    render(
      <>
        <Meter {...COURT_HOURS} label="Normal" value={12} />
        <Meter {...COURT_HOURS} label="Warning" value={48} />
        <Meter {...COURT_HOURS} label="Error" value={60} />
      </>,
    );
    await expectNoAxeViolations();
  });
});
