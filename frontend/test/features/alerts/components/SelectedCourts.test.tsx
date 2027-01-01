// The Selected_Strip (S17 task 6.1: R7.6, R7.7). Props assumed: `courts` (the chosen courts, in the order to show),
// `maxCourts` and `onRemove(id)`. The heading must be focusable (tabIndex -1) so focus can land on it.
import type { CourtView } from "@tennis/api-contracts";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { SelectedCourts } from "../../../../src/features/alerts/components/SelectedCourts";

function court(id: string, name: string): CourtView {
  return {
    id,
    name,
    providerName: "Better",
    bookingUrlTemplate: "https://example.org/{date}",
    lat: 51.5,
    lng: -0.1,
    area: "Islington",
    courtCount: 2,
  };
}
const A: CourtView = court("a", "Alpha Tennis");
const B: CourtView = court("b", "Bravo Tennis");
const C: CourtView = court("c", "Charlie Tennis");

function Harness({ initial, maxCourts = 10 }: { initial: readonly CourtView[]; maxCourts?: number }): ReactElement {
  const [courts, setCourts] = useState<readonly CourtView[]>(initial);
  return (
    <SelectedCourts
      courts={courts}
      maxCourts={maxCourts}
      onRemove={(id: string) => setCourts((current) => current.filter((c: CourtView) => c.id !== id))}
    />
  );
}
const heading = (): HTMLElement => screen.getByRole("heading", { name: /^Your courts/ });
const chip = (name: string): HTMLElement => screen.getByRole("button", { name: `Remove ${name}` });

afterEach(cleanup);

describe("S17 R7.6 the strip", () => {
  it("shows the heading 'Your courts (n of 10)' and one chip per court (R7.6)", () => {
    render(<Harness initial={[A, B, C]} />);
    expect(heading()).toHaveTextContent("Your courts (3 of 10)");
    expect(screen.getAllByRole("button").map((b: HTMLElement) => b.textContent)).toEqual([
      expect.stringContaining("Alpha Tennis"),
      expect.stringContaining("Bravo Tennis"),
      expect.stringContaining("Charlie Tennis"),
    ]);
  });

  it("takes the limit from maxCourts (R7.6)", () => {
    render(<Harness initial={[A]} maxCourts={4} />);
    expect(heading()).toHaveTextContent("Your courts (1 of 4)");
  });

  it("is absent when no court is chosen (R7.6)", () => {
    const { container } = render(<Harness initial={[]} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
});

describe("S17 R7.7 focus after removing a chip", () => {
  it("moves focus to the next chip", async () => {
    const user: UserEvent = userEvent.setup();
    render(<Harness initial={[A, B, C]} />);
    await user.click(chip("Alpha Tennis"));
    expect(chip("Bravo Tennis")).toHaveFocus();
    expect(heading()).toHaveTextContent("Your courts (2 of 10)");
  });

  it("moves focus to the heading when the removed chip was the last", async () => {
    const user: UserEvent = userEvent.setup();
    render(<Harness initial={[A, B]} />);
    await user.click(chip("Bravo Tennis"));
    expect(heading()).toHaveFocus();
    expect(heading()).toHaveTextContent("Your courts (1 of 10)");
  });

  it("works from the keyboard with Enter and Space", async () => {
    const user: UserEvent = userEvent.setup();
    render(<Harness initial={[A, B, C]} />);
    chip("Alpha Tennis").focus();
    await user.keyboard("{Enter}");
    expect(chip("Bravo Tennis")).toHaveFocus();
    await user.keyboard(" ");
    expect(chip("Charlie Tennis")).toHaveFocus();
  });
});
