// A surface with a 1 px court line, the design's main container (S10 design "Visual design system").
import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  readonly as?: "div" | "section" | "article" | "li";
  readonly children: ReactNode;
}

// Two background utilities on one element would be resolved by stylesheet order, not class order, so a caller's own
// background replaces the default instead of competing with it.
const HAS_BACKGROUND = /(?:^|\s)bg-/;

export function Card({ as: Element = "div", className, children, ...props }: CardProps) {
  const background = className !== undefined && HAS_BACKGROUND.test(className) ? undefined : "bg-surface";
  return (
    <Element {...props} className={cx(background, "rounded-card border border-line p-4", className)}>
      {children}
    </Element>
  );
}
