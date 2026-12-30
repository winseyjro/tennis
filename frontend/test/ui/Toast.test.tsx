import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider, useToast, type ToastOptions } from "../../src/ui/Toast";
import { expectNoAxeViolations } from "../support/expectNoAxeViolations";
import { expectFocusRingKept, expectMinTargetSize, expectNoStyleElements, livePoliteness } from "./uiAssertions";
// One button per toast, standing in for the screens that raise them.
function Trigger({ label, toast }: { label: string; toast: ToastOptions }) {
  const { show } = useToast();
  return (
    <button type="button" onClick={() => show(toast)}>
      {label}
    </button>
  );
}
const SAVED: ToastOptions = { message: "Saved", tone: "success" };
const BUSY: ToastOptions = { message: "CourtPing is busy. Try again in a moment.", tone: "error" };
function renderWith(...toasts: Array<{ label: string; toast: ToastOptions }>) {
  return render(
    <ToastProvider>
      {toasts.map(({ label, toast }) => (
        <Trigger key={label} label={label} toast={toast} />
      ))}
    </ToastProvider>,
  );
}
function regionPoliteness(): string[] {
  return Array.from(document.body.querySelectorAll("[aria-live], [role='status'], [role='alert'], [role='log']")).map(
    (element) => livePoliteness(element),
  );
}
describe("S10 ui/Toast", () => {
  afterEach(() => {
    jest.useRealTimers();
  });
  it("R23.6 a polite and an assertive live region are in the page before any toast, so the first is announced", () => {
    renderWith({ label: "Save", toast: SAVED });
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(regionPoliteness()).toEqual(expect.arrayContaining(["polite", "assertive"]));
  });
  it("R23.6 a success toast such as 'Saved' is announced politely", async () => {
    const user = userEvent.setup();
    renderWith({ label: "Save", toast: SAVED });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(livePoliteness(screen.getByText("Saved"))).toBe("polite");
  });
  it("R23.6 an info toast is announced politely", async () => {
    const user = userEvent.setup();
    renderWith({ label: "Copy", toast: { message: "Link copied", tone: "info" } });
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(livePoliteness(screen.getByText("Link copied"))).toBe("polite");
  });
  it("R23.6 an error toast is announced assertively", async () => {
    const user = userEvent.setup();
    renderWith({ label: "Fail", toast: BUSY });
    await user.click(screen.getByRole("button", { name: "Fail" }));
    expect(livePoliteness(screen.getByText(BUSY.message))).toBe("assertive");
  });
  it("R21.6 showing a toast leaves focus where it was", async () => {
    const user = userEvent.setup();
    renderWith({ label: "Save", toast: SAVED });
    const trigger = screen.getByRole("button", { name: "Save" });
    await user.click(trigger);
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
  it("R21.6 the Dismiss button removes a toast, from the keyboard too", async () => {
    const user = userEvent.setup();
    renderWith({ label: "Fail", toast: BUSY });
    await user.click(screen.getByRole("button", { name: "Fail" }));
    await user.tab();
    expect(screen.getByRole("button", { name: "Dismiss" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.queryByText(BUSY.message)).not.toBeInTheDocument();
  });
  it("R21.6 an action such as Retry runs once and removes the toast", async () => {
    const user = userEvent.setup();
    const onAction = jest.fn();
    renderWith({ label: "Fail", toast: { ...BUSY, message: "Couldn't save.", action: { label: "Retry", onAction } } });
    await user.click(screen.getByRole("button", { name: "Fail" }));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Couldn't save.")).not.toBeInTheDocument();
  });
  it("R21.6 success and info toasts leave after 5 seconds; error toasts stay until dismissed", async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderWith({ label: "Save", toast: SAVED }, { label: "Fail", toast: BUSY });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("button", { name: "Fail" }));
    act(() => {
      jest.advanceTimersByTime(4_900);
    });
    expect(screen.getByText("Saved")).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    expect(screen.getByText(BUSY.message)).toBeInTheDocument();
  });
  it("R21.6 several toasts can show at once", async () => {
    const user = userEvent.setup();
    renderWith({ label: "Save", toast: SAVED }, { label: "Fail", toast: BUSY });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("button", { name: "Fail" }));
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByText(BUSY.message)).toBeInTheDocument();
  });
  it("R22.5 the Dismiss and action buttons are at least 24 × 24 px", async () => {
    const user = userEvent.setup();
    renderWith({ label: "Fail", toast: { ...BUSY, action: { label: "Retry", onAction: () => undefined } } });
    await user.click(screen.getByRole("button", { name: "Fail" }));
    expectMinTargetSize(screen.getByRole("button", { name: "Dismiss" }), 24);
    expectMinTargetSize(screen.getByRole("button", { name: "Retry" }), 24);
  });
  it("R21.6 useToast outside a ToastProvider throws", () => {
    // React logs the error it rethrows; the throw is what's checked.
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Trigger label="Save" toast={SAVED} />)).toThrow(/ToastProvider/);
    error.mockRestore();
  });
  it("R24.6 R23.2 R23.3 adds no <style> element, has no axe violations and keeps the focus ring", async () => {
    const user = userEvent.setup();
    renderWith(
      { label: "Save", toast: SAVED },
      { label: "Fail", toast: { ...BUSY, action: { label: "Retry", onAction: () => undefined } } },
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("button", { name: "Fail" }));
    expectNoStyleElements();
    expectFocusRingKept();
    await expectNoAxeViolations();
  });
});
