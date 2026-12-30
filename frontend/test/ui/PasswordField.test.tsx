import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PASSWORD_RULES, PasswordField } from "../../src/ui/PasswordField";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize } from "./uiAssertions";
// The user pool's policy (design "Confirmed facts", INFRASTRUCTURE.md §6.2), in R8.2's order and words.
const RULE_LABELS = ["At least 12 characters", "An uppercase letter", "A lowercase letter", "A digit", "A symbol"];
function ruleItems(): HTMLElement[] {
  return within(screen.getByRole("list")).getAllByRole("listitem");
}
describe("S10 ui/PasswordField", () => {
  it("R23.4 renders a labelled password input with the given autocomplete", () => {
    render(<PasswordField label="Password" autoComplete="current-password" name="password" />);
    const input = screen.getByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "current-password");
    expect(input).toHaveAttribute("name", "password");
  });
  it("R21.6 reports each change through onChange", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(<PasswordField label="Password" autoComplete="new-password" onChange={onChange} />);
    await user.type(screen.getByLabelText("Password"), "Secret");
    expect(onChange).toHaveBeenLastCalledWith("Secret");
  });
  it("R21.6 a button shows and hides the password, by pointer and keyboard, without submitting", async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <PasswordField label="Password" autoComplete="current-password" />
      </form>,
    );
    const input = screen.getByLabelText("Password");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
    const hide = screen.getByRole("button", { name: "Hide password" });
    await user.click(input);
    await user.tab();
    expect(hide).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(input).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Show password" })).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("R22.5 the show/hide button is at least 24 × 24 px", () => {
    render(<PasswordField label="Password" autoComplete="current-password" />);
    expectMinTargetSize(screen.getByRole("button", { name: "Show password" }), 24);
  });
  it("R23.4 description and error are linked through aria-describedby", () => {
    render(
      <PasswordField
        label="Current password"
        autoComplete="current-password"
        description="The one you sign in with now."
        errorMessage="Enter your current password"
      />,
    );
    const input = screen.getByLabelText("Current password");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(expect.stringContaining("The one you sign in with now."));
    expect(input).toHaveAccessibleDescription(expect.stringContaining("Enter your current password"));
  });
  it("R8.2 PASSWORD_RULES are the pool's five rules in order", () => {
    expect(PASSWORD_RULES.map((rule: { label: string }) => rule.label)).toEqual(RULE_LABELS);
    const [length, upper, lower, digit, symbol] = PASSWORD_RULES;
    expect([length?.isMet("a".repeat(11)), length?.isMet("a".repeat(12))]).toEqual([false, true]);
    expect([upper?.isMet("abc"), upper?.isMet("aBc")]).toEqual([false, true]);
    expect([lower?.isMet("ABC"), lower?.isMet("AbC")]).toEqual([false, true]);
    expect([digit?.isMet("abc"), digit?.isMet("ab3")]).toEqual([false, true]);
    // Cognito's symbol set: ^ $ * . [ ] { } ( ) ? " ! @ # % & / \ , > < ' : ; | _ ~ ` = + -
    expect(symbol?.isMet("Abc123")).toBe(false);
    for (const character of "^$*.[]{}()?\"!@#%&/\\,><':;|_~`=+-") expect(symbol?.isMet(`a${character}`)).toBe(true);
  });
  it("R8.2 R23.7 showRules lists the rules live, each saying in text whether it's met", async () => {
    const user = userEvent.setup();
    render(<PasswordField label="Password" autoComplete="new-password" showRules />);
    expect(ruleItems()).toHaveLength(5);
    ruleItems().forEach((item, index) => expect(item).toHaveTextContent(`${RULE_LABELS[index]}: not yet`));
    await user.type(screen.getByLabelText("Password"), "abc");
    expect(ruleItems()[2]).toHaveTextContent("A lowercase letter: done");
    expect(ruleItems()[0]).toHaveTextContent("At least 12 characters: not yet");
    await user.type(screen.getByLabelText("Password"), "defghiJ1!");
    ruleItems().forEach((item, index) => expect(item).toHaveTextContent(`${RULE_LABELS[index]}: done`));
  });
  it("R23.4 the rule checklist is part of the input's description", () => {
    render(<PasswordField label="Password" autoComplete="new-password" showRules />);
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
      expect.stringContaining("At least 12 characters"),
    );
  });
  it("R21.6 without showRules there is no checklist", () => {
    render(<PasswordField label="Password" autoComplete="current-password" />);
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });
  it("R23.2 R23.3 has no axe violations with the checklist, an error and the password shown", async () => {
    const user = userEvent.setup();
    render(
      <>
        <PasswordField label="New password" autoComplete="new-password" showRules />
        <PasswordField label="Current password" autoComplete="current-password" errorMessage="Enter your password" />
      </>,
    );
    await user.click(screen.getAllByRole("button", { name: "Show password" })[0] as HTMLElement);
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
