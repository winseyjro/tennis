// Start-up's placeholder (S10 R7.5): the app shell with blocks where a screen's heading and cards go, so nothing
// shifts once it loads. Boot shows it while /config.json loads, and start.tsx while Boot's own chunk loads.
import type { ReactElement } from "react";
import { AppShell } from "../ui/AppShell";
import { Skeleton } from "../ui/Skeleton";

export function StartupSkeleton(): ReactElement {
  return (
    <AppShell>
      <p className="sr-only">Loading CourtPing</p>
      <div aria-busy="true" className="flex flex-col gap-6">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </AppShell>
  );
}
