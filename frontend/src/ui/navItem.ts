// A signed-in destination shown by TabBar and SideNav (S10 R13.7).
import type { ReactNode } from "react";

export interface NavItem {
  readonly href: string;
  /** The visible text, which is also the link's name. */
  readonly label: string;
  /** A decorative icon; hide it from screen readers (lucide icons are aria-hidden by default). */
  readonly icon: ReactNode;
}
