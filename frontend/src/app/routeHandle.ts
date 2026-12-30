// The head data each route carries in its `handle` (S10 R13.8, R30.5). Each screen applies its route's head data
// when it shows (ScreenHead.tsx, useDocumentHead.ts), and the prerender step writes a public page's into its HTML.
import type { UIMatch } from "react-router";

export interface RouteHandle {
  /** The full document title. */
  readonly title: string;
  /**
   * The meta description and the canonical URL (on the Prod_Origin, D36). Only public pages have them: an app route
   * is served app.html with noindex, so it claims neither (R30.5).
   */
  readonly description?: string;
  readonly canonical?: string;
}

const BRAND: string = "CourtPing";

/** "<screen name> · CourtPing" (R13.8). */
export function screenTitle(screenName: string): string {
  return `${screenName} · ${BRAND}`;
}

export function screenHandle(screenName: string): RouteHandle {
  return { title: screenTitle(screenName) };
}

function isRouteHandle(handle: unknown): handle is RouteHandle {
  return typeof handle === "object" && handle !== null && typeof (handle as { title?: unknown }).title === "string";
}

/**
 * The head data of the deepest handle that has any, or the brand alone when none has. Takes plain handles, so the
 * prerender step can pass the ones `matchRoutes` finds.
 */
export function headOf(handles: readonly unknown[]): RouteHandle {
  for (let i: number = handles.length - 1; i >= 0; i -= 1) {
    const handle: unknown = handles[i];
    if (isRouteHandle(handle)) return handle;
  }
  return { title: BRAND };
}

/** headOf for the router's matches. */
export function headOfMatches(matches: readonly UIMatch[]): RouteHandle {
  return headOf(matches.map((match: UIMatch) => match.handle));
}
