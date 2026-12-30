import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TextField } from "../../src/ui/TextField";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept } from "./uiAssertions";
describe("S10 ui/TextField", () => {
  it("R23.4 labels the input and passes type, name and autocomplete through", () => {
    render(<TextField label="Email address" type="email" name="email" autoComplete="email" />);
    const input = screen.getByRole("textbox", { name: "Email address" });
    expect(input).toHaveAttribute("type", "email");
    expect(input).toHaveAttribute("name", "email");
    expect(input).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText("Email address")).toBe(input);
  });
  it("R21.6 reports each change through onChange", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<TextField label="First name" autoComplete="given-name" onChange={onChange} />);
    await user.type(screen.getByRole("textbox", { name: "First name" }), "Sam");
    expect(onChange).toHaveBeenLastCalledWith("Sam");
    expect(screen.getByRole("textbox", { name: "First name" })).toHaveValue("Sam");
  });
  it("R21.6 shows a controlled value", () => {
    render(<TextField label="First name" value="Alex" onChange={() => undefined} />);
    expect(screen.getByRole("textbox", { name: "First name" })).toHaveValue("Alex");
  });
  it("R23.4 links the description through aria-describedby and isn't invalid without an error", () => {
    render(<TextField label="Email address" description="We'll send your alerts here." />);
    const input = screen.getByRole("textbox", { name: "Email address" });
    expect(input).toHaveAccessibleDescription("We'll send your alerts here.");
    expect(input).not.toHaveAttribute("aria-invalid", "true");
  });
  it("R23.4 an error message marks the input invalid and is linked through aria-describedby", () => {
    render(
      <TextField
        label="Email address"
        description="We'll send your alerts here."
        errorMessage="Enter an email address, like name@example.com"
      />,
    );
    const input = screen.getByRole("textbox", { name: "Email address" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Enter an email address, like name@example.com")).toBeVisible();
    expect(input).toHaveAccessibleDescription(expect.stringContaining("Enter an email address, like name@example.com"));
    expect(input).toHaveAccessibleDescription(expect.stringContaining("We'll send your alerts here."));
  });
  it("R21.6 required and disabled states reach the input", () => {
    render(
      <>
        <TextField label="Email address" isRequired />
        <TextField label="First name" isDisabled />
      </>,
    );
    expect(screen.getByRole("textbox", { name: /Email address/ })).toBeRequired();
    expect(screen.getByRole("textbox", { name: "First name" })).toBeDisabled();
  });
  it("R23.2 R23.3 has no axe violations with and without an error, and keeps the focus ring", async () => {
    render(
      <>
        <TextField label="First name" autoComplete="given-name" description="Optional" />
        <TextField label="Email address" type="email" autoComplete="email" errorMessage="Enter an email address" />
      </>,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
