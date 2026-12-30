// What shows while the app waits for the session check, the preferences or a screen's lazy chunk (S10 R7.5): grey
// blocks where the screen's heading and first card go, so the screen appears without a layout jump.
import type { ReactElement } from "react";
import { AppShell } from "../ui/AppShell";
import { Skeleton } from "../ui/Skeleton";

/** The content area's placeholder, inside a layout that is already shown. */
export function ContentSkeleton(): ReactElement {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-6 w-2/3" />
    </div>
  );
}

/** The whole page's placeholder, before any layout can be chosen: the bare app shell, as start-up shows it. */
export function ShellSkeleton(): ReactElement {
  return (
    <AppShell>
      <ContentSkeleton />
    </AppShell>
  );
}
