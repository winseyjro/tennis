// The root of the route tree (S10 R13.8). It wires React Aria's links to React Router, so every ui/ Link and
// LinkButton navigates client-side, and moves focus to the new screen's <h1> after each navigation, so screen
// reader and keyboard users start at the top of the new screen. Each screen sets its own title (ScreenHead.tsx).
// Absolute hrefs (booking links, `mailto:`) keep their own URL and open the browser's way (useAppHref below).
//
// The toast regions live here rather than in Boot, so every screen can raise one and a toast outlives the screen
// that raised it ("Saved" stays up when the user moves on) while staying inside the router's links (R16.7, R23.6).
import { useEffect, useRef, type ReactElement } from "react";
import { RouterProvider } from "react-aria-components";
import { Outlet, useHref, useLocation, useNavigate, type NavigateOptions } from "react-router";
import { ToastProvider } from "../ui/Toast";

declare module "react-aria-components" {
  interface RouterConfig {
    // Lets a ui/ Link pass React Router options, for example routerOptions={{ replace: true }}.
    routerOptions: NavigateOptions;
  }
}

/** A URL with a scheme (`https:`, `mailto:`, `tel:`) or a protocol-relative `//host/…`. */
const ABSOLUTE_URL: RegExp = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/**
 * React Router's useHref resolves every href against the current route, so an absolute URL such as a booking link
 * would come out as `/home/https:/…`. Absolute URLs pass through unchanged; the hook is still called each time, as
 * the rules of hooks require.
 */
function useAppHref(href: string): string {
  const absolute: boolean = ABSOLUTE_URL.test(href);
  const resolved: string = useHref(absolute ? "." : href);
  return absolute ? href : resolved;
}

/**
 * React Aria calls navigate only for a link with no target, on this page's origin, pressed without a modifier
 * (shouldClientNavigate in react-aria 1.23); every other link, including `mailto:` and other sites, is left to the
 * browser. A same-origin absolute URL can still arrive here, and React Router's navigate would treat it as a relative
 * path, so it is cut down to its path, query and hash first.
 */
function toRouterPath(href: string): string | null {
  if (!ABSOLUTE_URL.test(href)) return href;
  const url: URL = new URL(href, window.location.href);
  return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : null;
}

function focusHeading(): boolean {
  const heading: HTMLElement | null = document.querySelector<HTMLElement>("#main h1") ?? document.querySelector("h1");
  if (heading === null) return false;
  // -1 makes the heading focusable from script without adding it to the tab order.
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus();
  return true;
}

/**
 * Focuses the screen's <h1> now, or as soon as it appears: a guard may show a skeleton first while it waits for the
 * session or the preferences. Returns a function that stops waiting.
 */
function focusHeadingWhenShown(): () => void {
  if (focusHeading()) return () => undefined;
  const observer: MutationObserver = new MutationObserver(() => {
    if (focusHeading()) observer.disconnect();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}

export function RootLayout(): ReactElement {
  const navigate = useNavigate();
  const location = useLocation();
  // The first location is the page load, where focus stays at the top of the document as the browser left it.
  const shownKey = useRef<string>(location.key);

  useEffect(() => {
    if (shownKey.current === location.key) return undefined;
    shownKey.current = location.key;
    return focusHeadingWhenShown();
  }, [location.key]);

  return (
    <RouterProvider
      navigate={(href: string, options?: NavigateOptions) => {
        const path: string | null = toRouterPath(href);
        if (path === null) window.location.assign(href);
        else void navigate(path, options);
      }}
      useHref={useAppHref}
    >
      <ToastProvider>
        <Outlet />
      </ToastProvider>
    </RouterProvider>
  );
}
