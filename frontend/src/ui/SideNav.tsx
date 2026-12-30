// The tablet and desktop navigation (S10 R13.7): a horizontal top bar from 768 px and a vertical sidebar from
// 1024 px. Links go through React Aria's RouterProvider, so navigation stays client-side.
import { Link } from "react-aria-components";
import { cx } from "./cx";
import type { NavItem } from "./navItem";

export interface SideNavProps {
  readonly items: readonly NavItem[];
  /** The href of the current screen, marked with aria-current="page". */
  readonly currentHref: string;
  readonly orientation: "vertical" | "horizontal";
  readonly className?: string;
}

export function SideNav({ items, currentHref, orientation, className }: SideNavProps) {
  const vertical = orientation === "vertical";
  return (
    <nav aria-label="Main" className={className}>
      <ul className={cx("flex gap-1", vertical && "flex-col")}>
        {items.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={item.href === currentHref ? "page" : undefined}
              className={cx(
                "flex min-h-11 min-w-11 items-center gap-3 rounded-control px-3 font-semibold text-ink-muted",
                "hover:bg-canvas data-[current]:text-grass",
                // The current item has an underline or a left bar, a shape and not only a colour (R23.7).
                "border-transparent data-[current]:border-grass",
                vertical ? "w-full border-l-4" : "border-b-4",
              )}
            >
              <span aria-hidden="true" className="inline-flex size-5 items-center justify-center">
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
