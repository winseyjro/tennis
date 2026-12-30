// A short status label. The status is always its text; the tone only adds colour to it (S10 R23.7).
import type { ReactNode } from "react";
import { cx } from "./cx";

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

const TONES: Record<BadgeTone, string> = {
  neutral: "border-control-border text-ink-muted",
  success: "border-grass text-grass",
  warning: "border-clay text-clay",
  danger: "border-danger text-danger",
  info: "border-court-blue text-court-blue",
};

export interface BadgeProps {
  readonly tone?: BadgeTone;
  readonly children: ReactNode;
  readonly className?: string;
}

export function Badge({ tone = "neutral", children, className }: BadgeProps) {
  return (
    <span
      data-tone={tone}
      className={cx(
        "inline-flex items-center rounded-full border bg-surface px-2 py-0.5 text-xs font-semibold",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
