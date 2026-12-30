import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CodeField } from "../../src/ui/CodeField";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept } from "./uiAssertions";
describe("S10 ui/CodeField", () => {
  it("R8.4 is one text input with a numeric keyboard and one-time-code autofill", () => {
    render(<CodeField label="Confirmation code" name="code" />);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    const input = screen.getByRole("textbox", { name: "Confirmation code" });
    // type text, not number: a number input would drop a leading zero.
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
    expect(input).toHaveAttribute("name", "code");
  });
  it("R8.4 accepts a pasted code in one go", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<CodeField label="Confirmation code" onChange={onChange} />);
    await user.click(screen.getByRole("textbox", { name: "Confirmation code" }));
    await user.paste("012345");
    expect(onChange).toHaveBeenLastCalledWith("012345");
    expect(screen.getByRole("textbox", { name: "Confirmation code" })).toHaveValue("012345");
  });
  it("R23.4 description and error are linked through aria-describedby", () => {
    render(
      <CodeField
        label="Confirmation code"
        description="We sent it to sam@example.com."
        errorMessage="That code isn't right. Check the email and try again."
      />,
    );
    const input = screen.getByRole("textbox", { name: "Confirmation code" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(expect.stringContaining("We sent it to sam@example.com."));
    expect(input).toHaveAccessibleDescription(
      expect.stringContaining("That code isn't right. Check the email and try again."),
    );
  });
  it("R21.6 a disabled field is disabled", () => {
    render(<CodeField label="Confirmation code" isDisabled />);
    expect(screen.getByRole("textbox", { name: "Confirmation code" })).toBeDisabled();
  });
  it("R23.2 R23.3 has no axe violations with and without an error, and keeps the focus ring", async () => {
    render(
      <>
        <CodeField label="Confirmation code" description="Check your email" />
        <CodeField label="Reset code" errorMessage="That code has expired. We've sent a new one." />
      </>,
    );
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
