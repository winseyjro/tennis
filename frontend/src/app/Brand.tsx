// The CourtPing name in the banner, a link to the start of the app for whoever is looking.
import type { ReactElement } from "react";
import { Link } from "react-aria-components";

export function Brand({ href }: { readonly href: string }): ReactElement {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-2 text-lg font-bold text-grass">
      <span aria-hidden="true" className="size-3 rounded-full bg-ball" />
      CourtPing
    </Link>
  );
}
