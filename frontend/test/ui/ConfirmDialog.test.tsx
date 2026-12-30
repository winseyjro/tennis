import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ConfirmDialog } from "../../src/ui/ConfirmDialog";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize, expectNoStyleElements } from "./uiAssertions";
// The discard-changes guard (R16.9), standing in for each use: the caller owns isOpen and closes on either answer.
interface HarnessProps {
  readonly onConfirm?: () => void;
  readonly onCancel?: () => void;
}
function Harness({ onConfirm = () => undefined, onCancel = () => undefined }: HarnessProps) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Leave page
      </button>
      <ConfirmDialog
        isOpen={isOpen}
        title="Discard changes?"
        confirmLabel="Discard"
        tone="danger"
        onConfirm={() => {
          onConfirm();
          setOpen(false);
        }}
        onCancel={() => {
          onCancel();
          setOpen(false);
        }}
      >
        Your changes to your alerts haven't been saved.
      </ConfirmDialog>
    </>
  );
}
async function openDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Leave page" }));
  return screen.getByRole("alertdialog", { name: "Discard changes?" });
}
describe("S10 ui/ConfirmDialog", () => {
  it("R21.6 renders nothing while closed", () => {
    render(<Harness />);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
  it("R21.6 R23.4 opens as an alert dialog named by its title and described by its message", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const dialog = await openDialog(user);
    expect(dialog).toHaveAccessibleDescription("Your changes to your alerts haven't been saved.");
    expect(screen.getByRole("button", { name: "Discard" })).toBeInTheDocument();
    // The cancel label defaults to "Cancel".
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
  it("R21.6 moves focus into the dialog and keeps Tab inside it", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const dialog = await openDialog(user);
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    for (let press = 0; press < 4; press += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });
  it("R21.6 Confirm calls onConfirm only", async () => {
    const user = userEvent.setup();
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    render(<Harness onConfirm={onConfirm} onCancel={onCancel} />);
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
  it("R21.6 Cancel calls onCancel only and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    render(<Harness onConfirm={onConfirm} onCancel={onCancel} />);
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leave page" })).toHaveFocus();
  });
  it("R21.6 Escape cancels", async () => {
    const user = userEvent.setup();
    const onCancel = jest.fn();
    render(<Harness onCancel={onCancel} />);
    await openDialog(user);
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leave page" })).toHaveFocus();
  });
  it("R21.6 takes a cancel label", () => {
    render(
      <ConfirmDialog
        isOpen
        title="Sign out everywhere?"
        confirmLabel="Sign out everywhere"
        cancelLabel="Stay signed in"
        onConfirm={() => undefined}
        onCancel={() => undefined}
      >
        You'll need to sign in again on every device.
      </ConfirmDialog>,
    );
    expect(screen.getByRole("alertdialog", { name: "Sign out everywhere?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stay signed in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });
  it("R22.5 both buttons are at least 44 × 44 px", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openDialog(user);
    expectMinTargetSize(screen.getByRole("button", { name: "Discard" }), 44);
    expectMinTargetSize(screen.getByRole("button", { name: "Cancel" }), 44);
  });
  it("R24.6 R23.2 R23.3 open, it adds no <style> element, has no axe violations and keeps the focus ring", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openDialog(user);
    expectNoStyleElements();
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
