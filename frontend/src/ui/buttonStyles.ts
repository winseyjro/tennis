// The look shared by Button and LinkButton (S10 design "Component inventory"), so a link styled as a button and a
// real button can't drift apart.
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

// min-h-11 min-w-11: every button is a 44 × 44 px target, even an icon-only one (R22.5). No outline utility: the
// grass focus ring comes from base.css (R23.3).
const BASE =
  "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-control px-4 " +
  "text-base font-semibold transition-colors duration-150 ease-out-state " +
  "disabled:cursor-not-allowed disabled:opacity-50 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 " +
  "data-[pending]:cursor-wait";

// Danger is an outline rather than a red fill: dark mode's `danger` is a light red, and there is no `on-danger` token
// for text on it.
const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-grass text-on-grass hover:opacity-90",
  secondary: "border border-control-border bg-surface text-ink hover:bg-canvas",
  ghost: "text-grass hover:bg-canvas",
  danger: "border border-danger bg-surface text-danger hover:bg-canvas",
};

export function buttonClasses(variant: ButtonVariant, className?: string): string {
  return cx(BASE, VARIANTS[variant], className);
}
