import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Alert } from "../../src/ui/Alert";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { livePoliteness } from "./uiAssertions";
describe("S10 ui/Alert", () => {
  it("R23.6 a danger alert is assertive (role alert)", () => {
    render(
      <Alert tone="danger" title="Couldn't save">
        Pick fewer courts or times.
      </Alert>,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save");
    expect(alert).toHaveTextContent("Pick fewer courts or times.");
    expect(livePoliteness(screen.getByText("Pick fewer courts or times."))).toBe("assertive");
  });
  it.each(["info", "success", "warning"] as const)("R23.6 a %s alert is polite (role status)", (tone) => {
    render(<Alert tone={tone}>Times are UK time</Alert>);
    expect(screen.getByRole("status")).toHaveTextContent("Times are UK time");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(livePoliteness(screen.getByText("Times are UK time"))).toBe("polite");
  });
  it("R23.7 the tone is recorded and the message is in text, not colour alone", () => {
    render(<Alert tone="warning">Alert emails to sam@example.com are bouncing.</Alert>);
    const alert = screen.getByRole("status");
    expect(alert).toHaveAttribute("data-tone", "warning");
    expect(alert).toHaveTextContent("Alert emails to sam@example.com are bouncing.");
  });
  it("R21.6 holds an action, such as Retry, that works", async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn();
    render(
      <Alert tone="danger" title="Couldn't load the courts">
        <button type="button" onClick={onRetry}>
          Retry
        </button>
      </Alert>,
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it("R23.5 focusOnMount moves focus to the alert without adding it to the tab order", () => {
    render(
      <>
        <button type="button">Before</button>
        <Alert tone="danger" title="There is a problem" focusOnMount>
          Enter your email address
        </Alert>
      </>,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveFocus();
    expect(alert).toHaveAttribute("tabindex", "-1");
  });
  it("R21.6 without focusOnMount the alert takes no focus", () => {
    render(<Alert tone="danger">Something went wrong</Alert>);
    expect(screen.getByRole("alert")).not.toHaveFocus();
    expect(screen.getByRole("alert")).not.toHaveAttribute("tabindex");
  });
  it("R23.2 has no axe violations in each tone", async () => {
    render(
      <>
        <Alert tone="info">Times are UK time</Alert>
        <Alert tone="success">Password changed. Please sign in.</Alert>
        <Alert tone="warning">Alert emails to sam@example.com are bouncing.</Alert>
        <Alert tone="danger" title="There is a problem" focusOnMount>
          Enter your email address
        </Alert>
      </>,
    );
    await expectNoAxeViolations();
  });
});
