// An inline message. Errors are assertive and everything else polite (S10 R23.6); the tone has an icon and the
// message is text, so colour is never the only signal (R23.7).
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "./cx";

export type AlertTone = "info" | "success" | "warning" | "danger";

const TONES: Record<AlertTone, { readonly icon: LucideIcon; readonly classes: string }> = {
  info: { icon: Info, classes: "border-court-blue text-court-blue" },
  success: { icon: CircleCheck, classes: "border-grass text-grass" },
  warning: { icon: TriangleAlert, classes: "border-clay text-clay" },
  danger: { icon: CircleAlert, classes: "border-danger text-danger" },
};

export interface AlertProps {
  readonly tone: AlertTone;
  readonly title?: ReactNode;
  readonly children?: ReactNode;
  /** Moves focus here on mount, for a form's error summary (R23.5). */
  readonly focusOnMount?: boolean;
  readonly className?: string;
}

export function Alert({ tone, title, children, focusOnMount = false, className }: AlertProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);
  const { icon: Icon, classes } = TONES[tone];
  return (
    <div
      ref={ref}
      role={tone === "danger" ? "alert" : "status"}
      data-tone={tone}
      // -1 makes it focusable from script only, so the summary takes focus without joining the tab order.
      tabIndex={focusOnMount ? -1 : undefined}
      className={cx("flex gap-3 rounded-control border border-l-4 bg-surface p-4", classes, className)}
    >
      <span aria-hidden="true" className="shrink-0 pt-0.5">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1 text-ink">
        {title !== undefined && <p className="font-semibold">{title}</p>}
        {children !== undefined && <div className={cx(title !== undefined && "mt-1")}>{children}</div>}
      </div>
    </div>
  );
}
