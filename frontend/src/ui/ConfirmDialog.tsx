// A yes/no question in a modal alert dialog on React Aria's Modal and Dialog: focus moves in and stays in, Escape
// cancels, and focus returns to what opened it (S10 R16.9, R17.7, R20). The caller owns isOpen and closes it on
// either answer.
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "./Button";

export interface ConfirmDialogProps {
  readonly isOpen: boolean;
  readonly title: string;
  /** The message under the title, which is also the dialog's accessible description. */
  readonly children: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  /** `danger` for an answer that loses something, such as discarding changes. */
  readonly tone?: "default" | "danger";
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "default",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const messageId = useId();
  useReturnFocus(isOpen);
  return (
    <ModalOverlay
      isOpen={isOpen}
      // Not dismissable by a press outside: an alert dialog needs an answer. Escape still cancels.
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 pb-safe-4 sm:items-center"
    >
      <Modal className="w-full max-w-md rounded-card border border-line bg-surface p-6 shadow-float">
        <Dialog role="alertdialog" aria-describedby={messageId} className="flex flex-col gap-3">
          <Heading slot="title" className="text-xl font-semibold text-ink">
            {title}
          </Heading>
          <p id={messageId} className="text-ink-muted">
            {children}
          </p>
          {/* Cancel comes first, so it takes focus on open: the safe answer is the default one. */}
          <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onPress={onCancel}>
              {cancelLabel}
            </Button>
            <Button variant={tone === "danger" ? "danger" : "primary"} onPress={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/**
 * Returns focus to what had it before the dialog opened, in the same commit that closes it. React Aria's FocusScope
 * does this a frame later, which leaves focus on <body> in between, where a screen reader can announce the page
 * instead of the trigger; its own restore then sees focus already placed and does nothing.
 */
function useReturnFocus(isOpen: boolean): void {
  const returnTo = useRef<HTMLElement | null>(null);
  // Layout effects run before FocusScope's autofocus (an effect), so activeElement is still the trigger here.
  useLayoutEffect(() => {
    if (isOpen) {
      const active = document.activeElement;
      returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
      return;
    }
    const target = returnTo.current;
    returnTo.current = null;
    if (target?.isConnected) target.focus();
  }, [isOpen]);
}
