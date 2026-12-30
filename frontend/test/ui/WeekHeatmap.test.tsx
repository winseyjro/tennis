import { render, screen, within } from "@testing-library/react";
import { WeekHeatmap } from "../../src/ui/WeekHeatmap";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
const MONDAY_FIRST = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
// Days as the API numbers them, 0 (Sunday) to 6 (Saturday) (R15.1). Weekend mornings at 07:00, Monday to Wednesday
// at 18:00, as in the design's Home sketch.
const WATCHED = [
  { day: 6, hour: 7 },
  { day: 0, hour: 7 },
  { day: 1, hour: 18 },
  { day: 2, hour: 18 },
  { day: 3, hour: 18 },
];
function renderHeatmap() {
  return render(<WeekHeatmap caption="Your week" hours={[7, 18]} watched={WATCHED} />);
}
function cellsOf(hourLabel: string): HTMLElement[] {
  const row = screen.getByRole("rowheader", { name: hourLabel }).closest("tr");
  expect(row).not.toBeNull();
  return within(row as HTMLElement).getAllByRole("cell");
}
describe("S10 ui/WeekHeatmap", () => {
  it("R17.4 is a table named by its caption, with day column headers Monday first", () => {
    renderHeatmap();
    const table = screen.getByRole("table", { name: "Your week" });
    const dayHeaders = within(table).getAllByRole("columnheader").slice(-7);
    dayHeaders.forEach((header, index) => expect(header).toHaveAccessibleName(MONDAY_FIRST[index]));
  });
  it("R17.4 has one row header per given hour, in order", () => {
    renderHeatmap();
    const table = screen.getByRole("table", { name: "Your week" });
    expect(within(table).getAllByRole("rowheader").map((header) => header.textContent)).toEqual(["07:00", "18:00"]);
  });
  it("R17.4 R23.7 says 'Watched' in text in each watched cell, and nothing in the others", () => {
    renderHeatmap();
    const morning = cellsOf("07:00");
    const evening = cellsOf("18:00");
    expect(morning).toHaveLength(7);
    expect(morning.map((cell) => cell.textContent)).toEqual(["", "", "", "", "", "Watched", "Watched"]);
    expect(evening.map((cell) => cell.textContent)).toEqual(["Watched", "Watched", "Watched", "", "", "", ""]);
  });
  it("R17.4 is read-only: nothing in it takes focus", () => {
    const { container } = renderHeatmap();
    expect(container.querySelectorAll("a, button, input, select, textarea, [tabindex]")).toHaveLength(0);
  });
  it("R23.2 has no axe violations", async () => {
    renderHeatmap();
    await expectNoAxeViolations();
  });
});
