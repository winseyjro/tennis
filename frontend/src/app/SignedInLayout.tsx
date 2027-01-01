// The signed-in shell (S10 R13.7): the banner and one "Main" navigation, chosen by viewport width. Under 768 px a
// TabBar fixed to the bottom, from 768 px a SideNav as a top bar, and from 1024 px the SideNav as a left sidebar.
import type { ReactElement } from "react";
import { Outlet, useLocation } from "react-router";
import { AppShell } from "../ui/AppShell";
import { SideNav } from "../ui/SideNav";
import { TabBar } from "../ui/TabBar";
import { Brand } from "./Brand";
import { NAV_ITEMS } from "./navigation";
import { useMediaQuery } from "./useMediaQuery";

function MainNavigation({ pathname }: { readonly pathname: string }): ReactElement {
  const tablet: boolean = useMediaQuery("(min-width: 768px)");
  const desktop: boolean = useMediaQuery("(min-width: 1024px)");
  if (desktop) {
    return (
      <SideNav
        items={NAV_ITEMS}
        currentHref={pathname}
        orientation="vertical"
        className="top-chrome sticky h-[calc(100dvh-3.5625rem-env(safe-area-inset-top,0px))] w-56 shrink-0 self-start overflow-y-auto border-r border-line bg-surface p-4"
      />
    );
  }
  if (tablet) {
    return (
      <SideNav
        items={NAV_ITEMS}
        currentHref={pathname}
        orientation="horizontal"
        className="top-chrome sticky z-30 border-b border-line bg-surface px-4 sm:px-6"
      />
    );
  }
  return <TabBar items={NAV_ITEMS} currentHref={pathname} />;
}

export function SignedInLayout(): ReactElement {
  const { pathname } = useLocation();
  return (
    <AppShell header={<Brand href="/home" />} navigation={<MainNavigation pathname={pathname} />}>
      {/* On phones the fixed TabBar covers the bottom of the page, so the content ends clear of it. */}
      <div className="pb-safe-20 md:pb-0">
        <Outlet />
      </div>
    </AppShell>
  );
}
