import { render, screen } from "@testing-library/react";
import { Badge } from "../../src/ui/Badge";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
describe("S10 ui/Badge", () => {
  it("R21.6 R23.7 shows its status as text and records its tone", () => {
    render(
      <>
        <Badge tone="danger">Bounced</Badge>
        <Badge tone="warning">Not delivered</Badge>
        <Badge>New</Badge>
      </>,
    );
    expect(screen.getByText("Bounced")).toHaveAttribute("data-tone", "danger");
    expect(screen.getByText("Not delivered")).toHaveAttribute("data-tone", "warning");
    // neutral is the default tone.
    expect(screen.getByText("New")).toHaveAttribute("data-tone", "neutral");
  });
  it("R21.6 each tone looks different", () => {
    const tones = ["neutral", "success", "warning", "danger", "info"] as const;
    render(
      <>
        {tones.map((tone) => (
          <Badge key={tone} tone={tone}>
            {tone}
          </Badge>
        ))}
      </>,
    );
    const classNames = tones.map((tone) => screen.getByText(tone).className);
    expect(new Set(classNames).size).toBe(tones.length);
  });
  it("R23.2 has no axe violations", async () => {
    render(
      <p>
        Sat 2 Jan <Badge tone="danger">Bounced</Badge>
      </p>,
    );
    await expectNoAxeViolations();
  });
});
