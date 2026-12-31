// The footer of every public page: the Landing_Page, the auth screens and Not Found (S10 R19.2, R20.9). It sits
// outside <main>, so it is the page's contentinfo landmark rather than part of one screen.
import type { ReactElement } from "react";

export const SUPPORT_ADDRESS: string = "help@courtping.net";

export const INDEPENDENCE_LINE: string =
  "CourtPing is independent and isn't affiliated with Better, GLL, ClubSpark, the LTA or any council.";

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
      </div>
    </footer>
  );
}
