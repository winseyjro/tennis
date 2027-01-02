// The footer of every public page: the Landing_Page, the auth screens and Not Found (S10 R19.2, R20.9). It sits
// outside <main>, so it is the page's contentinfo landmark rather than part of one screen.
import type { ReactElement } from "react";
import { Link } from "react-router";

export const SUPPORT_ADDRESS: string = "help@courtping.net";

// Its own copy, not shared with Home: features don't import each other (S15 D2). The tests pin both strings.
const COFFEE_URL: string = "https://buymeacoffee.com/courtping";

export const INDEPENDENCE_LINE: string =
  "CourtPing is independent and isn't affiliated with the LTA or any council.";

export function PublicFooter(): ReactElement {
  return (
    <footer className="border-t border-line bg-surface pb-safe">
      <div className="mx-auto flex w-full max-w-content flex-col gap-2 px-4 py-6 text-sm text-ink-muted sm:px-6 lg:px-8">
        <p>{INDEPENDENCE_LINE}</p>
        <p>
          Questions or problems? Email{" "}
          {/* A plain anchor: a mailto: link is the browser's to open, not the router's. */}
          <a href={`mailto:${SUPPORT_ADDRESS}`} className="font-semibold text-grass underline">
            {SUPPORT_ADDRESS}
          </a>
          .
        </p>
        <p>
          {/* A router Link: the notice is a page of this app and opens in the same tab (S18 R3.3). */}
          <Link to="/privacy" className="font-semibold text-grass underline">
            Privacy notice
          </Link>
        </p>
        <p>
          Like CourtPing?{" "}
          {/* A plain anchor, as the booking links: another origin, so the router has no part in it. A new tab gets no
              window.opener and no Referer. */}
          <a href={COFFEE_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-grass underline">
            Buy me a coffee<span className="sr-only"> (opens in a new tab)</span>
          </a>
          .
        </p>
      </div>
    </footer>
  );
}
