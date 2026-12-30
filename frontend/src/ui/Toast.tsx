// Short messages that don't take focus: "Saved", "Link copied", or an error with Retry (S10 R23.6).
//
// Two live regions, one polite and one assertive, are in the page from the start, because a screen reader only
// announces changes inside a region it already knows about; a region created together with its first toast is
// often missed. Success and info toasts go in the polite one and errors in the assertive one. React Aria's
// UNSTABLE_Toast API renders its region only once a toast exists, so the regions are this file's own.
import { CircleAlert, CircleCheck, Info, X, type LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "react-aria-components";
import { cx } from "./cx";

export type ToastTone = "success" | "info" | "error";

export interface ToastAction {
  readonly label: string;
  readonly onAction: () => void;
}

export interface ToastOptions {
  readonly message: string;
  readonly tone: ToastTone;
  readonly action?: ToastAction;
}

interface ShownToast extends ToastOptions {
  readonly id: number;
}

interface ToastApi {
  readonly show: (toast: ToastOptions) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

// Long enough to read "Saved" twice; errors and toasts with an action stay until dismissed, so nobody loses the
// Retry they were reaching for (WCAG 2.2.1).
const AUTO_DISMISS_MS = 5_000;

const TONES: Record<ToastTone, { readonly icon: LucideIcon; readonly classes: string }> = {
  success: { icon: CircleCheck, classes: "border-l-grass text-grass" },
  info: { icon: Info, classes: "border-l-court-blue text-court-blue" },
  error: { icon: CircleAlert, classes: "border-l-danger text-danger" },
};

const TOAST_BUTTON =
  "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-control text-sm font-semibold";

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly ShownToast[]>([]);
  const nextId = useRef(0);
  const dismiss = useCallback((id: number) => {
    setToasts((shown) => shown.filter((toast) => toast.id !== id));
  }, []);
  const show = useCallback((toast: ToastOptions) => {
    nextId.current += 1;
    const id = nextId.current;
    setToasts((shown) => [...shown, { ...toast, id }]);
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  const region = (polite: boolean) => (
    <div aria-live={polite ? "polite" : "assertive"} aria-atomic="false" className="flex flex-col gap-2">
      {toasts
        .filter((toast) => (toast.tone !== "error") === polite)
        .map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
    </div>
  );
  return (
    <ToastContext.Provider value={api}>
      {children}
      {/*
       * After the children, so Tab from the control that raised a toast reaches its buttons next. Above the phone
       * tab bar (bottom-20); bottom right from 768 px, where the tab bar gives way to the top bar and sidebar.
       */}
      <section
        aria-label="Notifications"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col gap-2 px-4 md:inset-x-auto md:right-4 md:bottom-4 md:w-96 md:px-0"
      >
        {region(true)}
        {region(false)}
      </section>
    </ToastContext.Provider>
  );
}

// onDismiss is the provider's stable callback, so the timer starts once, when the toast appears.
function ToastItem({ toast, onDismiss }: { toast: ShownToast; onDismiss: (id: number) => void }) {
  const { id } = toast;
  const staysUntilDismissed = toast.tone === "error" || toast.action !== undefined;
  useEffect(() => {
    if (staysUntilDismissed) return undefined;
    const timer = setTimeout(() => onDismiss(id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [id, onDismiss, staysUntilDismissed]);
  const { icon: Icon, classes } = TONES[toast.tone];
  return (
    <div
      className={cx(
        "pointer-events-auto flex items-center gap-3 rounded-card border border-l-4 border-line bg-surface py-1 pr-1 pl-3 shadow-float",
        classes,
      )}
    >
      <span aria-hidden="true" className="shrink-0">
        <Icon className="size-5" />
      </span>
      <p className="min-w-0 flex-1 py-2 text-ink">{toast.message}</p>
      {toast.action !== undefined && (
        <Button
          onPress={() => {
            toast.action?.onAction();
            onDismiss(id);
          }}
          className={cx(TOAST_BUTTON, "px-3 text-grass hover:bg-canvas")}
        >
          {toast.action.label}
        </Button>
      )}
      <Button aria-label="Dismiss" onPress={() => onDismiss(id)} className={cx(TOAST_BUTTON, "text-ink-muted hover:bg-canvas")}>
        <X aria-hidden="true" className="size-5" />
      </Button>
    </div>
  );
}

/** Shows toasts from any component under ToastProvider. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (api === null) throw new Error("useToast must be used inside a ToastProvider");
  return api;
}
