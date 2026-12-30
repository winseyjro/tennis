// A loading placeholder (S10 R7.5). Hidden from screen readers: the region that is loading sets aria-busy instead.
// The pulse is an animate- utility, so base.css's reduced-motion rule stops it (R21.7).
import { cx } from "./cx";

export interface SkeletonProps {
  /** Size and shape, for example `h-6 w-40`. */
  readonly className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return <div aria-hidden="true" className={cx("animate-pulse rounded-control bg-line", className)} />;
}
