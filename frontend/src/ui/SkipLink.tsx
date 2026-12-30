// "Skip to content", the first focusable element on every screen (S10 R23.3). Hidden until focused.
//
// A plain <a>, not React Aria's Link: the RouterProvider would treat "#main" as a route and navigate. The click
// handler moves focus itself, because following a fragment link scrolls to the target but doesn't reliably focus
// it, and leaving the URL alone keeps the router's location free of "#main".
import type { MouseEvent } from "react";

export interface SkipLinkProps {
  /** The id of the element that gets focus; AppShell's <main> is "main". */
  readonly targetId?: string;
}

export function SkipLink({ targetId = "main" }: SkipLinkProps) {
  const skip = (event: MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById(targetId);
    if (target === null) return;
    event.preventDefault();
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus();
  };
  return (
    <a
      href={`#${targetId}`}
      onClick={skip}
      className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-surface focus:px-4 focus:font-semibold focus:text-grass focus:shadow-float"
    >
      Skip to content
    </a>
  );
}
