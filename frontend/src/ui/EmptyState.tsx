// What a list or panel shows when it has nothing yet: a heading, a line of help and an optional next step.
import type { ReactNode } from "react";
import { cx } from "./cx";

export interface EmptyStateProps {
  readonly title: string;
  /** The level that fits the page's outline; 2 under a screen's <h1>. */
  readonly headingLevel?: 2 | 3 | 4;
  /** A decorative icon or illustration, hidden from screen readers. */
  readonly icon?: ReactNode;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

export function EmptyState({ title, headingLevel = 2, icon, action, children, className }: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={cx("flex flex-col items-center gap-3 rounded-card border border-line p-6 text-center", className)}>
      {icon !== undefined && (
        <div aria-hidden="true" className="text-ink-muted">
          {icon}
        </div>
      )}
      <Heading className="text-lg font-semibold text-ink">{title}</Heading>
      {children !== undefined && <p className="text-ink-muted">{children}</p>}
      {action !== undefined && <div className="mt-1">{action}</div>}
    </div>
  );
}
