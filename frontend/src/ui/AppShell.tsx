// The page frame: the skip link, a banner, the navigation and the main content (S10 R13.7, R23.3). Full height in
// dvh units, so mobile browser toolbars don't hide the bottom of the page (R22.3).
//
// The navigation slot takes whatever the router layout passes, typically the TabBar (fixed to the bottom on phones)
// and the SideNav (a top bar from 768 px, a left column from 1024 px), each shown at its own widths.
import type { ReactNode } from "react";
import { SkipLink } from "./SkipLink";

export interface AppShellProps {
  readonly header?: ReactNode;
  readonly navigation?: ReactNode;
  readonly children: ReactNode;
}

export function AppShell({ header, navigation, children }: AppShellProps) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink targetId="main" />
      {header !== undefined && (
        <header className="sticky top-0 z-40 border-b border-line bg-surface pt-safe">
          <div className="mx-auto flex min-h-14 w-full max-w-content items-center px-4 sm:px-6 lg:px-8">{header}</div>
        </header>
      )}
      <div className="flex flex-1 flex-col lg:flex-row">
        {navigation}
        {/* -1: the skip link focuses it, but Tab doesn't stop on it. */}
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-content flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
