// The frame for screens anyone can see: the Landing_Page, the auth screens and Not Found. A banner with the brand
// and the sign-in links, the screen in <main>, and the public footer after <main> (S10 R19.2, R20.9).
//
// It draws its own frame rather than using ui/AppShell, because AppShell has no place for a footer outside <main>.
// The banner has no links to the landing page's sections: a hash link would go through the router, which treats it
// as a new location and moves focus (and so the scroll position) to the <h1> (RootLayout).
//
// While a session exists the banner's sign-in links give way to "Open CourtPing" (R30.4). On a prerendered page the
// status is "checking" until the idle session check, as it was when the markup was rendered, so the links match.
import type { ReactElement } from "react";
import { Link } from "react-aria-components";
import { Outlet } from "react-router";
import { PublicFooter } from "../features/landing/PublicFooter";
import { useAuth } from "../lib/auth/AuthProvider";
import { LinkButton } from "../ui/LinkButton";
import { SkipLink } from "../ui/SkipLink";
import { Brand } from "./Brand";

export function PublicLayout(): ReactElement {
  const { status } = useAuth();
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink targetId="main" />
      <header className="sticky top-0 z-40 border-b border-line bg-surface pt-safe">
        <div className="mx-auto flex min-h-14 w-full max-w-content items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <Brand href="/" />
          <div className="flex items-center gap-2">
            {status === "signedIn" ? (
              <LinkButton href="/home">Open CourtPing</LinkButton>
            ) : (
              <>
                <Link
                  href="/sign-in"
                  className="inline-flex min-h-11 items-center px-2 font-semibold text-grass underline-offset-4 hover:underline"
                >
                  Sign in
                </Link>
                {/*
                  On narrow phones the hero's own button is enough; the banner keeps to the brand and Sign in. A wrapper
                  hides it, because `hidden` beside the button's own `inline-flex` would be settled by stylesheet order.
                */}
                <span className="hidden sm:block">
                  <LinkButton href="/sign-up">Create free account</LinkButton>
                </span>
              </>
            )}
          </div>
        </div>
      </header>
      {/* -1: the skip link focuses it, but Tab doesn't stop on it. */}
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-content flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <Outlet />
      </main>
      <PublicFooter />
    </div>
  );
}
