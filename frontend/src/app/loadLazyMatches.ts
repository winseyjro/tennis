// Resolves the lazy routes that match a path, so a router made afterwards renders them on its first render.
// A data router with an unresolved lazy match shows the hydrate fallback first, which is not what the prerendered
// public page holds. The prerender step and the browser's hydration both call this for the page's path, so the
// markup they render is the same (S18 D3: the notice stays a lazy chunk, outside the first-load JS).
import { matchRoutes, type RouteObject } from "react-router";
export async function loadLazyMatches(routes: RouteObject[], path: string): Promise<void> {
  for (const match of matchRoutes(routes, path) ?? []) {
    const route: RouteObject = match.route;
    if (typeof route.lazy !== "function") continue;
    const loaded = await route.lazy();
    delete route.lazy;
    Object.assign(route, loaded);
  }
}
