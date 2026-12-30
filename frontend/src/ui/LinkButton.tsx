// A link that looks like a Button. React Aria's Link sends in-app hrefs through the RouterProvider the app sets up,
// so navigation stays client-side (S10 R21.6).
import type { ReactNode } from "react";
import { Link, type LinkProps } from "react-aria-components";
import { buttonClasses, type ButtonVariant } from "./buttonStyles";

export interface LinkButtonProps extends Omit<LinkProps, "children" | "className" | "render" | "style"> {
  readonly href: string;
  readonly children: ReactNode;
  readonly variant?: ButtonVariant;
  readonly className?: string;
}

export function LinkButton({ children, variant = "primary", className, target, rel, ...props }: LinkButtonProps) {
  const opensNewTab = target === "_blank";
  return (
    <Link
      {...props}
      target={target}
      // A new tab gets no window.opener and no Referer, so the booking site can't script or track this page.
      rel={rel ?? (opensNewTab ? "noopener noreferrer" : undefined)}
      className={buttonClasses(variant, className)}
    >
      {children}
      {opensNewTab && <span className="sr-only"> (opens in a new tab)</span>}
    </Link>
  );
}
