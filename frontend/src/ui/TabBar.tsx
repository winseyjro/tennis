// The phone navigation: a bar fixed to the bottom, within thumb reach, padded clear of the home indicator
// (S10 R13.7, R22.3). Links go through React Aria's RouterProvider, so navigation stays client-side.
import { Link } from "react-aria-components";
import { cx } from "./cx";
import type { NavItem } from "./navItem";

export interface TabBarProps {
  readonly items: readonly NavItem[];
  /** The href of the current screen, marked with aria-current="page". */
  readonly currentHref: string;
  readonly className?: string;
}

export function TabBar({ items, currentHref, className }: TabBarProps) {
  return (
    <nav
      aria-label="Main"
      className={cx("fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-safe", className)}
    >
      <ul className="flex">
        {items.map((item) => (
          <li key={item.href} className="flex-1">
            <Link
              href={item.href}
              aria-current={item.href === currentHref ? "page" : undefined}
              className="group flex min-h-11 w-full flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 text-xs font-semibold text-ink-muted data-[current]:text-grass"
            >
              {/* The bar over the current tab marks it by shape as well as colour (R23.7). */}
              <span aria-hidden="true" className="h-1 w-8 rounded-full group-data-[current]:bg-grass" />
              <span aria-hidden="true" className="inline-flex size-6 items-center justify-center">
                {item.icon}
              </span>
              <span>{item.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
