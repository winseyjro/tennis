// Keeps the document's title, meta description and canonical link in step with the screen shown (S10 R30.5), with
// no head-management library. A prerendered page already holds its tags, so they are updated in place rather than
// added again; a screen without a description or canonical URL removes the tags, so an app route never inherits the
// landing page's.
import { useEffect } from "react";
import type { RouteHandle } from "./routeHandle";

/** Leaves exactly one `selector` tag with `attribute` set to `value`, or none when `value` is undefined. */
function syncHeadTag(selector: string, attribute: string, value: string | undefined, create: () => HTMLElement): void {
  const [first, ...extra] = Array.from(document.head.querySelectorAll(selector));
  for (const tag of extra) tag.remove();
  if (value === undefined) {
    first?.remove();
    return;
  }
  const tag: Element = first ?? document.head.appendChild(create());
  if (tag.getAttribute(attribute) !== value) tag.setAttribute(attribute, value);
}

export function useDocumentHead({ title, description, canonical }: RouteHandle): void {
  useEffect(() => {
    document.title = title;
    syncHeadTag('meta[name="description"]', "content", description, () => {
      const meta: HTMLMetaElement = document.createElement("meta");
      meta.name = "description";
      return meta;
    });
    syncHeadTag('link[rel="canonical"]', "href", canonical, () => {
      const link: HTMLLinkElement = document.createElement("link");
      link.rel = "canonical";
      return link;
    });
  }, [title, description, canonical]);
}
